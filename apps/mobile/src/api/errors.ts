import { strings } from "../i18n/strings.en";

export type ApiErrorKind = "network" | "timeout" | "http" | "parse";

/**
 * User-facing English messages.
 * Single source of truth in src/i18n/strings.en.ts.
 */
export const MESSAGES = {
  network: strings.errors.api.network,
  timeout: strings.errors.api.timeout,
  sessionExpired: strings.errors.api.unauthorized,
  forbidden: strings.errors.api.forbidden,
  notFound: strings.errors.api.notFound,
  rateLimited: strings.errors.api.rateLimited,
  server: strings.errors.api.server,
  parse: strings.errors.api.parse,
  generic: strings.errors.api.unknown,
} as const;

export interface ApiErrorInit {
  kind: ApiErrorKind;
  message: string;
  status?: number;
  code?: string;
  retriable: boolean;
  retryAfterMs?: number;
  cause?: unknown;
}

/** Thrown by every `src/api/*` call. `message` is safe to show to the user as-is. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly code?: string;
  readonly retriable: boolean;
  readonly retryAfterMs?: number;
  readonly cause?: unknown;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.name = "ApiError";
    this.kind = init.kind;
    this.status = init.status;
    this.code = init.code;
    this.retriable = init.retriable;
    this.retryAfterMs = init.retryAfterMs;
    this.cause = init.cause;
    Object.setPrototypeOf(this, ApiError.prototype); // keep instanceof working after transpilation
  }
}

/** A non-2xx response, as handed to `normalizeError` by the client. */
export interface HttpFailure {
  status: number;
  /** Parsed JSON body if any (`{error:{code,message}}` from our API). */
  body?: unknown;
  /** Raw `Retry-After` header value. */
  retryAfter?: string | null;
}

export interface ErrorContext {
  /** True for calls made with the session token. A 401 on an authed call means "session expired";
 * on an unauthenticated call (login/register) the server's message is shown ("Wrong phone/email or password"). */
  authed?: boolean;
  /** True when the client's own timeout aborted the request (abort errors are not always recognisable by shape). */
  timedOut?: boolean;
}

/** `Retry-After` is either delta-seconds or an HTTP-date. Returns ms ≥ 0, or undefined if absent/invalid. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (value == null || value.trim() === "") return undefined;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const at = Date.parse(v);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, at - now);
}

function serverError(body: unknown): { code?: string; message?: string } {
  if (body && typeof body === "object" && "error" in body) {
    const err = (body as { error?: unknown }).error;
    if (err && typeof err === "object") {
      const { code, message } = err as { code?: unknown; message?: unknown };
      return {
        code: typeof code === "string" ? code : undefined,
        message: typeof message === "string" && message.trim() !== "" ? message : undefined,
      };
    }
  }
  return {};
}

const isHttpFailure = (e: unknown): e is HttpFailure =>
  !!e && typeof e === "object" && typeof (e as { status?: unknown }).status === "number" && !(e instanceof Error);

function fromHttp(f: HttpFailure, ctx: ErrorContext): ApiError {
  const { status } = f;
  const server = serverError(f.body);
  const base = { kind: "http" as const, status, code: server.code, cause: undefined };

  if (status === 401) {
    return new ApiError({
      ...base,
      code: server.code ?? "UNAUTHORIZED",
      message: ctx.authed === false ? (server.message ?? MESSAGES.sessionExpired) : MESSAGES.sessionExpired,
      retriable: false,
    });
  }
  if (status === 403) return new ApiError({ ...base, code: server.code ?? "FORBIDDEN", message: MESSAGES.forbidden, retriable: false });
  if (status === 404) return new ApiError({ ...base, code: server.code ?? "NOT_FOUND", message: MESSAGES.notFound, retriable: false });
  if (status === 429) {
    return new ApiError({
      ...base,
      code: server.code ?? "RATE_LIMITED",
      message: MESSAGES.rateLimited,
      retriable: true,
      retryAfterMs: parseRetryAfter(f.retryAfter),
    });
  }
  if (status >= 500) {
    return new ApiError({
      ...base,
      message: MESSAGES.server,
      retriable: true,
      retryAfterMs: parseRetryAfter(f.retryAfter),
    });
  }
  // 400, 409 (PHONE_TAKEN, INVALID_TRANSITION, …) and any other 4xx: the server's message is user-readable.
  return new ApiError({ ...base, message: server.message ?? MESSAGES.generic, retriable: false });
}

/**
 * Turn anything thrown during a request into an `ApiError`.
 * Accepts: an `ApiError` (returned as-is), an `HttpFailure` `{status, body, retryAfter}`, a fetch `TypeError`
 * ("Network request failed"), an abort (`AbortError`/`TimeoutError`, or `ctx.timedOut`), a `SyntaxError` from JSON parsing.
 */
export function normalizeError(e: unknown, ctx: ErrorContext = {}): ApiError {
  if (e instanceof ApiError) return e;
  if (isHttpFailure(e)) return fromHttp(e, ctx);

  const name = e && typeof e === "object" ? (e as { name?: unknown }).name : undefined;
  if (ctx.timedOut || name === "AbortError" || name === "TimeoutError") {
    return new ApiError({ kind: "timeout", code: "TIMEOUT", message: MESSAGES.timeout, retriable: true, cause: e });
  }
  if (e instanceof SyntaxError) {
    return new ApiError({ kind: "parse", code: "BAD_RESPONSE", message: MESSAGES.parse, retriable: false, cause: e });
  }
  // TypeError("Network request failed") and anything else from the transport layer.
  return new ApiError({ kind: "network", code: "NETWORK", message: MESSAGES.network, retriable: true, cause: e });
}
