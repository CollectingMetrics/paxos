-- O3 · PF-17 indexes + CR-33 delivery audit survives guardian deletion.
-- Keeps the raw partial unique index "incident_one_open_per_user" untouched.

-- CR-33: Notification → Guardian becomes ON DELETE SET NULL with a name snapshot.
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_guardianId_fkey";
ALTER TABLE "Notification" ADD COLUMN "guardianName" TEXT NOT NULL DEFAULT '',
ALTER COLUMN "guardianId" DROP NOT NULL;
UPDATE "Notification" n SET "guardianName" = g."name" FROM "Guardian" g WHERE g."id" = n."guardianId";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- PF-17
CREATE INDEX "Incident_userId_resolvedAt_idx" ON "Incident"("userId", "resolvedAt");
CREATE INDEX "Incident_status_activatedAt_idx" ON "Incident"("status", "activatedAt");
CREATE INDEX "Notification_guardianId_idx" ON "Notification"("guardianId");
