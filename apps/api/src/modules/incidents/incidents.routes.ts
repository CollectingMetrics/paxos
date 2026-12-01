import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../db.js";
import { env } from "../../env.js";
import { conflict, notFound } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { currentUser, requireAuth, requireRole } from "../../middleware/auth.js";
import { sosCancelLimiter, sosLimiter } from "../../middleware/rateLimit.js";
import { body, IdParam, params } from "../../middleware/validate.js";
import { updateLastPosition } from "../tracking/service.js";
import { loadIncidentDetail, toEventDTO, toIncidentDTO } from "./dto.js";
import { scheduleActivation } from "./jobs.js";
import { emitIncidentUpdate } from "./realtime.js";
import { changeStatus, clampTriggeredAt, currentIncidentOf, openIncidentOf, retriggerIfStale } from "./service.js";
import { transition } from "./stateMachine.js";

const IncidentIn = z.object({
  id: z.uuid(),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  accuracy: z.number().min(0).max(100_000).nullable().optional(),
  battery: z.number().min(0).max(100).nullable().optional(),
  /** When the fix was taken. Becomes the point's recordedAt (never triggeredAt). */
  fixAt: z.iso.datetime({ offset: true }).nullable().optional(),
  triggeredAt: z.iso.datetime({ offset: true }),
  trigger: z.enum(["APP_BUTTON", "NOTIFICATION_ACTION"]).default("APP_BUTTON"),
});

const isUniqueViolation = (err: unknown) => {
  const e = err as { code?: string; message?: string } | null;
  return e?.code === "P2002" || /23505|unique constraint/i.test(e?.message ?? "");
};

export const incidentsRouter = Router();
incidentsRouter.use(requireAuth, requireRole("USER"));

incidentsRouter.post("/", sosLimiter, async (req, res) => {
  const user = currentUser(req);
  const input = body(req, IncidentIn);
  const now = new Date();
  const hasFix = input.lat !== null && input.lng !== null;
  // The fix's own time, clamped so a phone clock running ahead can't pin lastAt in the future.
  const fixAt = hasFix && input.fixAt ? new Date(Math.min(Date.parse(input.fixAt), now.getTime())) : null;
  const moveLastPosition = () =>
    hasFix && fixAt
      ? updateLastPosition(user.id, { lat: input.lat!, lng: input.lng!, accuracy: input.accuracy, battery: input.battery, recordedAt: fixAt })
      : Promise.resolve(false);

  // 1. Same id again (outbox retry) → the same incident.
  const same = await prisma.incident.findUnique({ where: { id: input.id } });
  if (same) {
    if (same.userId !== user.id) throw conflict("Incident id already in use", "ID_CONFLICT");
    res.status(200).json(toIncidentDTO(same));
    return;
  }
  // 2. Another open incident → fold into it. A press on an old live incident is a possible new emergency.
  const open = await openIncidentOf(user.id);
  if (open) {
    await moveLastPosition(); // monotonic: only if newer than what we have
    await retriggerIfStale(open);
    res.status(200).json(toIncidentDTO(open));
    return;
  }

  const triggeredAt = clampTriggeredAt(new Date(input.triggeredAt), now);
  transition(null, "create");

  try {
    const [incident, event] = await prisma.$transaction(async (tx) => {
      const created = await tx.incident.create({
        data: {
          id: input.id,
          userId: user.id,
          trigger: input.trigger,
          startLat: hasFix ? input.lat : null,
          startLng: hasFix ? input.lng : null,
          triggeredAt,
          graceUntil: new Date(now.getTime() + env.SOS_GRACE_SECONDS * 1000),
        },
      });
      const ev = await tx.incidentEvent.create({ data: { incidentId: created.id, type: "CREATED", actor: "USER", note: input.trigger } });
      return [created, ev] as const;
    });
    scheduleActivation(incident.id, incident.graceUntil); // Activate exactly at graceUntil
    await moveLastPosition();
    await emitIncidentUpdate(incident, toEventDTO(event), { responders: false });
    logger.info({ incidentId: incident.id }, "SOS created (pending grace)");
    res.status(201).json(toIncidentDTO(incident));
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // Race: a parallel request created this id, or another open incident, first.
    const winner = (await prisma.incident.findUnique({ where: { id: input.id } })) ?? (await openIncidentOf(user.id));
    if (!winner || winner.userId !== user.id) throw conflict("Incident id already in use", "ID_CONFLICT");
    res.status(200).json(toIncidentDTO(winner));
  }
});

incidentsRouter.get("/current", async (req, res) => {
  const incident = await currentIncidentOf(currentUser(req).id);
  res.json(incident ? await loadIncidentDetail(incident.id) : null);
});

incidentsRouter.post("/:id/cancel", sosCancelLimiter, async (req, res) => {
  const user = currentUser(req);
  const { id } = params(req, IdParam);
  const incident = await prisma.incident.findUnique({ where: { id }, select: { userId: true, status: true } });
  if (!incident || incident.userId !== user.id) throw notFound("Incident not found");
  // PENDING → cancel (CANCELLED); live → "I'm safe" (RESOLVED, SAFE). changeStatus re-checks under CAS.
  const action = incident.status === "PENDING" ? "cancel" : "userSafe";
  try {
    const updated = await changeStatus(id, action, { actor: "USER", ownerId: user.id });
    res.json({ status: updated.status });
  } catch (err) {
    // The grace job may have activated it between our read and the update: retry as "I'm safe".
    const now = await prisma.incident.findUnique({ where: { id }, select: { status: true } });
    if (action === "cancel" && now?.status === "ACTIVE") {
      const updated = await changeStatus(id, "userSafe", { actor: "USER", ownerId: user.id });
      res.json({ status: updated.status });
      return;
    }
    throw err;
  }
});
