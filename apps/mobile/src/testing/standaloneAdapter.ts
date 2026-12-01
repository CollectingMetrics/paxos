// Standalone Offline Testing Adapter.
// Encapsulates mock user, guardian, share, and reachability simulations for testing APK builds.
// Production builds NEVER execute these routines.
import type { AddGuardianBody, CreateShareResult, GuardianDTO, UserDTO } from "../api/types";
import { useGuardians } from "../store/guardians";

function toBase64(str: string): string {
  if (typeof globalThis.btoa === "function") {
    return globalThis.btoa(str);
  }
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
  let output = "";
  for (let block = 0, charCode, i = 0, map = chars; str.charAt(i | 0) || ((map = "="), i % 1); output += map.charAt(63 & (block >> (8 - (i % 1) * 8)))) {
    charCode = str.charCodeAt((i += 3 / 4));
    if (charCode > 0xff) throw new Error("InvalidCharacterError");
    block = (block << 8) | charCode;
  }
  return output;
}

/** Creates a mock signed JWT token valid for 1 year so restoreSession and jwtExpiryMs succeed. */
export function createMockToken(userId: string): string {
  const header = toBase64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const exp = Math.floor(Date.now() / 1000) + 365 * 24 * 3600; // 1 year from now
  const payload = toBase64(JSON.stringify({ id: userId, exp, tv: 1 }));
  return `${header}.${payload}.offline_mock_sig`;
}

export const standaloneAdapter = {
  /** Creates mock user data for standalone testing. */
  createMockUser(params: { name?: string; phone: string }): UserDTO {
    const trimmed = params.phone.trim();
    const phone = /^\d{10}$/.test(trimmed) ? `+91${trimmed}` : trimmed;
    return {
      id: `standalone-user-${Date.now()}`,
      name: params.name?.trim() || "Katie",
      phone,
      email: null,
      role: "USER",
    };
  },

  /** Registers a standalone mock user. */
  async register(body: { name: string; phone: string }): Promise<UserDTO> {
    return this.createMockUser(body);
  },

  /** Logs in a standalone mock user. */
  async login(loginId: string): Promise<UserDTO> {
    return this.createMockUser({ phone: loginId });
  },

  /** Creates a mock share result for standalone testing. */
  createMockShare(minutes: number): CreateShareResult {
    const id = `share-${Date.now()}`;
    const expiresAt = new Date(Date.now() + minutes * 60_000).toISOString();
    return {
      id,
      url: `https://safetrack.live/t/mock-${Date.now}`,
      expiresAt,
    };
  },

  /** Simulates guardian creation with pre-linked Telegram state. */
  createGuardian(body: AddGuardianBody): GuardianDTO {
    const store = useGuardians.getState();
    const created: GuardianDTO = {
      id: `g-${Date.now()}`,
      name: body.name.trim(),
      phone: body.phone?.trim() ? body.phone.trim() : null,
      linked: true,
      telegramLink: "https://t.me/SafeTrackAlertBot?start=offline_demo",
      telegramName: "Demo Guardian",
      createdAt: new Date().toISOString(),
      linkedAt: new Date().toISOString(),
    };
    store.upsertGuardian(created);
    return created;
  },

  /** Removes guardian locally in testing mode. */
  deleteGuardian(id: string): void {
    useGuardians.getState().removeGuardian(id);
  },

  /** Simulates a successful guardian test alert delivery. */
  sendTestAlert(): { sent: boolean } {
    return { sent: true };
  },

  /** Reissues a simulated single-use Telegram link. */
  reissueLink(id: string): GuardianDTO {
    const store = useGuardians.getState();
    const existing = store.guardians.find((g) => g.id === id);
    if (existing) {
      const updated: GuardianDTO = {
        ...existing,
        telegramLink: `https://t.me/SafeTrackAlertBot?start=offline_demo_${Date.now}`,
      };
      store.upsertGuardian(updated);
      return updated;
    }
    throw new Error("Guardian not found");
  },

  /** Simulates reachable server latency for testing UI diagnostics. */
  getReachability(): { ok: boolean; latencyMs: number } {
    return { ok: true, latencyMs: 12 };
  },
};
