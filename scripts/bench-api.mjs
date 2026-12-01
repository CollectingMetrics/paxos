// Latency benchmark for the hot API paths. Run against a local API (npm run dev), never production:
// it registers throwaway users.
//   node scripts/bench-api.mjs http://localhost:3000 [concurrency=20] [requests=1000]
// Each request uses a different X-Forwarded-For address so the per-IP rate limits don't skew the numbers.
import { randomUUID } from "node:crypto";

const base = process.argv[2] ?? "http://localhost:3000";
const conc = Number(process.argv[3] ?? 20);
const total = Number(process.argv[4] ?? 1000);
let ipN = 0;
const ip = () => `10.${(ipN >> 16) & 255}.${(ipN >> 8) & 255}.${ipN++ & 255}`;

async function call(method, path, { token, body } = {}) {
  const t = performance.now();
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": ip(), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { ms: performance.now() - t, status: res.status, json: text ? JSON.parse(text) : null };
}

async function register() {
  const phone = `+9198${Math.floor(10000000 + Math.random() * 89999999)}`;
  const r = await call("POST", "/api/auth/register", { body: { name: "Bench User", phone, password: `Bench#${randomUUID()}` } });
  if (r.status >= 300) throw new Error(`register ${r.status} ${JSON.stringify(r.json)}`);
  return r.json.token;
}

async function run(name, fn) {
  const times = [];
  const codes = {};
  let i = 0;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: conc }, async () => {
      while (i < total) {
        i++;
        const r = await fn();
        times.push(r.ms);
        codes[r.status] = (codes[r.status] ?? 0) + 1;
      }
    }),
  );
  const secs = (performance.now() - t0) / 1000;
  times.sort((a, b) => a - b);
  const p = (q) => times[Math.min(times.length - 1, Math.floor(q * times.length))].toFixed(1);
  console.log(`${name.padEnd(34)} p50 ${p(0.5).padStart(6)} ms  p95 ${p(0.95).padStart(6)} ms  p99 ${p(0.99).padStart(6)} ms  ${(times.length / secs).toFixed(0).padStart(5)} req/s  ${JSON.stringify(codes)}`);
}

const tokens = await Promise.all(Array.from({ length: 20 }, register));
const share = await call("POST", "/api/shares", { token: tokens[0], body: { minutes: 60 } });
const shareToken = share.json?.url?.split("/t/")[1] ?? share.json?.token;
if (!shareToken) throw new Error(`share ${share.status} ${JSON.stringify(share.json)}`);
let k = 0;
const now = Date.now();

await run("GET /api/health", () => call("GET", "/api/health"));
await run("GET /api/public/track/:token", () => call("GET", `/api/public/track/${shareToken}`));
await run("POST /api/locations (20 points)", () => {
  const token = tokens[k++ % tokens.length];
  const points = Array.from({ length: 20 }, (_, j) => ({
    id: randomUUID(),
    lat: 12.97 + j / 1e4,
    lng: 77.59,
    accuracy: 8,
    battery: 80,
    recordedAt: new Date(now - (k * 20 + j) * 100).toISOString(),
  }));
  return call("POST", "/api/locations", { token, body: { points } });
});
await run("GET /api/auth/me", () => call("GET", "/api/auth/me", { token: tokens[k++ % tokens.length] }));
