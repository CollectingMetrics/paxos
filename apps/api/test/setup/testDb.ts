/** The test database URL. Never the dev database. */
export function testDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const dev = process.env.DATABASE_URL;
  if (!dev) throw new Error("DATABASE_URL (or TEST_DATABASE_URL) is required to derive the test database");
  const url = new URL(dev);
  const name = url.pathname.replace(/^\//, "") || "postgres";
  url.pathname = `/${name.endsWith("_test") ? name : `${name}_test`}`;
  return url.toString();
}
