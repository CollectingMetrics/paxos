import { Router } from "express";
import { z } from "zod";
import { Prisma, prisma } from "../../db.js";
import { notFound } from "../../lib/errors.js";
import { PUBLIC_EVENT_TYPES, type PublicTrackDTO, type PublicTrackEndedDTO } from "../../contracts.js";
import { randomToken, sha256 } from "../../lib/tokens.js";
import { currentUser, requireAuth, requireRole } from "../../middleware/auth.js";
import { locationsLimiter, publicTrackLimiter, shareEndLimiter, sharesLimiter } from "../../middleware/rateLimit.js";
import { body, IdParam, params, parse, query } from "../../middleware/validate.js";
import { emitTo } from "../../realtime/socket.js";
import { toEventDTO } from "../incidents/dto.js";
import { TRIGGER_BACKDATE_MAX_MS } from "../incidents/service.js";
import { shareUrlFor } from "../incidents/incidentShare.js";
import { emitShareEnded, publicEvent } from "../incidents/realtime.js";
import { isLive, isOpen, LIVE_STATUSES, OPEN_STATUSES, type IncidentStatus } from "../incidents/stateMachine.js";
import { activeShareWhere, type TrackingMode, updateLastPosition } from "./service.js";

const LocationPointIn = z.object({
  id: z.uuid(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).nullable().optional(),
  battery: z.number().min(0).max(100).nullable().optional(),
  recordedAt: z.iso.datetime({ offset: true }),
});
const LocationsBody = z.object({ points: z.array(LocationPointIn).min(1).max(100) });
const ShareBody = z.object({ minutes: z.number().int().min(15).max(1440).default(120) });
const TokenParam = z.object({ token: z.string().min(16).max(128) });

// ───────────────────────────── /api/locations ─────────────────────────────
export const locationsRouter = Router();
locationsRouter.use(requireAuth, requireRole("USER"));

/** A point stamped further ahead than this is treated as "now" (a fast phone clock must not freeze lastAt). */
export const FUTURE_SKEW_MS = 5000;
const RECENT_CLOSED_MS = 10 * 60 * 1000;

type IncidentSpan = { id: string; status: string; triggeredAt: Date; resolvedAt: Date | null; createdAt: Date };

/**
 * Where an incident's span starts, on server time: the (clamped) client triggeredAt, but never more
 * than 15 min before the server created the row. Also bounds rows stored before the clamp existed.
 */
export const incidentSpanStart = (i: { triggeredAt: Date; createdAt: Date }) =>
  new Date(Math.max(i.triggeredAt.getTime(), i.createdAt.getTime() - TRIGGER_BACKDATE_MAX_MS));

/**
 * The incident a point belongs to is decided by its recordedAt, not by upload time: the newest incident
 * with spanStart ≤ recordedAt ≤ (resolvedAt ?? now). Late SOS backfill lands on its incident; an old
 * offline backlog uploaded during an SOS doesn't.
 */
export function incidentForPoint(recordedAt: Date, spans: IncidentSpan[], now: Date): string | null {
  for (const i of spans) {
    if (incidentSpanStart(i) <= recordedAt && recordedAt <= (i.resolvedAt ?? now)) return i.id;
  }
  return null;
}

