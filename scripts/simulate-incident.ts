/**
 * SafeTrack Incident Simulator for Web Dashboard Development
 *
 * Runs an active emergency incident with real-time moving GPS coordinates.
 * Allows the web dashboard developer to test:
 * - Real-time alarm on incident:new
 * - Moving map marker & polyline breadcrumb trail
 * - Acknowledge, En Route, and Resolve actions
 *
 * Usage:
 * npm run simulate:incident
 *
 * hardening:
 * - prints no credentials and no precise coordinates (step, battery and status only);
 * - single instance per machine (a PID lock file in the OS temp dir): two producers for one user drew a
 * zig-zag trail;
 * - resumes from the user's last known position when it attaches to an already-open incident;
 * - signs its JWT with the user's current tokenVersion (no misleading 401 after a logout);
 * - refuses to run against a non-local DATABASE_URL;
 * - Ctrl+C cancels / resolves ("I'm safe") the incident it created, through the API (the state machine).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const API_BASE = "http://localhost:3000/api";
export const LOCK_PATH = path.join(os.tmpdir(), "safetrack-simulate-incident.lock");

// Bengaluru starting position (Cubbon Park area)
const START_LAT = 12.9767;
const START_LNG = 77.5993;

function loadEnv() {
  const envPath = path.resolve(__dirname, "../apps/api/.env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf-8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx !== -1) {
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM"; // exists, owned by someone else
  }
};

/**
 * Single-instance guard. Returns a release function, or null when another live simulator holds the lock.
 * A lock left behind by a crashed run (dead PID) is taken over.
 */
export function acquireLock(lockPath = LOCK_PATH, pid = process.pid): (() => void) | null {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lockPath, String(pid), { flag: "wx" });
      return () => {
        try {
          if (fs.readFileSync(lockPath, "utf-8").trim() === String(pid)) fs.unlinkSync(lockPath);
        } catch {
          /* already gone */
        }
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const holder = Number.parseInt(fs.readFileSync(lockPath, "utf-8").trim(), 10);
      if (Number.isFinite(holder) && holder !== pid && pidAlive(holder)) return null;
      fs.rmSync(lockPath, { force: true }); // stale lock
    }
  }
  return null;
}

