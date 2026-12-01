// Permissions store. Written only by src/permissions/*; screens read it via the hook.
// Persisted source of truth: only `oemAck` (kv "perm.oemAck"); everything else is re-checked live by checkAll.
import { create } from "zustand";
import type { OemAck, PermissionsSnapshot, PermState } from "../permissions/types";

export interface PermissionsState {
  fgLocation: PermState;
  precise: boolean;
  bgLocation: PermState;
  notifications: PermState;
  locationServices: boolean;
  batteryUnrestricted: boolean | null;
  canAskAgain: { fgLocation: boolean; bgLocation: boolean; notifications: boolean };
  batteryAck: boolean;
  autostartAck: boolean;
  oemAck: OemAck;
  isXiaomi: boolean;
  /** null until the first checkAll finished. */
  checkedAt: number | null;

  setSnapshot: (s: PermissionsSnapshot) => void;
  setOemAck: (ack: OemAck) => void;
  reset: () => void;
}

const initial = {
  fgLocation: "undetermined" as PermState,
  precise: false,
  bgLocation: "undetermined" as PermState,
  notifications: "undetermined" as PermState,
  locationServices: true,
  batteryUnrestricted: null,
  canAskAgain: { fgLocation: true, bgLocation: true, notifications: true },
  batteryAck: false,
  autostartAck: false,
  oemAck: { batteryAt: null, autostartAt: null } as OemAck,
  isXiaomi: false,
  checkedAt: null,
};

export const usePermissions = create<PermissionsState>()((set) => ({
  ...initial,
  setSnapshot: (s) => set({ ...s }),
  setOemAck: (ack) => set({ oemAck: ack, batteryAck: ack.batteryAt != null, autostartAck: ack.autostartAt != null }),
  reset: () => set({ ...initial }),
}));
