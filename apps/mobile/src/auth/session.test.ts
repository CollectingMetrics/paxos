/// <reference types="jest" />
import * as SecureStore from "expo-secure-store";
import { useSession } from "../store/session";
import { loginWith, logout, addLogoutHook, expireSession } from "./actions";
import { __resetSessionCacheForTests, clearSession, getToken, getUserId, restoreSession, saveSession } from "./session";

// Auth/actions syncs the ongoing notification; keep expo-notifications out of these tests.
jest.mock("../notifications/ongoing", () => ({ syncOngoingNotification: jest.fn(async () => undefined) }));
jest.mock("expo-secure-store", () => {
  const mem = new Map<string, string>();
  return {
    __mem: mem,
    getItemAsync: jest.fn(async (k: string) => mem.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void mem.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void mem.delete(k)),
  };
});
const mem = (SecureStore as unknown as { __mem: Map<string, string> }).__mem;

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

const mockResetForUser = jest.fn(async (userId: string) => {
  mockKvStore["session.userId"] = userId;
});
jest.mock("../outbox", () => ({
  resetForUser: (userId: string) => mockResetForUser(userId),
}));

const b64 = (o: object) => globalThis.btoa(JSON.stringify(o)).replace(/=+$/, "");
const jwt = (expSec: number) => `${b64({ alg: "HS256" })}.${b64({ sub: "u1", exp: expSec })}.sig`;
const future = () => jwt(Math.floor(Date.now() / 1000) + 3600);
const user = { id: "u1", name: "Asha", phone: "+919876543210", email: null, role: "USER" as const };

beforeEach(async () => {
  mem.clear();
  for (const k of Object.keys(mockKvStore)) delete mockKvStore[k];
  __resetSessionCacheForTests();
  jest.clearAllMocks();
});

describe("auth/session", () => {
  it("persists under st.token / st.user and reads back headless (fresh cache)", async () => {
    const t = future();
    await saveSession(t, user);
    expect(mem.get("st.token")).toBe(t);
    expect(JSON.parse(mem.get("st.user")!)).toEqual(user);
    __resetSessionCacheForTests();
    expect(await getToken()).toBe(t);
    expect(await getUserId()).toBe("u1");
  });

  it("caches the token in memory", async () => {
    await saveSession(future(), user);
    __resetSessionCacheForTests();
    await getToken();
    await getToken();
    expect(SecureStore.getItemAsync).toHaveBeenCalledTimes(1);
  });

  it("never passes requireAuthentication", async () => {
    await saveSession(future(), user);
    for (const call of (SecureStore.setItemAsync as jest.Mock).mock.calls) expect(call[2]?.requireAuthentication).toBeFalsy();
  });

  it("clearSession wipes storage and cache", async () => {
    await saveSession(future(), user);
    await clearSession();
    expect(mem.size).toBe(0);
    expect(await getToken()).toBeNull();
  });

  it("restoreSession: valid → session; expired / missing → null", async () => {
    const t = future();
    await saveSession(t, user);
    __resetSessionCacheForTests();
    expect(await restoreSession()).toEqual({ token: t, user });
    await saveSession(jwt(Math.floor(Date.now() / 1000) - 10), user);
    expect(await restoreSession()).toBeNull();
    await clearSession();
    expect(await restoreSession()).toBeNull();
  });

  it("returns null (and doesn't cache) when SecureStore throws", async () => {
    (SecureStore.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error("keystore"));
    expect(await getToken()).toBeNull();
    mem.set("st.token", "later");
    expect(await getToken()).toBe("later");
  });
});

describe("session store + actions", () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    useSession.setState({ status: "loading", user: null, tokenExp: null, signedOutReason: null });
  });
  const ok = (body: unknown, status = 200) => ({
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  });

  it("restore() → signedIn / signedOut", async () => {
    await useSession.getState().restore();
    expect(useSession.getState().status).toBe("signedOut");
    await saveSession(future(), user);
    await useSession.getState().restore();
    expect(useSession.getState()).toMatchObject({ status: "signedIn", user });
    expect(useSession.getState().tokenExp).toBeGreaterThan(Date.now());
    expect(mockResetForUser).toHaveBeenCalledWith("u1");
    expect(mockKvStore["session.userId"]).toBe("u1");
  });

  it("loginWith → persists and signs in", async () => {
    const t = future();
    fetchMock.mockResolvedValueOnce(ok({ token: t, user }));
    await expect(loginWith(" 9876543210 ", "secret123")).resolves.toEqual(user);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ login: "9876543210", password: "secret123" });
    expect(useSession.getState().status).toBe("signedIn");
    expect(mem.get("st.token")).toBe(t);
    expect(mockResetForUser).toHaveBeenCalledWith("u1");
    expect(mockKvStore["session.userId"]).toBe("u1");
  });

  it("loginWith wrong password → ApiError with server message, stays signed out", async () => {
    fetchMock.mockResolvedValueOnce(ok({ error: { code: "UNAUTHORIZED", message: "Wrong phone/email or password" } }, 401));
    await expect(loginWith("9876543210", "nope")).rejects.toMatchObject({ message: "Wrong phone/email or password" });
    expect(useSession.getState().status).toBe("loading");
    expect(mem.size).toBe(0);
  });

  it("logout runs hooks then clears", async () => {
    await saveSession(future(), user);
    await useSession.getState().restore();
    const hook = jest.fn();
    const off = addLogoutHook(hook);
    await logout();
    off();
    expect(hook).toHaveBeenCalled();
    expect(useSession.getState()).toMatchObject({ status: "signedOut", signedOutReason: "user" });
    expect(await getToken()).toBeNull();
    expect(mockKvStore["session.userId"]).toBeUndefined();
  });

  it("expireSession marks reason expired", async () => {
    await saveSession(future(), user);
    await useSession.getState().restore();
    await expireSession();
    expect(useSession.getState()).toMatchObject({ status: "signedOut", signedOutReason: "expired" });
  });
});

beforeAll(() => {
  for (const m of ["log", "warn", "info"] as const) jest.spyOn(console, m).mockImplementation(() => {});
});
