import { randomUUID } from "node:crypto";

const targetArg = process.argv[2]?.trim();

if (!targetArg || !targetArg.startsWith("http")) {
  console.error("Usage: tsx scripts/cloud-smoke.ts <targetUrl>");
  console.error("Example: tsx scripts/cloud-smoke.ts https://safetrack.onrender.com");
  process.exit(1);
}

const targetUrl = targetArg.replace(/\/+$/, "");

async function runSmokeTests() {
  let token: string | null = null;
  let incidentId: string | null = null;

  console.log(`Running cloud smoke tests against: ${targetUrl}\n`);

  // Step 1: GET /api/health -> verify res.ok, db === "up", telegram === "polling".
  try {
    const res = await fetch(`${targetUrl}/api/health`);
    if (!res.ok) {
      throw new Error(`Health check returned HTTP ${res.status}`);
    }
    const body = (await res.json()) as { ok?: boolean; db?: string; telegram?: string; telegramIssue?: string };
    if (!body.ok || body.db !== "up" || body.telegram !== "polling") {
      const why = body.telegramIssue ? ` (${body.telegramIssue}: see docs/deployment.md#changing-the-telegram-bot)` : "";
      throw new Error(`Health check invalid: db=${body.db}, telegram=${body.telegram}${why}, ok=${body.ok}`);
    }
    console.log("✅ Step 1: GET /api/health -> res.ok, db === 'up', telegram === 'polling'");
  } catch (err) {
    console.error("❌ Step 1: GET /api/health failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  // Step 2: POST /api/auth/register with random throwaway user (random phone, strong password). Store token.
  try {
    const randomSuffix = Math.floor(100000000 + Math.random() * 900000000);
    const phone = `+919${randomSuffix}`;
    const password = `SmokePass#${randomUUID().slice(0, 8)}!`;
    const name = `Smoke Test ${randomSuffix}`;

    const res = await fetch(`${targetUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, phone, password }),
    });

    if (res.status !== 201) {
      throw new Error(`Registration returned HTTP ${res.status}`);
    }

    const body = (await res.json()) as { token?: string };
    if (!body.token || typeof body.token !== "string") {
      throw new Error("No token returned in registration response");
    }

    token = body.token;
    console.log("✅ Step 2: POST /api/auth/register -> user registered, token acquired");
  } catch (err) {
    console.error("❌ Step 2: POST /api/auth/register failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  // Step 3: POST /api/guardians with Authorization header -> verify telegramLink starts with "https://t.me/".
  try {
    const res = await fetch(`${targetUrl}/api/guardians`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "Smoke Test Guardian",
        phone: "+919876543210",
      }),
    });

    if (res.status !== 201) {
      throw new Error(`Create guardian returned HTTP ${res.status}`);
    }

    const body = (await res.json()) as { telegramLink?: string | null };
    if (!body.telegramLink || !body.telegramLink.startsWith("https://t.me/")) {
      throw new Error(`telegramLink does not start with 'https://t.me/'`);
    }

    console.log("✅ Step 3: POST /api/guardians -> telegramLink starts with 'https://t.me/'");
  } catch (err) {
    console.error("❌ Step 3: POST /api/guardians failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  // Step 4: POST /api/incidents with Authorization header -> verify 201 status, and GET /api/incidents/current is active.
  try {
    incidentId = randomUUID();
    const createRes = await fetch(`${targetUrl}/api/incidents`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        id: incidentId,
        lat: 12.9716,
        lng: 77.5946,
        accuracy: 15,
        battery: 90,
        fixAt: new Date().toISOString(),
        triggeredAt: new Date().toISOString(),
        trigger: "APP_BUTTON",
      }),
    });

    if (createRes.status !== 201) {
      throw new Error(`Create incident returned HTTP ${createRes.status}`);
    }

    const currentRes = await fetch(`${targetUrl}/api/incidents/current`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (currentRes.status !== 200) {
      throw new Error(`GET /api/incidents/current returned HTTP ${currentRes.status}`);
    }

    const currentBody = (await currentRes.json()) as { id?: string; status?: string } | null;
    const isActive =
      currentBody !== null &&
      currentBody.id === incidentId &&
      (currentBody.status === "PENDING" || currentBody.status === "ACTIVE");

    if (!isActive) {
      throw new Error(`Current incident is not active (id=${currentBody?.id}, status=${currentBody?.status})`);
    }

    console.log(`✅ Step 4: POST /api/incidents -> 201, GET /api/incidents/current is active (${currentBody.status})`);
  } catch (err) {
    console.error("❌ Step 4: POST /api/incidents failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  // Step 5: POST /api/locations with Authorization header -> verify points ingested (200 status).
  try {
    const locRes = await fetch(`${targetUrl}/api/locations`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        points: [
          {
            id: randomUUID(),
            lat: 12.9718,
            lng: 77.5948,
            accuracy: 10,
            battery: 89,
            recordedAt: new Date().toISOString(),
          },
        ],
      }),
    });

    if (locRes.status !== 200) {
      throw new Error(`POST /api/locations returned HTTP ${locRes.status}`);
    }

    const locBody = (await locRes.json()) as { accepted?: string[] };
    if (!Array.isArray(locBody.accepted) || locBody.accepted.length < 1) {
      throw new Error("No points ingested in response");
    }

    console.log("✅ Step 5: POST /api/locations -> points ingested (200)");
  } catch (err) {
    console.error("❌ Step 5: POST /api/locations failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  // Step 6: POST /api/incidents/:id/cancel with Authorization header -> verify 200 status and status === "CANCELLED". Then DELETE /api/auth/me removes the test user (204 status).
  try {
    const cancelRes = await fetch(`${targetUrl}/api/incidents/${incidentId}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });

    if (cancelRes.status !== 200) {
      throw new Error(`Cancel incident returned HTTP ${cancelRes.status}`);
    }

    const cancelBody = (await cancelRes.json()) as { status?: string };
    if (cancelBody.status !== "CANCELLED") {
      throw new Error(`Expected incident status 'CANCELLED', got '${cancelBody.status}'`);
    }

    const deleteRes = await fetch(`${targetUrl}/api/auth/me`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });

    if (deleteRes.status !== 204) {
      throw new Error(`DELETE /api/auth/me returned HTTP ${deleteRes.status}`);
    }

    console.log("✅ Step 6: POST /api/incidents/:id/cancel -> status === 'CANCELLED', DELETE /api/auth/me -> 204");
  } catch (err) {
    console.error("❌ Step 6: POST /api/incidents/:id/cancel failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  console.log("\nAll 6 smoke test steps passed successfully! 🎉");
}

runSmokeTests().catch((err) => {
  console.error("Unexpected error running smoke test:", err);
  process.exit(1);
});
