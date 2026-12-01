/// <reference types="jest" />
import { ApiError, MESSAGES, normalizeError, parseRetryAfter } from "./errors";

const body = (code: string, message: string) => ({ error: { code, message } });

describe("normalizeError", () => {
  it("TypeError: Network request failed → network, retriable", () => {
    const e = normalizeError(new TypeError("Network request failed"));
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ kind: "network", retriable: true, message: MESSAGES.network });
  });

  it("abort → timeout, retriable", () => {
    const abort = Object.assign(new Error("Aborted"), { name: "AbortError" });
    expect(normalizeError(abort)).toMatchObject({ kind: "timeout", retriable: true, message: MESSAGES.timeout });
    expect(normalizeError(new TypeError("whatever"), { timedOut: true }).kind).toBe("timeout");
  });

  it("SyntaxError → parse, not retriable", () => {
    expect(normalizeError(new SyntaxError("bad json"))).toMatchObject({ kind: "parse", retriable: false });
  });

  it("400 → server message and code", () => {
    const e = normalizeError({ status: 400, body: body("VALIDATION", "Enter a valid phone number") });
    expect(e).toMatchObject({ kind: "http", status: 400, code: "VALIDATION", message: "Enter a valid phone number", retriable: false });
  });

  it("400 without a body → generic message", () => {
    expect(normalizeError({ status: 400 }).message).toBe(MESSAGES.generic);
  });

  it("401 on login (unauthenticated call) → server message", () => {
    const e = normalizeError({ status: 401, body: body("UNAUTHORIZED", "Wrong phone/email or password") }, { authed: false });
    expect(e).toMatchObject({ status: 401, code: "UNAUTHORIZED", message: "Wrong phone/email or password", retriable: false });
  });

  it("401 on an authed call → Session expired", () => {
    const e = normalizeError({ status: 401, body: body("UNAUTHORIZED", "Login required") }, { authed: true });
    expect(e).toMatchObject({ status: 401, code: "UNAUTHORIZED", message: MESSAGES.sessionExpired });
    expect(normalizeError({ status: 401 }).message).toBe(MESSAGES.sessionExpired);
  });

  it("403 / 404 → fixed messages", () => {
    expect(normalizeError({ status: 403, body: body("FORBIDDEN", "Not allowed") })).toMatchObject({ code: "FORBIDDEN", message: MESSAGES.forbidden, retriable: false });
    expect(normalizeError({ status: 404, body: body("SHARE_EXPIRED", "gone") })).toMatchObject({ code: "SHARE_EXPIRED", message: MESSAGES.notFound, retriable: false });
  });

  it("409 → server message and code (PHONE_TAKEN, INVALID_TRANSITION)", () => {
    expect(normalizeError({ status: 409, body: body("PHONE_TAKEN", "An account with this phone number already exists") })).toMatchObject({
      code: "PHONE_TAKEN",
      message: "An account with this phone number already exists",
      retriable: false,
    });
    expect(normalizeError({ status: 409, body: body("INVALID_TRANSITION", "x") }).code).toBe("INVALID_TRANSITION");
  });

  it("429 with Retry-After → retriable with retryAfterMs", () => {
    const e = normalizeError({ status: 429, body: body("RATE_LIMITED", "Too many requests, slow down"), retryAfter: "7" });
    expect(e).toMatchObject({ status: 429, code: "RATE_LIMITED", message: MESSAGES.rateLimited, retriable: true, retryAfterMs: 7000 });
  });

  it("5xx (even with an HTML body) → server message, retriable", () => {
    expect(normalizeError({ status: 500, body: body("INTERNAL", "Something went wrong") })).toMatchObject({ kind: "http", status: 500, message: MESSAGES.server, retriable: true });
    expect(normalizeError({ status: 502, body: undefined })).toMatchObject({ status: 502, retriable: true });
  });

  it("returns an existing ApiError unchanged", () => {
    const e = normalizeError({ status: 404 });
    expect(normalizeError(e)).toBe(e);
  });
});

describe("parseRetryAfter", () => {
  it("parses seconds and HTTP dates", () => {
    expect(parseRetryAfter("2")).toBe(2000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("soon")).toBeUndefined();
  });
});