/** Only ever touch a local dev database from this script. */
export function isLocalDatabase(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

/** One progress line: no coordinates (hard rule 2). */
export const formatStep = (step: number, battery: number, status: string) =>
  `📍 [Step ${step}] Battery: ${battery}% · Status: ${status}`;

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  loadEnv();
  if (!isLocalDatabase(process.env.DATABASE_URL)) {
    console.error("❌ DATABASE_URL in apps/api/.env is not a local database. The simulator only runs against local dev data.");
    process.exit(1);
  }
  const release = acquireLock();
  if (!release) {
    console.error(`❌ Another simulator is already running (lock: ${LOCK_PATH}). Stop it first.`);
    process.exit(1);
  }
  process.on("exit", release);

  const { prisma } = await import("../apps/api/src/db");
  const { signJwt } = await import("../apps/api/src/lib/tokens");

  console.log("\n========================================================");
  console.log("🚨  SafeTrack Emergency Response Simulator Starting...  🚨");
  console.log("========================================================\n");

  // 1. Ensure test victim user exists in database
  const victim = await prisma.user.upsert({
    where: { phone: "+919876543210" },
    update: {},
    create: {
      name: "Aanya Sharma",
      phone: "+919876543210",
      email: "aanya.test@safetrack.org",
      passwordHash: "dummyhash",
      role: "USER",
    },
  });

  // The token carries the user's current tokenVersion, or every call would be 401 TOKEN_REVOKED.
  const token = await signJwt({ id: victim.id, role: "USER", name: victim.name, tokenVersion: victim.tokenVersion });
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  let incidentId: string | null = null;
  let createdHere = false;
  // Ctrl+C: close what we opened, through the API (state machine + IncidentEvent), never a raw status update.
  let stopping = false;
  process.on("SIGINT", () => {
    if (stopping) process.exit(130);
    stopping = true;
    if (!createdHere || !incidentId) {
      console.log("\n👋 Stopped. The incident was not started by this run, so it is left open.");
      process.exit(130);
    }
    console.log("\n🛑 Stopping: closing the simulated incident...");
    fetch(`${API_BASE}/incidents/${incidentId}/cancel`, { method: "POST", headers })
      .then(async (r) => {
        if (r.ok) console.log(`✅ Incident closed (${((await r.json()) as { status: string }).status}).`);
        else console.warn(`⚠️ Could not close the incident (HTTP ${r.status}). Close it from the dashboard.`);
      })
      .catch(() => console.warn("⚠️ Could not reach the API to close the incident. Close it from the dashboard."))
      .finally(() => process.exit(130));
  });

  // 2. Check if an incident is already open
  let curLat = START_LAT;
  let curLng = START_LNG;
  const currentRes = await fetch(`${API_BASE}/incidents/current`, { headers });
  const current = currentRes.ok ? await currentRes.json() : null;

  if (current && current.status !== "RESOLVED" && current.status !== "CANCELLED") {
    incidentId = current.id;
    // Resume where the trail left off instead of jumping back to the start (no zig-zag / backwards jump).
    if (victim.lastLat != null && victim.lastLng != null) {
      curLat = victim.lastLat;
      curLng = victim.lastLng;
    }
    console.log(`ℹ️  Attached to the existing open incident ${incidentId} (Status: ${current.status})`);
  } else {
    // 3. Trigger new emergency incident
    incidentId = crypto.randomUUID();
    createdHere = true; // from here on, Ctrl+C cancels it (a 404 just means it was never created)
    console.log(`📡 Triggering SOS alert for ${victim.name}...`);
    const createRes = await fetch(`${API_BASE}/incidents`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: incidentId,
        lat: START_LAT,
        lng: START_LNG,
        accuracy: 6.2,
        battery: 78,
        fixAt: new Date().toISOString(),
        triggeredAt: new Date().toISOString(),
        trigger: "APP_BUTTON",
      }),
    });

    if (!createRes.ok) {
      console.error(`❌ Failed to create incident (HTTP ${createRes.status})`);
      process.exit(1);
    }
    console.log(`⏳ Grace period active (5 seconds)... Waiting for activation...`);
    await sleep(6000);
  }

  console.log("\n--------------------------------------------------------");
  console.log(`🚨 ACTIVE INCIDENT: ${incidentId}`);
  console.log("👀 Open your browser at: http://localhost:5173/dashboard");
  console.log("✨ Log in with SEED_RESPONDER_EMAIL from apps/api/.env (password: SEED_RESPONDER_PASSWORD)");
  console.log("🛑 Ctrl+C closes the incident this run created.");
  console.log("--------------------------------------------------------\n");

  // 4. Simulate moving victim along a path in Bengaluru
  let battery = 78;
  let step = 0;

  console.log("🚶 Streaming live GPS breadcrumbs every 3 seconds...");

  while (!stopping) {
    step++;
    // Walk slowly towards MG Road / Brigade Road (~15 meters per step)
    curLat += 0.00012 + (Math.random() - 0.5) * 0.00004;
    curLng += 0.00015 + (Math.random() - 0.5) * 0.00004;
    if (step % 5 === 0 && battery > 10) battery--;

    const locRes = await fetch(`${API_BASE}/locations`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        points: [
          {
            id: crypto.randomUUID(),
            lat: curLat,
            lng: curLng,
            accuracy: 4.5,
            battery,
            recordedAt: new Date().toISOString(),
          },
        ],
      }),
    });

    if (locRes.ok) {
      const data = await locRes.json();
      const status = data.incidentStatus ?? "UNKNOWN";
      console.log(formatStep(step, battery, status));

      if (status === "RESOLVED" || status === "CANCELLED") {
        console.log("\n========================================================");
        console.log(`✅ Incident ${status} on the dashboard!`);
        console.log("🎉 Test completed successfully.");
        console.log("========================================================\n");
        break;
      }
    } else {
      console.warn(`⚠️ Location update failed (HTTP ${locRes.status})`);
    }

    await sleep(3000);
  }

  if (!stopping) process.exit(0);
}

const invokedDirectly = process.argv[1] ? path.resolve(process.argv[1]) === __filename : false;
if (invokedDirectly) {
  main().catch((err) => {
    console.error("Simulator error:", (err as Error).message);
    process.exit(1);
  });
}
