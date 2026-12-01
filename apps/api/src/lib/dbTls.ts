import type { ConnectionOptions } from "node:tls";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "postgres", "db"]);

export type DbTls = {
  /** DATABASE_URL with `sslmode` removed (pg would otherwise apply its own, stricter-than-asked rules). */
  connectionString: string;
  ssl: ConnectionOptions | undefined;
  /** "verified" = certificate checked against DATABASE_CA_CERT; "unverified" = encrypted, but not authenticated. */
  mode: "off" | "verified" | "unverified";
};

/**
 * How the API connects to Postgres.
 * - Local database (Docker, CI): no TLS.
 * - Cloud database with DATABASE_CA_CERT set: TLS with full certificate verification. Recommended.
 * - Cloud database without it: TLS that encrypts but doesn't verify the server. Cloud poolers such as
 *   Supabase sign with their own CA, so strict checking against the system store would refuse to connect.
 *   This keeps existing deployments working; the server logs a warning at boot until a CA is configured.
 */
export function dbTls(databaseUrl: string, caCert?: string): DbTls {
  const url = new URL(databaseUrl);
  const sslmode = url.searchParams.get("sslmode");
  url.searchParams.delete("sslmode");
  const connectionString = url.toString();
  const local = LOCAL_HOSTS.has(url.hostname);
  if ((local && sslmode !== "require") || sslmode === "disable") return { connectionString, ssl: undefined, mode: "off" };
  const ca = caCert?.trim().replace(/\\n/g, "\n");
  if (ca) return { connectionString, ssl: { ca, rejectUnauthorized: true }, mode: "verified" };
  return { connectionString, ssl: { rejectUnauthorized: false }, mode: "unverified" };
}
