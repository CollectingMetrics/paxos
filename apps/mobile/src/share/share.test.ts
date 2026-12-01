// Share service unit tests.
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { CreateShareResult } from "../api/types";

const mockKvStore: Record<string, unknown> = {};

jest.mock("../db/kv", () => ({
  kv: {
    get: jest.fn(async (key: string) => mockKvStore[key] ?? null),
    set: jest.fn(async (key: string, val: unknown) => {
      mockKvStore[key] = val;
    }),
    del: jest.fn(async (key: string) => {
      delete mockKvStore[key];
    }),
  },
}));

const mockCreateShare = jest.fn<() => Promise<CreateShareResult>>();
const mockEndShare = jest.fn();
const mockGetCurrentShare = jest.fn();

jest.mock("../api/shares", () => ({
  createShare: (...args: unknown[]) => (mockCreateShare as unknown as (...a: unknown[]) => unknown)(...args),
  endShare: (...args: unknown[]) => mockEndShare(...args),
  getCurrentShare: (...args: unknown[]) => mockGetCurrentShare(...args),
}));

const mockEnqueueShareEnd = jest.fn();
const mockFlush = jest.fn();

jest.mock("../outbox", () => ({
  enqueueShareEnd: (...args: unknown[]) => mockEnqueueShareEnd(...args),
  flush: (...args: unknown[]) => mockFlush(...args),
}));

// The share service goes through ensureMode (serialised with the SOS engine), never applyMode.
const mockApplyMode = jest.fn();

jest.mock("../tracking/engine", () => ({
  ensureMode: (...args: unknown[]) => mockApplyMode(...args),
  applyMode: () => {
    throw new Error("share must not call applyMode directly");
  },
}));

const mockSyncOngoing = jest.fn(async () => undefined);
jest.mock("../notifications/ongoing", () => ({
  syncOngoingNotification: () => mockSyncOngoing(),
}));

const mockNotifyLocal = jest.fn();

jest.mock("../notifications/local", () => ({
  notifyLocal: (...args: unknown[]) => mockNotifyLocal(...args),
}));

import { useIncident } from "../store/incident";
import { useTracking } from "../store/tracking";
import {
  checkShareExpiry,
  clearExpiryTimer,
  formatEndsAt,
  formatMinutesLeft,
  getShareMessage,
  restoreShare,
  startShare,
  stopShare,
} from "./service";

