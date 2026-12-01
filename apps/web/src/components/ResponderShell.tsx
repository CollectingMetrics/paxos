import { useEffect, useSyncExternalStore } from "react";
import { Outlet, useLocation } from "react-router";
import { alarm } from "../lib/alarm";
import { startResponderAlerts, useAlerts } from "../lib/alerts";
import { ErrorBoundary } from "./ErrorBoundary";
import { VolumeOffIcon } from "./ui/Icons";
import { ToastProvider } from "./ui/Toast";

/**
 * Wraps every responder route: keeps the alert listener and alarm alive across
 * route changes, shows the blocking "Sound is off" strip, and isolates page crashes per route.
 * Layout: a full-height column; the strip sits in the flow above the page so it never covers the header.
 */
export function ResponderShell() {
  const location = useLocation();
  useEffect(() => startResponderAlerts(), []);

  return (
    // Toasts are a responder-only surface, so the provider lives here, off the /login chunk.
    <ToastProvider>
      <div className="flex h-dvh flex-col overflow-hidden bg-bg text-fg">
        <SoundOffStrip />
        <div className="min-h-0 flex-1">
          <ErrorBoundary
            resetKey={location.pathname}
            body="New alerts still ring and stay in the list. Try again, or reload to see this screen."
          >
            <Outlet />
          </ErrorBoundary>
        </div>
      </div>
    </ToastProvider>
  );
}

export function useAlarmState() {
  return useSyncExternalStore(alarm.subscribe, alarm.getState, alarm.getState);
}

/**
 * Browsers block audio until the page gets a click or key press, and they do it silently. Until then
 * (or while the alarm is muted with an SOS waiting) this strip sits on top of everything.
 */
function SoundOffStrip() {
  const { unlocked, muted } = useAlarmState();
  const { active } = useAlerts();
  const waiting = active.size;

  const locked = !unlocked;
  const mutedWithSos = unlocked && muted && waiting > 0;
  if (!locked && !mutedWithSos) return null;

  const text = locked
    ? `Sound is off. Click anywhere to hear new alerts.${waiting > 0 ? ` ${waiting} SOS waiting.` : ""}`
    : `Alarm is muted with ${waiting} unacknowledged SOS. Click to turn sound on.`;

  // The live region wraps a normal button (role="alert" on a <button> hid that it can be pressed).
  return (
    <div aria-live="assertive" className="shrink-0 bg-warning text-fg-inverse">
      <button
        type="button"
        onClick={() => {
          alarm.unlock();
          if (alarm.isMuted()) alarm.setMuted(false);
        }}
        className="flex min-h-11 w-full items-center justify-center gap-2.5 px-4 py-2 text-center text-subhead font-semibold hover:opacity-95 focus-visible:outline-fg-inverse focus-visible:-outline-offset-4"
      >
        <VolumeOffIcon size={18} />
        <span>{text}</span>
        <span className="ml-1 hidden rounded-sm bg-fg-inverse/15 px-2.5 py-0.5 sm:inline">Turn on sound</span>
      </button>
    </div>
  );
}
