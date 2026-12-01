import { vi } from "vitest";

export type Route = (url: URL, init: RequestInit) => Response | Promise<Response> | undefined;

export const json = (status: number, body: unknown) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** Installs a fetch mock; the first route returning a Response wins, otherwise 404. Returns the spy. */
export function mockFetch(route: Route) {
  const spy = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
    return (await route(url, init)) ?? json(404, { error: { code: "NOT_FOUND", message: "Not found" } });
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}
