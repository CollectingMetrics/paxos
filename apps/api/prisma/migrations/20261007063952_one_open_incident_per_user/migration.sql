-- One open incident per user: repeated SOS presses fold into the existing incident.
CREATE UNIQUE INDEX "incident_one_open_per_user" ON "Incident"("userId")
WHERE "status" IN ('PENDING', 'ACTIVE', 'ACKNOWLEDGED', 'EN_ROUTE');
