import "dotenv/config";
import pg from "pg";

/**
 * CI Verification Script: Schema Invariants & Raw Partial Indexes
 *
 * Verifies that the raw PostgreSQL partial unique index `incident_one_open_per_user`
 * (created in migration 20261007063952) and related migration invariants are intact.
 *
 * Prisma schema cannot represent partial indexes (WHERE clause). If a developer runs
 * `prisma migrate dev` or `prisma db push` without care, Prisma may silently drop this
 * index, which would break the core system invariant: "at most one open incident per user".
 *
 * This script:
 * 1. Inspects pg_catalog to verify the index exists, is UNIQUE, VALID, and has the correct predicate.
 * 2. Runs an active ACID probe in a rolled-back transaction to prove that duplicate open incidents
 * are rejected with SQLSTATE 23505 (unique_violation).
 * 3. Verifies related performance indexes and ON DELETE SET NULL foreign key invariants.
 *
 * Exit codes:
 * 0: All invariants verified successfully.
 * 1: Invariant failure (e.g. index dropped, invalid, or non-unique).
 */

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error("❌ ERROR: DATABASE_URL environment variable is required.");
  process.exit(1);
}

interface IndexCatalogRow {
  index_name: string;
  table_name: string;
  is_unique: boolean;
  is_valid: boolean;
  predicate: string | null;
  index_def: string;
}

interface FkCatalogRow {
  constraint_name: string;
  table_name: string;
  foreign_table_name: string;
  delete_action: string; // 'a' = no action, 'r' = restrict, 'c' = cascade, 'n' = set null, 'd' = set default
}

const defaultDbUrl = process.env.DATABASE_URL ?? "";

