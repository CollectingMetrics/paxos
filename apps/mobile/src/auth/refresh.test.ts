// session refresh + socket auth codes.
// Auth/actions syncs the ongoing notification; keep expo-notifications out of these tests.
jest.mock("../notifications/ongoing", () => ({ syncOngoingNotification: jest.fn(async () => undefined) }));
jest.mock("expo-sqlite", () => ({ openDatabaseAsync: jest.fn() }));
jest.mock("../outbox", () => ({ resetForUser: jest.fn(async () => undefined) }));
jest.mock("../db/kv", () => ({ kv: { get: jest.fn(), set: jest.fn(), del: jest.fn() } }));
const mockToken: { value: string | null } = { value: null };
jest.mock("./session", () => ({
  getToken: jest.fn(async () => mockToken.value),
  getUser: jest.fn(async () => null),
  clearSession: jest.fn(async () => undefined),
  clearToken: jest.fn(async () => undefined),
  restoreSession: jest.fn(async () => null),
  saveSession: jest.fn(async () => undefined),
  saveToken: jest.fn(async (t: string) => {
    mockToken.value = t;
  }),
  saveUser: jest.fn(async () => undefined),
}));
jest.mock("../api/auth", () => ({ login: jest.fn(), me: jest.fn(), register: jest.fn(), refreshToken: jest.fn() }));

/* eslint-disable import/first */
import { refreshToken } from "../api/auth";
import { resetForUser } from "../outbox";
import { useSession } from "../store/session";
import { __resetAuthActionsForTests, refreshSession } from "./actions";
/* eslint-enable import/first */

const jwt = (expMs: number) => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(expMs / 1000) })).toString("base64")}.s`;
const DAY = 24 * 60 * 60 * 1000;
const refresh = refreshToken as jest.Mock;

beforeAll(() => {
  for (const k of ["log", "warn", "error", "info", "debug"] as const) jest.spyOn(console, k).mockImplementation(() => undefined);
});
beforeEach(() => {
  jest.clearAllMocks();
  __resetAuthActionsForTests();
  useSession.setState({
    status: "signedIn",
    user: { id: "u1", name: "P", phone: "+91", email: null, role: "USER" },
    tokenExp: null,
    signedOutReason: null,
  });
});

describe("refreshSession", () => {
  it("does nothing while the token is fresh", async () => {
    mockToken.value = jwt(Date.now() + 7 * DAY);
    expect(await refreshSession()).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("swaps an ageing token for a fresh one and unblocks the outbox", async () => {
    mockToken.value = jwt(Date.now() + 2 * DAY);
    const fresh = jwt(Date.now() + 7 * DAY);
    refresh.mockResolvedValue({ token: fresh });
    expect(await refreshSession()).toBe(true);
    expect(mockToken.value).toBe(fresh);
    expect(resetForUser).toHaveBeenCalledWith("u1");
    expect(useSession.getState().tokenExp).toBe(Math.floor((Date.now() + 7 * DAY) / 1000) * 1000);
  });

  it("is single-flight and throttled", async () => {
    mockToken.value = jwt(Date.now() + 2 * DAY);
    refresh.mockRejectedValue({ kind: "network" });
    await Promise.all([refreshSession(), refreshSession()]);
    await refreshSession();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("an already-expired token can't be refreshed: the session expires", async () => {
    mockToken.value = jwt(Date.now() - 1000);
    expect(await refreshSession()).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    expect(useSession.getState()).toMatchObject({ status: "signedOut", signedOutReason: "expired" });
  });
});
