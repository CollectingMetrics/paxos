// /shares. createShare is not idempotent → no auto-retry. endShare is outbox-driven → no auto-retry.
import { request } from "./client";
import type { CreateShareResult, CurrentShareDTO } from "./types";

/** `minutes`: 15–1440 (server default 120). */
export function createShare(minutes: number): Promise<CreateShareResult> {
  return request<CreateShareResult>("POST", "/shares", { body: { minutes } });
}

export async function endShare(id: string): Promise<void> {
  await request<void>("DELETE", `/shares/${encodeURIComponent(id)}`, { retry: false });
}

export async function getCurrentShare(): Promise<CurrentShareDTO | null> {
  return (await request<CurrentShareDTO | null>("GET", "/shares/current")) ?? null;
}
