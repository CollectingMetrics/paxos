import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { prisma } from "../src/db.js";
import { env } from "../src/env.js";
import { signJwt } from "../src/lib/tokens.js";

/** Tests run against the separate test database (vitest.config.ts). cleanup still removes what a file made. */
const created = new Set<string>();

export const randomPhone = () => `+9197${Math.floor(10000000 + Math.random() * 90000000)}`;

export async function makeUser(opts: { role?: "USER" | "RESPONDER"; name?: string } = {}) {
  const user = await prisma.user.create({
    data: { name: opts.name ?? "Test Person", phone: randomPhone(), passwordHash: "x", role: opts.role ?? "USER" },
  });
  created.add(user.id);
  return { user, token: await signJwt(user) };
}

export async function makeGuardian(userId: string, opts: { linked?: boolean; name?: string } = {}) {
  return prisma.guardian.create({
    data: {
      userId,
      name: opts.name ?? "Guardian One",
      linkToken: randomUUID().replace(/-/g, ""),
      linkExpiresAt: opts.linked ? null : new Date(Date.now() + 3600_000),
      telegramChatId: opts.linked ? `${Math.floor(Math.random() * 1e9)}` : null,
      linkedAt: opts.linked ? new Date() : null,
    },
  });
}

/** A live incident as the grace job would leave it (ACTIVE + ACTIVATED event), not yet dispatched. */
export async function makeActiveIncident(userId: string, opts: { triggeredAt?: Date } = {}) {
  const at = opts.triggeredAt ?? new Date(Date.now() - 6000);
  const incident = await prisma.incident.create({
    data: {
      id: randomUUID(),
      userId,
      status: "ACTIVE",
      triggeredAt: at,
      createdAt: at,
      graceUntil: new Date(at.getTime() + 5000),
      activatedAt: new Date(at.getTime() + 5000),
    },
  });
  await prisma.incidentEvent.create({ data: { incidentId: incident.id, type: "ACTIVATED", actor: "SYSTEM" } });
  return incident;
}

export async function expiredToken(user: { id: string; role: "USER" | "RESPONDER"; name: string }) {
  const past = Math.floor(Date.now() / 1000) - 3600;
  return new SignJWT({ role: user.role, name: user.name, tv: 0 })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt(past - 60)
    .setExpirationTime(past)
    .sign(new TextEncoder().encode(env.JWT_SECRET));
}

export async function cleanup() {
  const ids = [...created];
  created.clear();
  if (!ids.length) return;
  await prisma.incident.deleteMany({ where: { userId: { in: ids } } }); // events/notifications cascade
  await prisma.user.deleteMany({ where: { id: { in: ids } } }); // guardians/shares/points cascade
}
