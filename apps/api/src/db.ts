import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaClient } from "./generated/prisma/client.js";
import { env, isProd } from "./env.js";
import { dbTls } from "./lib/dbTls.js";
import { logger } from "./lib/logger.js";

const tls = dbTls(env.DATABASE_URL, env.DATABASE_CA_CERT);
if (tls.mode === "unverified" && isProd) {
  logger.warn("database TLS is not verified: set DATABASE_CA_CERT to your provider's CA certificate (docs/deployment.md)");
}

const pool = new pg.Pool({ connectionString: tls.connectionString, ssl: tls.ssl });

export const prisma = new PrismaClient({
  adapter: new PrismaPg(pool),
});

export * from "./generated/prisma/client.js";
