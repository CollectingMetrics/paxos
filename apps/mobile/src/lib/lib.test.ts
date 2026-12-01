import { backoffDelay, scheduleDelay } from "./backoff";
import { isExpired, jwtExpiryMs } from "./jwt";
import { redact } from "./log";
import { singleFlight } from "./mutex";
import { ago, msUntilServerTime, recordServerDate } from "./time";

describe("backoffDelay", () => {
  const opts = { baseMs: 1000, capMs: 60_000, jitter: 0.2 };
  it("grows exponentially and is capped", () => {
    expect(backoffDelay(0, opts, () => 0.5)).toBe(1000);
    expect(backoffDelay(3, opts, () => 0.5)).toBe(8000);
    expect(backoffDelay(20, opts, () => 0.5)).toBe(60_000);
  });
  it("applies ±jitter", () => {
    expect(backoffDelay(3, opts, () => 0)).toBe(6400);
    expect(backoffDelay(3, opts, () => 1)).toBe(9600);
  });
});

describe("scheduleDelay (SOS retry schedule)", () => {
  const schedule = [0, 1000, 2000, 3000, 5000, 8000, 13000];
  it("follows the schedule then a fixed interval", () => {
    expect(scheduleDelay(0, schedule, 10_000)).toBe(0);
    expect(scheduleDelay(6, schedule, 10_000)).toBe(13_000);
    expect(scheduleDelay(7, schedule, 10_000)).toBe(10_000);
    expect(scheduleDelay(50, schedule, 10_000)).toBe(10_000);
  });
});

describe("jwt", () => {
  const make = (payload: object) => `x.${btoa(JSON.stringify(payload)).replace(/=+$/, "")}.y`;
  it("reads exp in ms", () => {
    expect(jwtExpiryMs(make({ exp: 2_000_000_000 }))).toBe(2_000_000_000_000);
  });
  it("treats garbage or past exp as expired", () => {
    expect(isExpired("not-a-jwt")).toBe(true);
    expect(isExpired(make({ exp: 1 }))).toBe(true);
    expect(isExpired(make({ exp: 4_000_000_000 }))).toBe(false);
  });
});

describe("log.redact", () => {
  it("hides tokens, phone numbers and precise coordinates", () => {
    const out = redact("Bearer abc.def.ghi user +91 98765 43210 at 12.971612,77.594634 eyJa.eyJb.sig");
    expect(out).not.toContain("98765");
    expect(out).not.toContain("abc.def.ghi");
    expect(out).toContain("12.97");
    expect(out).not.toContain("12.971612");
    expect(out).not.toContain("eyJa.eyJb.sig");
  });

  it("keeps ISO timestamps, epoch millis and offsets intact", () => {
    const line = "flush at 2026-10-07T16:38:12.345Z (+05:30) took 1759853892000 ms id 0192-7f3a-1234";
    expect(redact(line)).toBe(line);
  });

  it("still hides bare and formatted Indian mobile numbers", () => {
    expect(redact("call 9876543210 now")).toBe("call [phone] now");
    expect(redact("call 98765-43210")).toBe("call [phone]");
    expect(redact("919876543210")).toBe("[phone]");
    expect(redact("+44 20 7946 0958")).toBe("[phone]");
  });
});

describe("singleFlight", () => {
  it("shares one in-flight run between callers", async () => {
    let runs = 0;
    const run = singleFlight(async () => {
      runs += 1;
      await new Promise((r) => setTimeout(r, 10));
      return runs;
    });
    const [a, b] = await Promise.all([run(), run()]);
    expect(runs).toBe(1);
    expect(a).toBe(1);
    expect(b).toBe(1);
    await run();
    expect(runs).toBe(2);
  });
});

describe("time", () => {
  it("formats ago()", () => {
    expect(ago(0, 12_000)).toBe("12 s ago");
    expect(ago(0, 180_000)).toBe("3 min ago");
  });
  it("corrects for server clock skew", () => {
    const now = Date.now();
    recordServerDate(new Date(now + 60_000).toUTCString(), now);
    const graceUntil = new Date(now + 65_000).toISOString();
    expect(msUntilServerTime(graceUntil)).toBeGreaterThan(3_000);
    expect(msUntilServerTime(graceUntil)).toBeLessThanOrEqual(6_000);
  });
});

describe("isKnownOffline", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { isKnownOffline } = require("../store/connectivity") as typeof import("../store/connectivity");
  it("is offline with no network interface", () => {
    expect(isKnownOffline({ isConnected: false, isInternetReachable: null, socket: "on", serverOk: true })).toBe(true);
  });
  it("trusts live server evidence over a failed NetInfo probe", () => {
    expect(isKnownOffline({ isConnected: true, isInternetReachable: false, socket: "on", serverOk: null })).toBe(false);
    expect(isKnownOffline({ isConnected: true, isInternetReachable: false, socket: "off", serverOk: true })).toBe(false);
  });
  it("is offline when the probe fails and the server was not reached", () => {
    expect(isKnownOffline({ isConnected: true, isInternetReachable: false, socket: "off", serverOk: null })).toBe(true);
  });
  it("unknown counts as maybe-online", () => {
    expect(isKnownOffline({ isConnected: null, isInternetReachable: null })).toBe(false);
  });
});
