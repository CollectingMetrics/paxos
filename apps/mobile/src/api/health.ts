// GET /health → server reachability + latency for the Health screen / connectivity store. Never throws.
import { TIMEOUT } from "../config";
import { request } from "./client";
import type { HealthDTO } from "./types";

export async function ping(): Promise<{ ok: boolean; latencyMs: number }> {
  const startedAt = Date.now();
  try {
    const res = await request<HealthDTO>("GET", "/health", { auth: false, retry: false, timeoutMs: TIMEOUT.serverPing });
    return { ok: res?.ok === true, latencyMs: Date.now() - startedAt };
  } catch {
    return { ok: false, latencyMs: Date.now() - startedAt };
  }
}