export async function verifySchemaInvariants(dbUrl: string = defaultDbUrl): Promise<boolean> {
  const url = dbUrl || process.env.DATABASE_URL;
  if (!url) {
    console.error("❌ ERROR: DATABASE_URL is not set.");
    return false;
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();

  console.log("🔍 [CI Invariant Check] Connecting to database to verify schema invariants...");

  let allPassed = true;

  try {
    // -------------------------------------------------------------------------
    // 1. Verify `incident_one_open_per_user` catalog metadata
    // -------------------------------------------------------------------------
    console.log("👉 Checking catalog definition for raw index: 'incident_one_open_per_user'...");

    const indexRes = await client.query<IndexCatalogRow>(`
      SELECT
        i.relname AS index_name,
        t.relname AS table_name,
        idx.indisunique AS is_unique,
        idx.indisvalid AS is_valid,
        pg_get_expr(idx.indpred, idx.indrelid) AS predicate,
        pg_get_indexdef(idx.indexrelid) AS index_def
      FROM pg_index idx
      JOIN pg_class i ON i.oid = idx.indexrelid
      JOIN pg_class t ON t.oid = idx.indrelid
      WHERE i.relname = 'incident_one_open_per_user'
    `);

    if (indexRes.rows.length === 0) {
      console.error("❌ CRITICAL: Index 'incident_one_open_per_user' DOES NOT EXIST!");
      console.error("   The raw partial unique index was dropped or never applied.");
      allPassed = false;
    } else {
      const idx = indexRes.rows[0]!;
      console.log(`   Found index '${idx.index_name}' on table '${idx.table_name}'.`);

      if (!idx.is_unique) {
        console.error("❌ CRITICAL: Index 'incident_one_open_per_user' is NOT marked UNIQUE!");
        allPassed = false;
      } else {
        console.log("   ✅ Index is UNIQUE.");
      }

      if (!idx.is_valid) {
        console.error("❌ CRITICAL: Index 'incident_one_open_per_user' is marked INVALID!");
        console.error("   A concurrent index build or failed migration left the index corrupt.");
        allPassed = false;
      } else {
        console.log("   ✅ Index is VALID.");
      }

      const predicate = idx.predicate ?? "";
      const expectedStatuses = ["PENDING", "ACTIVE", "ACKNOWLEDGED", "EN_ROUTE"];
      const missingStatuses = expectedStatuses.filter((s) => !predicate.includes(s));

      if (missingStatuses.length > 0) {
        console.error(`❌ CRITICAL: Predicate missing open statuses: ${missingStatuses.join(", ")}`);
        console.error(`   Actual predicate: ${predicate}`);
        allPassed = false;
      } else {
        console.log("   ✅ Index predicate covers all open statuses (PENDING, ACTIVE, ACKNOWLEDGED, EN_ROUTE).");
      }
    }

    // -------------------------------------------------------------------------
    // 2. Active ACID probe: Test partial unique index enforcement
    // -------------------------------------------------------------------------
    console.log("👉 Performing active ACID insertion probe (transaction with rollback)...");

    await client.query("BEGIN");
    try {
      // Create temporary probe user
      const userRes = await client.query<{ id: string }>(`
        INSERT INTO "User" ("id", "name", "phone", "passwordHash", "role")
        VALUES (gen_random_uuid(), 'Invariant Probe User', '+19999999999', 'hash', 'USER')
        RETURNING "id"
      `);
      const probeUserId = userRes.rows[0]!.id;

      // Insert first incident (PENDING)
      await client.query(`
        INSERT INTO "Incident" ("id", "userId", "status", "triggeredAt", "graceUntil")
        VALUES (gen_random_uuid(), $1, 'PENDING', NOW(), NOW() + interval '5 seconds')
      `, [probeUserId]);

      // Attempt to insert second incident (ACTIVE) for the same user
      let violated = false;
      try {
        await client.query(`
          INSERT INTO "Incident" ("id", "userId", "status", "triggeredAt", "graceUntil")
          VALUES (gen_random_uuid(), $1, 'ACTIVE', NOW(), NOW() + interval '5 seconds')
        `, [probeUserId]);
      } catch (err: unknown) {
        const pgErr = err as { code?: string; constraint?: string; message?: string };
        if (pgErr.code === "23505") {
          violated = true;
          console.log(`   ✅ Probe confirmed: Duplicate open incident blocked with SQLSTATE 23505 (${pgErr.message})`);
        } else {
          console.error("❌ Unexpected error during duplicate probe:", err);
        }
      }

      if (!violated) {
        console.error("❌ CRITICAL: Database permitted two concurrent open incidents for the same user!");
        console.error("   The partial unique constraint failed to enforce exclusivity.");
        allPassed = false;
      }
    } finally {
      await client.query("ROLLBACK");
      console.log("   ✅ Probe transaction rolled back clean (no side-effects).");
    }

    // -------------------------------------------------------------------------
    // 3. Verify supporting performance & audit invariants
    // -------------------------------------------------------------------------
    console.log("👉 Verifying supporting indexes & foreign key actions...");

    const supportingIndexes = [
      "Incident_userId_resolvedAt_idx",
      "Incident_status_activatedAt_idx",
      "Notification_guardianId_idx",
    ];

    for (const name of supportingIndexes) {
      const res = await client.query<{ is_valid: boolean }>(`
        SELECT idx.indisvalid AS is_valid
        FROM pg_index idx
        JOIN pg_class i ON i.oid = idx.indexrelid
        WHERE i.relname = $1
      `, [name]);

      if (res.rows.length === 0) {
        console.error(`❌ WARNING: Performance index '${name}' is missing.`);
        allPassed = false;
      } else if (!res.rows[0]!.is_valid) {
        console.error(`❌ CRITICAL: Index '${name}' exists but is INVALID.`);
        allPassed = false;
      } else {
        console.log(`   ✅ Index '${name}' is present and valid.`);
      }
    }

    // Check Notification_guardianId_fkey ON DELETE SET NULL
    const fkRes = await client.query<FkCatalogRow>(`
      SELECT
        c.conname AS constraint_name,
        t.relname AS table_name,
        ft.relname AS foreign_table_name,
        c.confdeltype AS delete_action
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_class ft ON ft.oid = c.confrelid
      WHERE c.conname = 'Notification_guardianId_fkey'
    `);

    if (fkRes.rows.length === 0) {
      console.error("❌ WARNING: Foreign key constraint 'Notification_guardianId_fkey' missing.");
      allPassed = false;
    } else {
      const fk = fkRes.rows[0]!;
      // 'n' = SET NULL
      if (fk.delete_action === "n") {
        console.log("   ✅ Foreign key 'Notification_guardianId_fkey' has ON DELETE SET NULL (delivery audit preserved).");
      } else {
        console.error(`❌ CRITICAL: 'Notification_guardianId_fkey' delete action is '${fk.delete_action}', expected 'n' (SET NULL).`);
        allPassed = false;
      }
    }

    return allPassed;
  } finally {
    await client.end();
  }
}

// Direct CLI invocation
const isMain = process.argv[1] && (process.argv[1].endsWith("verify-schema-invariants.ts") || process.argv[1].endsWith("verify-schema-invariants.js"));
if (isMain) {
  verifySchemaInvariants()
    .then((passed) => {
      if (passed) {
        console.log("\n✨ [CI Invariant Check] ALL SCHEMA INVARIANTS VERIFIED SUCCESSFULLY.");
        process.exit(0);
      } else {
        console.error("\n💥 [CI Invariant Check] SCHEMA INVARIANT VIOLATION DETECTED!");
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error("💥 Unhandled failure running invariant verification:", err);
      process.exit(1);
    });
}
