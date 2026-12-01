// /incidents. create/cancel are outbox-driven: 5 s timeout, no auto-retry (SOS schedule lives in the outbox).
import { TIMEOUT } from "../config";
import { request } from "./client";
import type { CancelIncidentResult, IncidentDetailDTO, IncidentDTO, IncidentIn } from "./types";

/** 201 new / 200 existing open incident. Idempotent by `body.id`. */
export function createIncident(body: IncidentIn): Promise<IncidentDTO> {
  return request<IncidentDTO>("POST", "/incidents", { body, timeoutMs: TIMEOUT.sos, retry: false });
}

/** 409 INVALID_TRANSITION (already terminal) surfaces as ApiError{status:409, code:"INVALID_TRANSITION"}: treat as done. */
export function cancelIncident(id: string): Promise<CancelIncidentResult> {
  return request<CancelIncidentResult>("POST", `/incidents/${encodeURIComponent(id)}/cancel`, {
    body: {},
    timeoutMs: TIMEOUT.sos,
    retry: false,
  });
}

/** Open incident, or the most recent one closed in the last 10 min, else null. */
export async function getCurrentIncident(): Promise<IncidentDetailDTO | null> {
  return (await request<IncidentDetailDTO | null>("GET", "/incidents/current")) ?? null;
}
