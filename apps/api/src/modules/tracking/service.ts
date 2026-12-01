import { prisma } from "../../db.js";

export type TrackingMode = "OFF" | "SHARING" | "SOS";

/**
 * Monotonic "last known position": only moves forward in recordedAt, so a late-arriving
 * offline batch can never overwrite a newer fix. Returns true when the row was updated.
 */
export async function updateLastPosition(
  userId: string,
  p: { lat: number; lng: number; accuracy?: number | null; battery?: number | null; recordedAt: Date },
) {
  const { count } = await prisma.user.updateMany({
    where: { id: userId, OR: [{ lastAt: null }, { lastAt: { lt: p.recordedAt } }] },
    data: {
      lastLat: p.lat,
      lastLng: p.lng,
      lastAccuracy: p.accuracy ?? null,
      lastBattery: p.battery == null ? null : Math.round(p.battery),
      lastAt: p.recordedAt,
    },
  });
  return count > 0;
}

/** Shares that are not ended and not expired. */
export const activeShareWhere = (userId: string) => ({ userId, endedAt: null, expiresAt: { gt: new Date() } });
