// Guardians view state.
// Persisted to kv "guardians.cache" so guardian phone numbers are available offline for SOS SMS.
import { create } from "zustand";
import type { GuardianDTO } from "../api/types";
import { kv } from "../db/kv";

export interface GuardiansState {
  guardians: GuardianDTO[];
  loading: boolean;
  loadedAt: number | null;
  error: string | null;

  setGuardians: (guardians: GuardianDTO[]) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  upsertGuardian: (guardian: GuardianDTO) => void;
  removeGuardian: (id: string) => void;
  hydrateFromCache: () => Promise<void>;
}

export const useGuardians = create<GuardiansState>()((set) => ({
  guardians: [],
  loading: false,
  loadedAt: null,
  error: null,

  setGuardians: (guardians) => {
    set({ guardians, loadedAt: Date.now(), error: null });
    void kv.set("guardians.cache", guardians);
  },

  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),

  upsertGuardian: (guardian) =>
    set((state) => {
      const idx = state.guardians.findIndex((g) => g.id === guardian.id);
      const next = idx >= 0
        ? state.guardians.map((g, i) => (i === idx ? guardian : g))
        : [...state.guardians, guardian];
      void kv.set("guardians.cache", next);
      return { guardians: next };
    }),

  removeGuardian: (id) =>
    set((state) => {
      const next = state.guardians.filter((g) => g.id !== id);
      void kv.set("guardians.cache", next);
      return { guardians: next };
    }),

  hydrateFromCache: async () => {
    try {
      const cached = await kv.get<GuardianDTO[]>("guardians.cache");
      if (cached && Array.isArray(cached)) {
        set({ guardians: cached });
      }
    } catch {
      /* ignore cache hydration errors */
    }
  },
}));
