// fetch wrapper for the SafeTrack API. Pure TS: callable from screens' feature modules and headless tasks.
// Dependencies allowed here: src/lib, src/config, src/auth/session (token getter). Never stores or db.
import { getToken } from "../auth/session";
import { API_URL, CLIENT_HEADER, READ_RETRY_DELAYS, TIMEOUT } from "../config";
import { log } from "../lib/log";
import { recordServerDate } from "../lib/time";
import { ApiError, normalizeError } from "./errors";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface RequestOptions {
  /** JSON-serialisable body. */
  body?: unknown;
  /** Defaults: GET → TIMEOUT.read, otherwise TIMEOUT.write. */
  timeoutMs?: number;
  /** Auto-retry on network/timeout/5xx/429 with READ_RETRY_DELAYS. Default true for GET. Ignored for non-GET (never retried). */
  retry?: boolean;
  /** Attach the session token. Default true. Login/register pass false. */
  auth?: boolean;
}

/** Longest `Retry-After` we'll wait inside one call. Longer → throw and let the caller/outbox decide. */
const MAX_RETRY_AFTER_MS = 10_000;

type UnauthorizedHandler = (error: ApiError) => void | Promise<void>;
let onUnauthorized: UnauthorizedHandler | null = null;

/** Set by bootstrap: invoked on any 401 from an authed call (never for login/register). Pass null to remove. */
export function setOnUnauthorized(handler: UnauthorizedHandler | null): void {
  onUnauthorized = handler;
}

let sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Test seam only. */
export const __testing = {
  setSleep(fn: (ms: number) => Promise<void>) {
    sleep = fn;
  },
};

function parseJson(text: string): unknown {
  return text === "" ? undefined : JSON.parse(text);
}

async function attempt<T>(method: HttpMethod, path: string, opts: Required<Omit<RequestOptions, "body">> & { body?: unknown }): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json", "X-Client": CLIENT_HEADER };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.auth) {
    const token = await getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, opts.timeoutMs);
  const startedAt = Date.now();

  try {
    const res = await fetch(`${API_URL}/api${path}`, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: controller.signal,
    });
    recordServerDate(res.headers.get("date"));
    const text = res.status === 204 ? "" : await res.text(); // still under the timeout
    log.debug(`api ${method} ${path} → ${res.status} in ${Date.now() - startedAt} ms`);

    if (res.status >= 200 && res.status < 300) {
      return parseJson(text) as T; // SyntaxError → kind "parse"
    }

    let body: unknown;
    try {
      body = parseJson(text);
    } catch {
      body = undefined; // e.g. an HTML 502 page from a proxy
    }
    throw normalizeError({ status: res.status, body, retryAfter: res.headers.get("retry-after") }, { authed: opts.auth });
  } catch (e) {
    const err = normalizeError(e, { authed: opts.auth, timedOut });
    if (err.kind !== "http") log.debug(`api ${method} ${path} failed: ${err.kind}`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Make one API call. `path` is relative to `/api` (e.g. "/auth/me").
 * Resolves with the parsed JSON (undefined for 204 / empty body). Rejects with `ApiError` only.
 */
export async function request<T>(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<T> {
  const opts = {
    body: options.body,
    timeoutMs: options.timeoutMs ?? (method === "GET" ? TIMEOUT.read : TIMEOUT.write),
    retry: method === "GET" && (options.retry ?? true),
    auth: options.auth ?? true,
  };

  for (let i = 0; ; i++) {
    try {
      return await attempt<T>(method, path, opts);
    } catch (e) {
      const err = normalizeError(e, { authed: opts.auth });

      if (err.status === 401 && opts.auth && onUnauthorized) {
        try {
          await onUnauthorized(err);
        } catch (hookErr) {
          log.warn("onUnauthorized handler failed", hookErr);
        }
      }

      const canRetry = opts.retry && err.retriable && i < READ_RETRY_DELAYS.length;
      if (!canRetry) throw err;
      if (err.retryAfterMs !== undefined && err.retryAfterMs > MAX_RETRY_AFTER_MS) throw err;
      await sleep(err.retryAfterMs ?? READ_RETRY_DELAYS[i]!);
    }
  }
}
