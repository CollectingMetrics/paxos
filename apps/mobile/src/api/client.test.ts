/// <reference types="jest" />
import { __resetSessionCacheForTests, saveSession } from "../auth/session";
import { getSkewMs } from "../lib/time";
import { __testing, request, setOnUnauthorized } from "./client";
import { ApiError, MESSAGES } from "./errors";
import { createIncident } from "./incidents";
import { ping } from "./health";

jest.mock("expo-secure-store", () => {
  const mem = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (k: string) => mem.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void mem.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void mem.delete(k)),
  };
});

interface FakeRes {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}
const res = ({ status, body, headers = {} }: FakeRes) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
  text: async () => (body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body)),
});

const fetchMock = jest.fn();
const sleeps: number[] = [];
const user = { id: "u1", name: "Asha", phone: "+919876543210", email: null, role: "USER" as const };

beforeEach(() => {
  fetchMock.mockReset();
  sleeps.length = 0;
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  __testing.setSleep(async (ms) => void sleeps.push(ms));
  setOnUnauthorized(null);
  __resetSessionCacheForTests();
});

describe("request basics", () => {
  it("prefixes /api, sends X-Client + Bearer token + JSON body, parses JSON, records Date", async () => {
    await saveSession("tok123", user);
    const date = new Date(Date.now() + 60_000).toUTCString();
    fetchMock.mockResolvedValueOnce(res({ status: 201, body: { id: "g1" }, headers: { date } }));
    const out = await request<{ id: string }>("POST", "/guardians", { body: { name: "Mum" } });
    expect(out).toEqual({ id: "g1" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://localhost:3000/api/guardians");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ name: "Mum" }));
    expect(init.headers).toMatchObject({
      Authorization: "Bearer tok123",
      "X-Client": expect.stringMatching(/^safetrack-android\//),
      "Content-Type": "application/json",
    });
    expect(getSkewMs()).toBeGreaterThan(50_000);
  });

  it("auth:false sends no Authorization header", async () => {
    await saveSession("tok123", user);
    fetchMock.mockResolvedValueOnce(res({ status: 200, body: { ok: true } }));
    await request("GET", "/health", { auth: false });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it("204 → undefined; JSON null → null", async () => {
    fetchMock.mockResolvedValueOnce(res({ status: 204 }));
    await expect(request("DELETE", "/guardians/x")).resolves.toBeUndefined();
    fetchMock.mockResolvedValueOnce(res({ status: 200, body: "null" }));
    await expect(request("GET", "/shares/current")).resolves.toBeNull();
  });

  it("invalid JSON on 2xx → parse error", async () => {
    fetchMock.mockResolvedValueOnce(res({ status: 200, body: "<html>" }));
    await expect(request("POST", "/x")).rejects.toMatchObject({ kind: "parse" });
  });
});

describe("retries", () => {
  it("GET retries network errors with 1 s, 3 s then succeeds", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockResolvedValueOnce(res({ status: 503, body: { error: { code: "X", message: "x" } } }))
      .mockResolvedValueOnce(res({ status: 200, body: [1] }));
    await expect(request("GET", "/guardians")).resolves.toEqual([1]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([1000, 3000]);
  });

  it("GET gives up after 2 retries", async () => {
    fetchMock.mockRejectedValue(new TypeError("Network request failed"));
    await expect(request("GET", "/guardians")).rejects.toMatchObject({ kind: "network", message: MESSAGES.network });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("GET honours Retry-After on 429", async () => {
    fetchMock
      .mockResolvedValueOnce(res({ status: 429, headers: { "retry-after": "2" } }))
      .mockResolvedValueOnce(res({ status: 200, body: {} }));
    await request("GET", "/guardians");
    expect(sleeps).toEqual([2000]);
  });

  it("GET does not wait for a very long Retry-After", async () => {
    fetchMock.mockResolvedValue(res({ status: 429, headers: { "retry-after": "60" } }));
    await expect(request("GET", "/guardians")).rejects.toMatchObject({ status: 429, retryAfterMs: 60_000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("GET never retries non-retriable 4xx", async () => {
    fetchMock.mockResolvedValue(res({ status: 404, body: { error: { code: "NOT_FOUND", message: "x" } } }));
    await expect(request("GET", "/guardians")).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("GET with retry:false does not retry", async () => {
    fetchMock.mockRejectedValue(new TypeError("Network request failed"));
    await expect(request("GET", "/health", { retry: false })).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("POST never retries, even with retry:true and a 5xx", async () => {
    fetchMock.mockResolvedValue(res({ status: 500 }));
    await expect(request("POST", "/shares", { retry: true, body: {} })).rejects.toMatchObject({ status: 500, retriable: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("401 handling", () => {
  it("invokes onUnauthorized for authed calls", async () => {
    const hook = jest.fn();
    setOnUnauthorized(hook);
    fetchMock.mockResolvedValue(res({ status: 401, body: { error: { code: "UNAUTHORIZED", message: "Login required" } } }));
    await expect(request("GET", "/auth/me")).rejects.toMatchObject({ status: 401, message: MESSAGES.sessionExpired });
    expect(hook).toHaveBeenCalledTimes(1);
    expect(hook.mock.calls[0][0]).toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not invoke it for login (auth:false) and shows the server message", async () => {
    const hook = jest.fn();
    setOnUnauthorized(hook);
    fetchMock.mockResolvedValue(res({ status: 401, body: { error: { code: "UNAUTHORIZED", message: "Wrong phone/email or password" } } }));
    await expect(request("POST", "/auth/login", { auth: false, body: {} })).rejects.toMatchObject({ message: "Wrong phone/email or password" });
    expect(hook).not.toHaveBeenCalled();
  });

  it("a throwing hook doesn't mask the ApiError", async () => {
    setOnUnauthorized(() => {
      throw new Error("boom");
    });
    fetchMock.mockResolvedValue(res({ status: 401 }));
    await expect(request("GET", "/auth/me")).rejects.toMatchObject({ status: 401 });
  });
});

describe("timeouts", () => {
  const hangUntilAborted = (_url: string, init: { signal: AbortSignal }) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(Object.assign(new Error("Aborted"), { name: "AbortError" })));
    });

  it("aborts after timeoutMs → kind timeout", async () => {
    fetchMock.mockImplementation(hangUntilAborted);
    const started = Date.now();
    await expect(request("POST", "/x", { timeoutMs: 30, body: {} })).rejects.toMatchObject({ kind: "timeout", retriable: true });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it("GET timeout is retried", async () => {
    fetchMock.mockImplementationOnce(hangUntilAborted).mockResolvedValueOnce(res({ status: 200, body: { a: 1 } }));
    await expect(request("GET", "/x", { timeoutMs: 20 })).resolves.toEqual({ a: 1 });
    expect(sleeps).toEqual([1000]);
  });

  it("createIncident uses the 5 s SOS timeout and no retry", async () => {
    const spy = jest.spyOn(globalThis, "setTimeout");
    fetchMock.mockRejectedValue(new TypeError("Network request failed"));
    await expect(
      createIncident({ id: "i1", lat: null, lng: null, triggeredAt: new Date().toISOString(), trigger: "APP_BUTTON" }),
    ).rejects.toMatchObject({ kind: "network" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls.some((c: unknown[]) => c[1] === 5000)).toBe(true);
    spy.mockRestore();
  });
});

describe("ping", () => {
  it("never throws", async () => {
    fetchMock.mockRejectedValue(new TypeError("Network request failed"));
    await expect(ping()).resolves.toMatchObject({ ok: false });
    fetchMock.mockResolvedValue(res({ status: 200, body: { ok: true, db: "up", time: "x" } }));
    const p = await ping();
    expect(p.ok).toBe(true);
    expect(p.latencyMs).toBeGreaterThanOrEqual(0);
  });
});

beforeAll(() => {
  for (const m of ["log", "warn", "info"] as const) jest.spyOn(console, m).mockImplementation(() => {});
});