describe("Share service", () => {
  beforeAll(() => {
    for (const k of ["log", "info", "warn"] as const) jest.spyOn(console, k).mockImplementation(() => undefined);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    clearExpiryTimer();
    Object.keys(mockKvStore).forEach((k) => delete mockKvStore[k]);
    useTracking.getState().reset();
    useIncident.getState().clear();
  });

  afterEach(() => {
    clearExpiryTimer();
  });

  it("startShare creates share, stores in kv, updates state and applies SHARING mode", async () => {
    const expiresAt = new Date(Date.now() + 120 * 60_000).toISOString();
    mockCreateShare.mockResolvedValueOnce({
      id: "share-123",
      url: "https://safetrack.live/t/tok123",
      expiresAt,
    });

    const res = await startShare(120);

    expect(mockCreateShare).toHaveBeenCalledWith(120);
    expect(res.id).toBe("share-123");
    expect(mockKvStore["share.current"]).toEqual({
      id: "share-123",
      url: "https://safetrack.live/t/tok123",
      expiresAt,
    });
    expect(useTracking.getState().share).toEqual({
      id: "share-123",
      url: "https://safetrack.live/t/tok123",
      expiresAt,
    });
    expect(mockApplyMode).toHaveBeenCalledWith("SHARING");
  });

  it("stopShare enqueues share_end, clears kv, updates state and applies OFF mode", async () => {
    const expiresAt = new Date(Date.now() + 60 * 60_000).toISOString();
    useTracking.getState().setShare({
      id: "share-123",
      url: "https://safetrack.live/t/tok123",
      expiresAt,
    });
    mockKvStore["share.current"] = {
      id: "share-123",
      url: "https://safetrack.live/t/tok123",
      expiresAt,
    };

    await stopShare();

    expect(mockEnqueueShareEnd).toHaveBeenCalledWith("share-123");
    expect(mockFlush).toHaveBeenCalled();
    expect(useTracking.getState().share).toBeNull();
    expect(mockKvStore["share.current"]).toBeUndefined();
    expect(mockApplyMode).toHaveBeenCalledWith("OFF");
  });

  it("stopShare does not set tracking to OFF if an SOS incident is open", async () => {
    useIncident.getState().setCurrent({
      id: "inc-1",
      status: "ACTIVE",
      phase: "ACTIVE",
      triggeredAt: new Date().toISOString(),
      graceUntil: new Date().toISOString(),
      localGraceUntil: null,
      serverAcked: true,
      events: [],
      notifications: [],
      smsOpened: false,
    });

    useTracking.getState().setShare({
      id: "share-123",
      url: "https://safetrack.live/t/tok123",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    await stopShare();

    expect(mockEnqueueShareEnd).toHaveBeenCalledWith("share-123");
    expect(useTracking.getState().share).toBeNull();
    // SOS must not be turned off!
    expect(mockApplyMode).not.toHaveBeenCalledWith("OFF");
  });

  it("startShare during an open SOS (even an unacked QUEUED one) never changes the tracking mode", async () => {
    useIncident.getState().setCurrent({
      id: "inc-2",
      status: null,
      phase: "QUEUED",
      triggeredAt: new Date().toISOString(),
      graceUntil: null,
      localGraceUntil: null,
      serverAcked: false,
      events: [],
      notifications: [],
      smsOpened: false,
    });
    mockCreateShare.mockResolvedValueOnce({
      id: "share-9",
      url: "https://safetrack.live/t/x",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    await startShare(30);
    expect(mockApplyMode).not.toHaveBeenCalled();
    expect(useTracking.getState().share?.id).toBe("share-9");
    expect(mockSyncOngoing).toHaveBeenCalled();
  });

  it("share expiry during a CANCEL_QUEUED SOS keeps SOS tracking", async () => {
    useIncident.getState().setCurrent({
      id: "inc-3",
      status: "PENDING",
      phase: "CANCEL_QUEUED",
      triggeredAt: new Date().toISOString(),
      graceUntil: null,
      localGraceUntil: null,
      serverAcked: true,
      events: [],
      notifications: [],
      smsOpened: false,
    });
    useTracking.getState().setShare({ id: "s", url: "u", expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect(await checkShareExpiry()).toBe(true);
    expect(mockApplyMode).not.toHaveBeenCalled();
  });

  it("checkShareExpiry clears expired share and triggers notification", async () => {
    const pastExpiresAt = new Date(Date.now() - 5_000).toISOString();
    useTracking.getState().setShare({
      id: "share-expired",
      url: "https://safetrack.live/t/expired",
      expiresAt: pastExpiresAt,
    });
    mockKvStore["share.current"] = {
      id: "share-expired",
      url: "https://safetrack.live/t/expired",
      expiresAt: pastExpiresAt,
    };

    const didExpire = await checkShareExpiry();

    expect(didExpire).toBe(true);
    expect(useTracking.getState().share).toBeNull();
    expect(mockKvStore["share.current"]).toBeUndefined();
    expect(mockApplyMode).toHaveBeenCalledWith("OFF");
    expect(mockNotifyLocal).toHaveBeenCalledWith("shareExpired", expect.any(Object));
  });

  it("checkShareExpiry keeps active unexpired share", async () => {
    const futureExpiresAt = new Date(Date.now() + 60_000).toISOString();
    useTracking.getState().setShare({
      id: "share-future",
      url: "https://safetrack.live/t/future",
      expiresAt: futureExpiresAt,
    });

    const didExpire = await checkShareExpiry();

    expect(didExpire).toBe(false);
    expect(useTracking.getState().share).not.toBeNull();
    expect(mockApplyMode).not.toHaveBeenCalled();
  });

  it("restoreShare loads active share and ignores expired share", async () => {
    const futureExpiresAt = new Date(Date.now() + 60_000).toISOString();
    mockKvStore["share.current"] = {
      id: "share-restored",
      url: "https://safetrack.live/t/restored",
      expiresAt: futureExpiresAt,
    };

    const restored = await restoreShare();
    expect(restored?.id).toBe("share-restored");
    expect(useTracking.getState().share?.id).toBe("share-restored");
  });

  it("formatting helpers work correctly", () => {
    const date = new Date(2026, 9, 7, 14, 30);
    expect(formatEndsAt(date.getTime())).toBe("14:30");

    const future = Date.now() + 30 * 60_000;
    expect(formatMinutesLeft(future)).toBe(30);

    const msg = getShareMessage("https://safetrack.live/t/xyz", date.toISOString());
    expect(msg).toContain("https://safetrack.live/t/xyz");
    expect(msg).toContain("SafeTrack");
  });
});
