import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "dotenv/config";
import pg from "pg";
import { testDatabaseUrl } from "./testDb.js";

/**
 * Create (if needed) and migrate the separate test database, then empty it. Runs once per `vitest run`.
 * Uses `prisma migrate deploy` (never resets, never touches another database).
 */
const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export default async function setup() {
  const url = testDatabaseUrl();
  const dev = process.env.DATABASE_URL;
  if (dev && !process.env.TEST_DATABASE_URL && new URL(dev).pathname === new URL(url).pathname) {
    throw new Error("Refusing to run tests against the dev database");
  }
  const dbName = new URL(url).pathname.slice(1);
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const c = new pg.Client({ connectionString: admin.toString() });
  await c.connect();
  try {
    const exists = await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (exists.rowCount === 0) await c.query(`CREATE DATABASE "${dbName.replace(/"/g, "")}"`);
  } finally {
    await c.end();
  }

  execFileSync(path.join(apiRoot, "node_modules/.bin/prisma"), ["migrate", "deploy"], {
    cwd: apiRoot,
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });

  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    await db.query(
      `TRUNCATE "Notification", "IncidentEvent", "Incident", "LocationPoint", "ShareSession", "Guardian", "User" RESTART IDENTITY CASCADE`,
    );
  } finally {
    await db.end();
  }
}
