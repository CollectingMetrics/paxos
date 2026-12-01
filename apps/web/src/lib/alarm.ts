const MUTE_KEY = "safetrack.alarm_muted";
/** Chime length is ~0.7 s; repeat it every 2.5 s while an SOS is unacknowledged. */
const REPEAT_MS = 2500;

export interface AlarmState {
  /** The browser lets us play sound (a click/keypress has unlocked the AudioContext). */
  unlocked: boolean;
  muted: boolean;
  /** The repeating loop is on (some ACTIVE incident is unacknowledged). */
  ringing: boolean;
}

class AlarmManager {
  private muted: boolean;
  private audioCtx: AudioContext | null = null;
  private loop: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();
  private snapshot: AlarmState;

  constructor() {
    let stored = false;
    try {
      stored = localStorage.getItem(MUTE_KEY) === "true";
    } catch {
      /* ignore */
    }
    this.muted = stored;
    this.snapshot = { unlocked: false, muted: this.muted, ringing: false };
    // Browsers only allow audio after a user gesture. Create/resume the context on every gesture until it
    // runs, so an SOS arriving later can actually be heard instead of hitting a suspended context.
    const unlock = () => {
      const ctx = this.ensureContext();
      if (!ctx) return;
      if (ctx.state === "running") {
        cleanup();
      } else {
        void ctx.resume().then(() => {
          if (ctx.state === "running") cleanup();
        });
      }
    };
    const cleanup = () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
  }

  // ── observable state (useSyncExternalStore) ──
  public subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  public getState = (): AlarmState => this.snapshot;
  private emit() {
    const next: AlarmState = { unlocked: this.isUnlocked(), muted: this.muted, ringing: this.loop !== null };
    const s = this.snapshot;
    if (s.unlocked === next.unlocked && s.muted === next.muted && s.ringing === next.ringing) return;
    this.snapshot = next;
    this.listeners.forEach((fn) => fn());
  }

  /** True once the browser lets us play sound (after the first click/keypress on the page). */
  public isUnlocked(): boolean {
    return this.audioCtx?.state === "running";
  }

  /** Call from a click handler (e.g. the "Sound is off" strip). */
  public unlock() {
    this.ensureContext();
    this.emit();
  }

  /**
 * Repeat the chime until `setRinging(false)`. Idempotent. Plays once immediately when it starts.
 * Hidden tabs throttle timers, but pages that are playing audio are exempt from intensive throttling.
 */
  public setRinging(on: boolean) {
    if (on && !this.loop) {
      this.playEmergencyChime();
      this.loop = setInterval(() => this.playEmergencyChime(), REPEAT_MS);
    } else if (!on && this.loop) {
      clearInterval(this.loop);
      this.loop = null;
    }
    this.emit();
  }

  private ensureContext(): AudioContext | null {
    const AudioContextClass =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!this.audioCtx || this.audioCtx.state === "closed") {
      this.audioCtx = new AudioContextClass();
      this.audioCtx.onstatechange = () => this.emit();
    }
    if (this.audioCtx.state === "suspended") {
      void this.audioCtx.resume().then(
        () => this.emit(),
        () => this.emit(),
      );
    }
    return this.audioCtx;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    try {
      localStorage.setItem(MUTE_KEY, muted ? "true" : "false");
    } catch {
      /* ignore */
    }
    this.emit();
  }

  /** Probe once at startup: some browsers (site engagement) allow audio without a gesture. */
  public probe() {
    this.ensureContext();
    this.emit();
  }

  public playEmergencyChime() {
    if (this.muted) return;

    try {
      if (!this.ensureContext() || !this.audioCtx) return;
      if (this.audioCtx.state === "suspended") {
        void this.audioCtx.resume();
      }

      const now = this.audioCtx.currentTime;

      // First beep (880 Hz - A5)
      const osc1 = this.audioCtx.createOscillator();
      const gain1 = this.audioCtx.createGain();
      osc1.type = "sine";
      osc1.frequency.setValueAtTime(880, now);
      gain1.gain.setValueAtTime(0.3, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc1.connect(gain1);
      gain1.connect(this.audioCtx.destination);
      osc1.start(now);
      osc1.stop(now + 0.25);

      // Second beep (1320 Hz - E6)
      const osc2 = this.audioCtx.createOscillator();
      const gain2 = this.audioCtx.createGain();
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(1320, now + 0.15);
      gain2.gain.setValueAtTime(0.35, now + 0.15);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc2.connect(gain2);
      gain2.connect(this.audioCtx.destination);
      osc2.start(now + 0.15);
      osc2.stop(now + 0.45);

      // Third beep (1760 Hz - A6)
      const osc3 = this.audioCtx.createOscillator();
      const gain3 = this.audioCtx.createGain();
      osc3.type = "sine";
      osc3.frequency.setValueAtTime(1760, now + 0.3);
      gain3.gain.setValueAtTime(0.4, now + 0.3);
      gain3.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
      osc3.connect(gain3);
      gain3.connect(this.audioCtx.destination);
      osc3.start(now + 0.3);
      osc3.stop(now + 0.7);

      // Disconnect audio nodes on chime completion to avoid node accumulation in repeating loops
      osc3.onended = () => {
        try {
          osc1.disconnect();
          gain1.disconnect();
          osc2.disconnect();
          gain2.disconnect();
          osc3.disconnect();
          gain3.disconnect();
        } catch {
          /* ignore */
        }
      };
    } catch (e) {
      console.warn("Could not play alarm chime:", e);
    }
  }
}

export const alarm = new AlarmManager();
