-- AlterTable
ALTER TABLE "Guardian" ADD COLUMN     "linkExpiresAt" TIMESTAMP(3),
ADD COLUMN     "linkedAt" TIMESTAMP(3),
ADD COLUMN     "telegramName" TEXT;

-- AlterTable
ALTER TABLE "Incident" ADD COLUMN     "dispatchClaimedAt" TIMESTAMP(3),
ADD COLUMN     "dispatchedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ShareSession" ADD COLUMN     "tokenEnc" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "tokenVersion" INTEGER NOT NULL DEFAULT 0;

-- Backfill (hand-written). Keeps the raw partial index "incident_one_open_per_user" untouched.
-- Guardians already linked: their old token is now spent. Unlinked guardians get a fresh 24 h window.
UPDATE "Guardian" SET "linkedAt" = "createdAt" WHERE "telegramChatId" IS NOT NULL;
UPDATE "Guardian" SET "linkExpiresAt" = now() + interval '24 hours' WHERE "telegramChatId" IS NULL;

-- Incidents that already went through dispatch (any delivery row or NOTIFIED/NOTIFY_FAILED event)
-- must not be picked up by the new recovery sweep and re-alerted.
UPDATE "Incident" i SET "dispatchedAt" = COALESCE(i."activatedAt", i."createdAt")
WHERE i."status" <> 'PENDING'::"IncidentStatus"
  AND (EXISTS (SELECT 1 FROM "Notification" n WHERE n."incidentId" = i."id")
       OR EXISTS (SELECT 1 FROM "IncidentEvent" e WHERE e."incidentId" = i."id" AND e."type" IN ('NOTIFIED', 'NOTIFY_FAILED')));