locationsRouter.post("/", locationsLimiter, async (req, res) => {
  const user = currentUser(req);
  const { points } = body(req, LocationsBody);
  const nowMs = Date.now();
  const now = new Date(nowMs);

  const stamped = points.map((p) => {
    const recordedAt = new Date(p.recordedAt);
    return { p, recordedAt: recordedAt.getTime() > nowMs + FUTURE_SKEW_MS ? now : recordedAt };
  });
  const minAt = new Date(Math.min(...stamped.map((s) => s.recordedAt.getTime())));
  const maxAt = new Date(Math.max(...stamped.map((s) => s.recordedAt.getTime())));

  // One incident query (open one, recently closed one, and every incident overlapping the batch) and the
  // share lookup, in parallel. Uses the (userId, resolvedAt) index plus the one-open-per-user index.
  const [spans, shares] = await Promise.all([
    prisma.incident.findMany({
      where: {
        userId: user.id,
        OR: [
          { status: { in: [...OPEN_STATUSES] } },
          { resolvedAt: { gte: new Date(nowMs - RECENT_CLOSED_MS) } },
          { triggeredAt: { lte: maxAt }, OR: [{ resolvedAt: null }, { resolvedAt: { gte: minAt } }] },
        ],
      },
      select: { id: true, status: true, triggeredAt: true, resolvedAt: true, createdAt: true },
      orderBy: { triggeredAt: "desc" },
      take: 10,
    }),
    prisma.shareSession.findMany({ where: activeShareWhere(user.id), select: { id: true } }),
  ]);
  const open = spans.find((i) => isOpen(i.status as IncidentStatus)) ?? null;
  const recentClosed = spans
    .filter((i) => !isOpen(i.status as IncidentStatus) && i.resolvedAt && i.resolvedAt.getTime() >= nowMs - RECENT_CLOSED_MS)
    .sort((a, b) => b.resolvedAt!.getTime() - a.resolvedAt!.getTime())[0];
  const current = open ?? recentClosed ?? null;

  const rows = stamped.map(({ p, recordedAt }) => ({
    id: p.id,
    incidentId: incidentForPoint(recordedAt, spans, now),
    lat: p.lat,
    lng: p.lng,
    accuracy: p.accuracy ?? null,
    battery: p.battery == null ? null : Math.round(p.battery),
    recordedAt,
  }));
  // Newest point of the batch moves the "last known position" (monotonic) and is broadcast.
  const newest = rows.reduce((a, b) => (b.recordedAt > a.recordedAt ? b : a));

  // Insert + "last position" in parallel; the insert returns what it wrote, so no re-select.
  const [inserted, moved] = await Promise.all([
    prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO "LocationPoint" ("id", "userId", "incidentId", "lat", "lng", "accuracy", "battery", "recordedAt")
      VALUES ${Prisma.join(
        rows.map(
          (r) =>
            Prisma.sql`(${r.id}::uuid, ${user.id}::uuid, ${r.incidentId}::uuid, ${r.lat}, ${r.lng}, ${r.accuracy}, ${r.battery}::int, ${r.recordedAt})`,
        ),
      )}
      ON CONFLICT ("id") DO NOTHING
      RETURNING "id"`,
    updateLastPosition(user.id, newest),
  ]);
  let accepted = inserted.map((r) => r.id);
  if (accepted.length < rows.length) {
    // Retries of points we already have are accepted too (idempotent outbox); another user's id is not.
    const insertedSet = new Set(accepted);
    const dupes = await prisma.locationPoint.findMany({
      where: { id: { in: rows.filter((r) => !insertedSet.has(r.id)).map((r) => r.id) }, userId: user.id },
      select: { id: true },
    });
    accepted = accepted.concat(dupes.map((d) => d.id));
  }

  if (moved) {
    const fix = {
      lat: newest.lat,
      lng: newest.lng,
      accuracy: newest.accuracy,
      battery: newest.battery,
      recordedAt: newest.recordedAt.toISOString(),
    };
    // Guardian pages (share rooms) get the fix without the internal user id.
    emitTo(
      shares.map((s) => `share:${s.id}`),
      "location",
      fix,
    );
    // Responders never see an incident during its grace window (PENDING), so no points either.
    if (open && isLive(open.status as IncidentStatus)) emitTo([`incident:${open.id}`, "responders"], "location", { userId: user.id, ...fix });
  }

  const mode: TrackingMode = open ? "SOS" : shares.length > 0 ? "SHARING" : "OFF";
  res.json({ accepted, mode, incidentStatus: current?.status ?? null });
});

// ───────────────────────────── /api/shares ─────────────────────────────
export const sharesRouter = Router();
sharesRouter.use(requireAuth, requireRole("USER"));

sharesRouter.post("/", sharesLimiter, async (req, res) => {
  const user = currentUser(req);
  const { minutes } = parse(ShareBody, req.body ?? {});
  // Only one personal (non-incident) share at a time.
  const previous = await prisma.shareSession.findMany({ where: { ...activeShareWhere(user.id), incidentId: null }, select: { id: true } });
  if (previous.length) {
    await prisma.shareSession.updateMany({ where: { id: { in: previous.map((p) => p.id) } }, data: { endedAt: new Date() } });
    previous.forEach((p) => emitShareEnded(p.id));
  }
  const token = randomToken();
  const share = await prisma.shareSession.create({
    data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + minutes * 60_000) },
  });
  res.status(201).json({ id: share.id, url: shareUrlFor(token), expiresAt: share.expiresAt.toISOString() });
});

sharesRouter.get("/current", async (req, res) => {
  const share = await prisma.shareSession.findFirst({
    where: { ...activeShareWhere(currentUser(req).id), incidentId: null },
    orderBy: { createdAt: "desc" },
  });
  res.json(share ? { id: share.id, expiresAt: share.expiresAt.toISOString() } : null);
});

sharesRouter.delete("/:id", shareEndLimiter, async (req, res) => {
  const { id } = params(req, IdParam);
  const share = await prisma.shareSession.findFirst({ where: { id, userId: currentUser(req).id } });
  if (!share) throw notFound("Share not found");
  if (!share.endedAt) {
    await prisma.shareSession.update({ where: { id }, data: { endedAt: new Date() } });
    emitShareEnded(id);
  }
  res.status(204).end(); // idempotent: ending an ended share is fine (outbox retries)
});

// ───────────────────────────── /api/public ─────────────────────────────
export const publicRouter = Router();
const TRAIL_WINDOW_MS = 30 * 60_000;
const TRAIL_MAX = 2000;
/** An incident's start fix may predate its share (created at activation) by this much and still be shown. */
const INCIDENT_FIX_SLACK_MS = 2 * 60_000;
const SinceQuery = z.object({ since: z.iso.datetime({ offset: true }).optional() });
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/**
 *. 200 = live; 410 = the link existed but ended ({ended, reason, outcome?, endedAt}); 404 = unknown token.
 * Public events are allowlisted with actor names and notes stripped; `contact` only on incident shares.
 */
publicRouter.get("/track/:token", publicTrackLimiter, async (req, res) => {
  const { token } = params(req, TokenParam);
  const { since: sinceParam } = query(req, SinceQuery);
  const share = await prisma.shareSession.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  if (!share) throw notFound("This live location link is not valid", "SHARE_NOT_FOUND");

  const now = new Date();
  const own = share.incidentId ? await prisma.incident.findUnique({ where: { id: share.incidentId } }) : null;

  // An ended link reads as "ended" (resolved safe / cancelled / expired), even after a reload.
  if (share.endedAt || share.expiresAt <= now) {
    const ended: PublicTrackEndedDTO =
      own && own.status === "RESOLVED"
        ? { ended: true, reason: "RESOLVED", outcome: own.outcome, endedAt: (own.resolvedAt ?? share.endedAt ?? share.expiresAt).toISOString() }
        : own && own.status === "CANCELLED"
          ? { ended: true, reason: "CANCELLED", endedAt: (own.resolvedAt ?? share.endedAt ?? share.expiresAt).toISOString() }
          : { ended: true, reason: "EXPIRED", endedAt: (share.endedAt && share.endedAt < share.expiresAt ? share.endedAt : share.expiresAt).toISOString() };
    res.status(410).json({ ...ended, firstName: firstName(share.user.name) });
    return;
  }

  // The incident this link was made for, or (for a personal share) the user's live SOS.
  const incident =
    own ??
    (await prisma.incident.findFirst({
      where: { userId: share.userId, status: { in: [...LIVE_STATUSES] } },
      orderBy: { createdAt: "desc" },
    }));
  // The trail never reaches back before this link existed. Personal share: the last 30 min,
  // but never before share.createdAt (even when a live SOS is shown on it). Incident share: from the incident's
  // server-bounded start (incidentSpanStart), so a backdated triggeredAt can't pull in older history.
  const incidentStart = incident ? incidentSpanStart(incident) : null;
  const base = own
    ? incidentStart!
    : new Date(Math.max(incidentStart?.getTime() ?? now.getTime() - TRAIL_WINDOW_MS, share.createdAt.getTime()));
  const since = sinceParam && new Date(sinceParam) > base ? new Date(sinceParam) : null;
  const trail = await prisma.locationPoint.findMany({
    where: { userId: share.userId, recordedAt: since ? { gt: since } : { gte: base } },
    orderBy: { recordedAt: "desc" },
    take: TRAIL_MAX,
    select: { lat: true, lng: true, recordedAt: true },
  });
  const events = incident
    ? await prisma.incidentEvent.findMany({
        where: { incidentId: incident.id, type: { in: [...PUBLIC_EVENT_TYPES] } },
        orderBy: [{ at: "asc" }, { id: "asc" }],
      })
    : [];

  // Never show a fix older than the share (e.g. "home" from hours ago). For an incident share
  // (created at activation) the SOS fix taken just before the trigger still counts.
  const u = share.user;
  const notBefore = own
    ? new Date(Math.min(share.createdAt.getTime(), incidentSpanStart(own).getTime() - INCIDENT_FIX_SLACK_MS))
    : share.createdAt;
  const position: PublicTrackDTO["position"] =
    u.lastLat != null && u.lastLng != null && u.lastAt && u.lastAt >= notBefore
      ? { lat: u.lastLat, lng: u.lastLng, accuracy: u.lastAccuracy, battery: u.lastBattery, recordedAt: u.lastAt.toISOString() }
      : null;

  const body: PublicTrackDTO = {
    user: { firstName: firstName(u.name) },
    ...(own ? { contact: { firstName: firstName(u.name), phone: u.phone } } : {}),
    position,
    trail: trail.reverse().map((p) => ({ lat: p.lat, lng: p.lng, recordedAt: p.recordedAt.toISOString() })),
    share: { expiresAt: share.expiresAt.toISOString(), endedAt: null },
    incident: incident
      ? {
          id: incident.id,
          status: incident.status,
          triggeredAt: incident.triggeredAt.toISOString(),
          events: events.map((e) => publicEvent(toEventDTO(e))).filter((e) => e !== null),
        }
      : null,
  };
  res.json(body);
});
