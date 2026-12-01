import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { getResponderSocket } from "../lib/socket";
import { useAuth } from "../lib/auth";
import { alarm } from "../lib/alarm";
import { useAlarmState } from "./ResponderShell";
import { Wordmark } from "./ui/Wordmark";
import { buttonClass } from "./ui/Button";
import { LogOutIcon, VolumeOffIcon, VolumeOnIcon } from "./ui/Icons";

/**
 * One compact responder header (56 px): wordmark, an optional centre slot (live counters on
 * the dashboard), connection state, sound, who's signed in, sign out. Nothing wraps at 390 px.
 */
export function ResponderHeader({ children }: { children?: ReactNode }) {
  const { user, logout } = useAuth();
  const connected = useSocketConnected();
  const { muted, unlocked } = useAlarmState();
  const audible = unlocked && !muted;

  const toggleMute = () => {
    alarm.unlock();
    // Locked audio counts as "off": the first click turns sound on rather than muting.
    alarm.setMuted(audible);
  };

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-bg px-4 md:gap-6 md:px-6">
      <Link to="/dashboard" className="shrink-0 rounded-sm" aria-label="SafeTrack responder dashboard">
        <Wordmark suffix="Responder" />
      </Link>

      <div className="flex min-w-0 flex-1 items-center">{children}</div>

      <div className="flex shrink-0 items-center gap-1.5 md:gap-2">
        <span
          className="flex h-9 items-center gap-2 rounded-pill px-2 text-footnote text-fg-muted md:px-3"
          role="status"
          aria-label={connected ? "Connected, alerts arrive live" : "Reconnecting"}
        >
          <span aria-hidden className={`h-2 w-2 rounded-full ${connected ? "bg-success" : "bg-warning"}`} />
          <span className="max-md:sr-only">{connected ? "Live" : "Reconnecting…"}</span>
        </span>
        <button
          type="button"
          onClick={toggleMute}
          aria-pressed={audible}
          aria-label={audible ? "Alarm sound is on. Mute" : "Alarm sound is off. Turn on"}
          className={buttonClass({
            variant: "tonal",
            size: "sm",
            className: `max-sm:h-11 max-sm:w-11 max-sm:px-0 ${audible ? "" : "text-warning"}`,
          })}
        >
          {audible ? <VolumeOnIcon size={18} /> : <VolumeOffIcon size={18} />}
          <span className="max-lg:hidden">{audible ? "Sound on" : "Sound off"}</span>
        </button>
        {user?.name && (
          <span className="ml-1 hidden items-center gap-2 lg:flex" title={user.name}>
            <span
              aria-hidden
              className="grid h-8 w-8 place-items-center rounded-full bg-accent-soft text-micro text-accent"
            >
              {initials(user.name)}
            </span>
            <span className="max-w-[12ch] truncate text-subhead text-fg-muted">{user.name}</span>
          </span>
        )}
        <button
          type="button"
          onClick={logout}
          aria-label="Sign out"
          title="Sign out"
          className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true, className: "text-fg-muted max-sm:h-11 max-sm:w-11" })}
        >
          <LogOutIcon size={18} />
        </button>
      </div>
    </header>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts.at(-1)![0] : "")).toUpperCase();
}

/** Live connection state of the shared responder socket (reuses the one socket). */
function useSocketConnected(): boolean {
  const [connected, setConnected] = useState(() => getResponderSocket().connected);
  useEffect(() => {
    const socket = getResponderSocket();
    const on = () => setConnected(true);
    const off = () => setConnected(false);
    socket.on("connect", on);
    socket.on("disconnect", off);
    setConnected(socket.connected);
    return () => {
      socket.off("connect", on);
      socket.off("disconnect", off);
    };
  }, []);
  return connected;
}
