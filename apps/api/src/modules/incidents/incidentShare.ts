import { prisma } from "../../db.js";
import { env } from "../../env.js";
import { openToken, randomToken, sealToken, sha256 } from "../../lib/tokens.js";
import { emitShareEnded, forgetIncidentShare } from "./realtime.js";

/**
 * Every activated incident gets its own ShareSession (24 h) so guardians can follow it live.
 * sha256(token) is the lookup key; the token itself is also kept sealed (AES-256-GCM, `tokenEnc`) so the
 * same live URL can be rebuilt for retries, escalation and resends even after a restart.
 * The sealed copy is wiped when the share ends.
 */
const INCIDENT_SHARE_MS = 24 * 60 * 60 * 1000;

export const shareUrlFor = (token: string) => `${env.PUBLIC_URL.replace(/\/+$/, "")}/t/${token}`;

/** Create (or re-key) the incident's share. Returns the live URL. */
export async function createIncidentShare(incidentId: string, userId: string): Promise<string> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + INCIDENT_SHARE_MS);
  const data = { tokenHash: sha256(token), tokenEnc: sealToken(token), expiresAt };
  await prisma.shareSession.upsert({
    where: { incidentId },
    create: { incidentId, userId, ...data },
    update: { ...data, endedAt: null },
  });
  return shareUrlFor(token);
}

/**
 * The incident's live URL for a (re)send. Reuses the existing link whenever it can be recovered; re-keys only
 * if no guardian holds the old link yet. null = unrecoverable (legacy share or rotated secret) and delivered.
 */
export async function incidentShareUrl(incidentId: string, userId: string): Promise<string | null> {
  const share = await prisma.shareSession.findUnique({ where: { incidentId } });
  if (share && !share.endedAt && share.expiresAt > new Date() && share.tokenEnc) {
    const token = openToken(share.tokenEnc);
    if (token && sha256(token) === share.tokenHash) return shareUrlFor(token);
  }
  if (share) {
    const delivered = await prisma.notification.count({ where: { incidentId, status: "SENT" } });
    if (delivered > 0) return null; // re-keying would break the link guardians already have
  }
  return createIncidentShare(incidentId, userId);
}

/** End the incident's share (on cancel/resolve) and tell the guardian page. */
export async function endIncidentShare(incidentId: string) {
  const share = await prisma.shareSession.findUnique({ where: { incidentId } });
  if (!share || share.endedAt) return;
  await prisma.shareSession.update({ where: { id: share.id }, data: { endedAt: new Date(), tokenEnc: null } });
  forgetIncidentShare(incidentId);
  emitShareEnded(share.id);
}
