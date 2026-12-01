import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../db.js";
import { conflict, notFound } from "../../lib/errors.js";
import { currentUser, requireAuth, requireRole } from "../../middleware/auth.js";
import { resendLimiter, responderWriteLimiter } from "../../middleware/rateLimit.js";
import { body, IdParam, params, parse, query } from "../../middleware/validate.js";
import { addNote, changeStatus } from "../incidents/service.js";
import { isLive, type IncidentStatus } from "../incidents/stateMachine.js";
import { resendNotification } from "../notify/dispatcher.js";
import { incidentDetail, listIncidents } from "./service.js";

/**
 * Emergency response management (problem statement #3), used by the web dashboard.
 * Every action goes through changeStatus → state machine + IncidentEvent + incident:update.
 */
const ScopeQuery = z.object({ scope: z.enum(["open", "closed"]).default("open") });
const ResolveBody = z.object({
  outcome: z.enum(["SAFE", "ASSISTED", "FALSE_ALARM", "ESCALATED_112"]),
  note: z.string().trim().max(500).optional(),
});
const NoteBody = z.object({ text: z.string().trim().min(1).max(500) });
const ResendParams = z.object({ id: z.uuid(), nid: z.uuid() });

export const responderRouter = Router();
responderRouter.use(requireAuth, requireRole("RESPONDER"));

const responderOf = (req: Parameters<typeof currentUser>[0]) => {
  const u = currentUser(req);
  const name = u.name.trim() || "Responder";
  return { actor: `RESPONDER:${name}`, responder: { id: u.id, name } };
};

async function detailOr404(id: string) {
  const detail = await incidentDetail(id);
  if (!detail) throw notFound("Incident not found");
  return detail;
}

/** Responders can't act on what they can't see: a PENDING incident is a 404 (checked inside changeStatus). */
const responderAction = (req: Parameters<typeof currentUser>[0]) => ({ ...responderOf(req), responderVisible: true });

responderRouter.get("/incidents", async (req, res) => {
  const { scope } = query(req, ScopeQuery);
  res.json(await listIncidents(scope));
});

responderRouter.get("/incidents/:id", async (req, res) => {
  const { id } = params(req, IdParam);
  res.json(await detailOr404(id));
});

responderRouter.post("/incidents/:id/ack", responderWriteLimiter, async (req, res) => {
  const { id } = params(req, IdParam);
  await changeStatus(id, "ack", responderAction(req));
  res.json(await detailOr404(id));
});

responderRouter.post("/incidents/:id/enroute", responderWriteLimiter, async (req, res) => {
  const { id } = params(req, IdParam);
  await changeStatus(id, "enroute", responderAction(req));
  res.json(await detailOr404(id));
});

responderRouter.post("/incidents/:id/resolve", responderWriteLimiter, async (req, res) => {
  const { id } = params(req, IdParam);
  const { outcome, note } = body(req, ResolveBody);
  await changeStatus(id, "resolve", { ...responderAction(req), outcome, note: note ? `${outcome} — ${note}` : outcome });
  res.json(await detailOr404(id));
});

responderRouter.post("/incidents/:id/note", responderWriteLimiter, async (req, res) => {
  const { id } = params(req, IdParam);
  const { text } = body(req, NoteBody);
  await addNote(id, text, responderOf(req).actor);
  res.json(await detailOr404(id));
});

responderRouter.post("/incidents/:id/notifications/:nid/resend", resendLimiter, async (req, res) => {
  const { id, nid } = parse(ResendParams, req.params);
  const n = await prisma.notification.findUnique({
    where: { id: nid },
    select: { incidentId: true, incident: { select: { status: true } }, guardian: { select: { telegramChatId: true } } },
  });
  if (!n || n.incidentId !== id) throw notFound("Notification not found");
  // Re-sending the SOS alert after the incident closed would alarm guardians for nothing.
  if (!isLive(n.incident.status as IncidentStatus)) throw conflict("This SOS is closed, alerts can't be re-sent", "INCIDENT_CLOSED");
  if (!n.guardian?.telegramChatId) throw conflict("This guardian is no longer linked to Telegram", "NOT_LINKED");
  const dto = await resendNotification(nid);
  if (!dto) throw notFound("Notification not found");
  res.json(dto);
});
