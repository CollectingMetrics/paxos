// Persistence adapter for the self-attested HyperOS steps.
// SQLite kv only (AsyncStorage removed in; every earlier write was mirrored to kv, so nothing is lost).
import { kv } from "../db/kv";
import { log } from "../lib/log";
import type { OemAck, OemStep } from "./types";

const KV_KEY = "perm.oemAck";
const EMPTY: OemAck = { batteryAt: null, autostartAt: null };

let cache: OemAck | null = null;

function normalise(v: unknown): OemAck {
  if (!v || typeof v !== "object") return { ...EMPTY };
  const o = v as Partial<OemAck>;
  return {
    batteryAt: typeof o.batteryAt === "number" ? o.batteryAt : null,
    autostartAt: typeof o.autostartAt === "number" ? o.autostartAt : null,
  };
}

export async function loadOemAck(): Promise<OemAck> {
  if (cache) return cache;
  try {
    cache = normalise(await kv.get<OemAck>(KV_KEY));
  } catch (e) {
    log.warn("oemAck kv load failed", e);
    return { ...EMPTY }; // not cached: the next call retries the read
  }
  return cache;
}

export async function saveOemAck(step: OemStep, done: boolean, now = Date.now()): Promise<OemAck> {
  const prev = await loadOemAck();
  const next: OemAck = { ...prev, [step === "battery" ? "batteryAt" : "autostartAt"]: done ? now : null };
  cache = next;

  try {
    await kv.set(KV_KEY, next);
  } catch (e) {
    log.warn("oemAck kv save failed", e);
  }
  return next;
}

/** Test hook. */
export function __resetOemAckCache(): void {
  cache = null;
}
