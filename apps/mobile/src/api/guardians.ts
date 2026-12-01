// /guardians. Writes are user-visible / not idempotent → never auto-retried.
import { request } from "./client";
import type { AddGuardianBody, GuardianDTO, TestGuardianResult } from "./types";

export function listGuardians(): Promise<GuardianDTO[]> {
  return request<GuardianDTO[]>("GET", "/guardians");
}

export function addGuardian(b: AddGuardianBody): Promise<GuardianDTO> {
  return request<GuardianDTO>("POST", "/guardians", { body: b });
}

export async function removeGuardian(id: string): Promise<void> {
  await request<void>("DELETE", `/guardians/${encodeURIComponent(id)}`);
}

export function testGuardian(id: string): Promise<TestGuardianResult> {
  return request<TestGuardianResult>("POST", `/guardians/${encodeURIComponent(id)}/test`);
}
