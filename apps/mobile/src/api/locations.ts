// POST /locations. Outbox-driven: 15 s, no auto-retry here (the outbox backs off).
import { TIMEOUT } from "../config";
import { request } from "./client";
import type { LocationPointIn, PostLocationsResult } from "./types";

export function postLocations(points: LocationPointIn[]): Promise<PostLocationsResult> {
  return request<PostLocationsResult>("POST", "/locations", { body: { points }, timeoutMs: TIMEOUT.locations, retry: false });
}
