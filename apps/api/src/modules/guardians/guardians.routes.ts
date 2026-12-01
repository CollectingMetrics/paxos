import { Router } from "express";
import { z } from "zod";
import type { GuardianDTO } from "../../contracts.js";
import { prisma } from "../../db.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { randomToken } from "../../lib/tokens.js";
import { currentUser, requireAuth, requireRole } from "../../middleware/auth.js";
import { guardianTestLimiter, guardianWriteLimiter } from "../../middleware/rateLimit.js";
import { body, IdParam, params } from "../../middleware/validate.js";
import { sendTelegram, telegramLink } from "../notify/telegram.js";

const CreateGuardianBody = z.object({
  name: z.string().trim().min(2).max(60),
  phone: z
    .string()
    .trim()
    .transform((s) => s.replace(/[\s-]/g, ""))
    .transform((s) => (s.startsWith("+") ? s : `+91${s.replace(/^0/, "")}`))
    .pipe(z.string().regex(/^\+\d{10,15}$/, "Enter a valid phone number"))
    .optional()
    .or(z.literal("").transform(() => undefined)),
});

/** A guardian link is single-use and valid for 24 h. */
export const LINK_TTL_MS = 24 * 60 * 60 * 1000;
const newLink = (now = Date.now()) => ({ linkToken: randomToken(16), linkExpiresAt: new Date(now + LINK_TTL_MS) });

type GuardianRow = {
  id: string;
  name: string;
  phone: string | null;
  linkToken: string;
  linkExpiresAt: Date | null;
  telegramChatId: string | null;
  telegramName: string | null;
  linkedAt: Date | null;
  createdAt: Date;
};
const toPublic = (g: GuardianRow, now = new Date()): GuardianDTO => {
  const pending = g.linkExpiresAt !== null && g.linkExpiresAt > now;
  return {
    id: g.id,
    name: g.name,
    phone: g.phone,
    linked: g.telegramChatId !== null,
    telegramLink: pending ? telegramLink(g.linkToken) : null,
    createdAt: g.createdAt.toISOString(),
    telegramName: g.telegramChatId !== null ? g.telegramName : null,
    linkedAt: g.telegramChatId !== null && g.linkedAt ? g.linkedAt.toISOString() : null,
    linkExpiresAt: pending ? g.linkExpiresAt!.toISOString() : null,
  };
};

async function ownGuardian(userId: string, id: string) {
  const guardian = await prisma.guardian.findFirst({ where: { id, userId } });
  if (!guardian) throw notFound("Guardian not found");
  return guardian;
}

export const guardiansRouter = Router();
guardiansRouter.use(requireAuth, requireRole("USER"));

guardiansRouter.get("/", async (req, res) => {
  const list = await prisma.guardian.findMany({ where: { userId: currentUser(req).id }, orderBy: { createdAt: "asc" } });
  res.json(list.map((g) => toPublic(g)));
});

guardiansRouter.post("/", guardianWriteLimiter, async (req, res) => {
  const user = currentUser(req);
  const input = body(req, CreateGuardianBody);
  const count = await prisma.guardian.count({ where: { userId: user.id } });
  if (count >= 10) throw badRequest("You can add up to 10 guardians");
  const guardian = await prisma.guardian.create({
    data: { userId: user.id, name: input.name, phone: input.phone ?? null, ...newLink() },
  });
  res.status(201).json(toPublic(guardian));
});

/** Issue a fresh single-use 24 h link (the old one stops working). An existing Telegram link stays
 * active until the new link is used; then the new chat replaces it and the old chat is told. */
guardiansRouter.post("/:id/link", guardianWriteLimiter, async (req, res) => {
  const { id } = params(req, IdParam);
  await ownGuardian(currentUser(req).id, id);
  const guardian = await prisma.guardian.update({ where: { id }, data: newLink() });
  res.json(toPublic(guardian));
});

guardiansRouter.delete("/:id", guardianWriteLimiter, async (req, res) => {
  const { id } = params(req, IdParam);
  await ownGuardian(currentUser(req).id, id);
  await prisma.guardian.delete({ where: { id } });
  res.status(204).end();
});

guardiansRouter.post("/:id/test", guardianTestLimiter, async (req, res) => {
  const user = currentUser(req);
  const { id } = params(req, IdParam);
  const guardian = await ownGuardian(user.id, id);
  if (!guardian.telegramChatId) throw badRequest("This guardian hasn't connected Telegram yet", "NOT_LINKED");
  const result = await sendTelegram(
    guardian.telegramChatId,
    `🔔 Test alert from SafeTrack\n\n${user.name} sent you a test. If this were an emergency you would see a live location link here.`,
    { guardianId: guardian.id },
  );
  res.json({ sent: result.ok, error: result.ok ? undefined : result.error });
});
