// Guardians service orchestration.
import { addGuardian, listGuardians, removeGuardian, testGuardian } from "../api/guardians";
import type { AddGuardianBody, GuardianDTO, TestGuardianResult } from "../api/types";
import { request } from "../api/client";
import { normalizeError } from "../api/errors";
import { IS_TESTING_BUILD } from "../config";
import { log } from "../lib/log";
import { useGuardians } from "../store/guardians";
import { standaloneAdapter } from "../testing/standaloneAdapter";

export async function fetchGuardians(opts: { silent?: boolean } = {}): Promise<GuardianDTO[]> {
  const store = useGuardians.getState();
  if (IS_TESTING_BUILD) {
    return store.guardians;
  }
  if (!opts.silent) {
    store.setLoading(true);
  }
  try {
    const list = await listGuardians();
    store.setGuardians(list);
    return list;
  } catch (err) {
    const norm = normalizeError(err);
    store.setError(norm.message);
    log.warn("guardians: fetch failed", norm.kind);
    return store.guardians; // return cached list if available
  } finally {
    if (!opts.silent) {
      store.setLoading(false);
    }
  }
}

export async function createGuardian(body: AddGuardianBody): Promise<GuardianDTO> {
  if (IS_TESTING_BUILD) {
    return standaloneAdapter.createGuardian(body);
  }
  const store = useGuardians.getState();
  try {
    const created = await addGuardian({
      name: body.name.trim(),
      phone: body.phone?.trim() ? body.phone.trim() : undefined,
    });
    store.upsertGuardian(created);
    return created;
  } catch (err) {
    throw normalizeError(err);
  }
}

export async function deleteGuardian(id: string): Promise<void> {
  if (IS_TESTING_BUILD) {
    standaloneAdapter.deleteGuardian(id);
    return;
  }
  const store = useGuardians.getState();
  try {
    await removeGuardian(id);
    store.removeGuardian(id);
  } catch (err) {
    throw normalizeError(err);
  }
}

export async function sendTestAlert(id: string): Promise<TestGuardianResult> {
  if (IS_TESTING_BUILD) {
    return standaloneAdapter.sendTestAlert();
  }
  try {
    return await testGuardian(id);
  } catch (err) {
    throw normalizeError(err);
  }
}

/** `POST /api/guardians/:id/link` issues a fresh single-use 24 h Telegram link (the old one stops working). */
export async function reissueLink(id: string): Promise<GuardianDTO> {
  if (IS_TESTING_BUILD) {
    return standaloneAdapter.reissueLink(id);
  }
  try {
    const updated = await request<GuardianDTO>("POST", `/guardians/${encodeURIComponent(id)}/link`);
    useGuardians.getState().upsertGuardian(updated);
    return updated;
  } catch (err) {
    throw normalizeError(err);
  }
}
