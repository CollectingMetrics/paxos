// Idempotent and create-only. Compiled to dist/seed.js and run by the pre-deploy step / start script.
// Safe to run on every boot. Creates the responder account for the dashboard
// if it doesn't exist. It never overwrites an existing password (a rotated password must
// not be reverted to the env value on the next deploy).
import { prisma } from "./db.js";
import { env } from "./env.js";
import { hashPassword } from "./lib/passwords.js";

const existing = await prisma.user.findUnique({ where: { email: env.SEED_RESPONDER_EMAIL }, select: { id: true } });
if (existing) {
  console.log("✓ responder exists (password unchanged)");
} else {
  await prisma.user.create({
    data: {
      name: "Control Room",
      phone: "+910000000000",
      email: env.SEED_RESPONDER_EMAIL,
      passwordHash: await hashPassword(env.SEED_RESPONDER_PASSWORD),
      role: "RESPONDER",
    },
  });
  console.log("✓ responder created");
}
await prisma.$disconnect();
