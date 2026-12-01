import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useParams } from "react-router";
import type { MapPoint, Marker } from "../components/LiveMap";
import { LazyLiveMap } from "../components/LazyLiveMap";
import { Ago } from "../components/Ago";
import { api, ApiError } from "../lib/api";
import { takeEarlyTrack } from "../lib/earlyTrack";
import { ButtonAnchor, Button } from "../components/ui/Button";
import { Sheet } from "../components/ui/Sheet";
import { Beacon } from "../components/ui/Beacon";
import { Wordmark } from "../components/ui/Wordmark";
import { useDocumentTheme } from "../components/ui/theme";
import { TONE_DOT, toneOf, type Tone } from "../components/ui/StatusLabel";
import { formatAgo, formatTime, mapsHref, secondsSince } from "../components/format";
import {
  AlertCircleIcon,
  BatteryLevelIcon,
  ChevronDownIcon,
  MapPinOffIcon,
  NavigationIcon,
  PhoneIcon,
  RetryIcon,
  ShieldCheckIcon,
} from "../components/ui/Icons";
import {
  type IncidentEventDTO,
  type IncidentUpdatePayload,
  type LocationPayload,
  type Outcome,
  type PublicTrack as PublicTrackData,
  type PublicTrackEnded,
  PUBLIC_EVENT_TYPES,
  TRAIL_MAX,
  isLive,
  mergeTrail,
  updateEvent,
  withEvent,
} from "../lib/types";

// The server already filters to this allowlist on REST; socket events aren't filtered, so do it here too.
const publicEvents = (events: IncidentEventDTO[]) => events.filter((e) => PUBLIC_EVENT_TYPES.has(e.type));

const STALE_AFTER_SECONDS = 60;
/** Poll only while the socket is down (the socket carries every update while connected). */
const POLL_WHILE_DISCONNECTED_MS = 15_000;
/**
 * While connected, a slow incremental catch-up: the server broadcasts only the newest point of each upload
 * batch, so points from an offline phone's flushed backlog reach the trail this way (tiny with `?since=`).
 */
const CATCH_UP_WHILE_CONNECTED_MS = 60_000;

type View = "loading" | "live" | "invalid" | "ended" | "resolved" | "error";
interface EndInfo {
  reason: PublicTrackEnded["reason"];
  outcome: Outcome | null;
  firstName: string | null;
}

/** 410 body: `{ended, reason, outcome?, endedAt}` at the top level, or nested under `error` / `error.details`. */
function parseEnded(body: unknown): Partial<PublicTrackEnded> | null {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return null;
  const err = b.error as Record<string, unknown> | undefined;
  const candidates = [b, err, err?.details as Record<string, unknown> | undefined];
  for (const c of candidates) {
    if (c && typeof c === "object" && ("ended" in c || "reason" in c)) return c as Partial<PublicTrackEnded>;
  }
  return null;
}

const REASONS = new Set(["RESOLVED", "CANCELLED", "EXPIRED"]);
const OUTCOMES = new Set(["SAFE", "ASSISTED", "FALSE_ALARM", "ESCALATED_112"]);

/** Digits and a leading + only, so a stored phone can't inject anything into the tel: URL. */
const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

export function GuardianLivePage() {
  const { token } = useParams<{ token: string }>();
  // Guardians read this outdoors; follow the phone's light/dark setting.
  const scheme = useDocumentTheme("system");
  const [expanded, setExpanded] = useState(false);
  const [data, setData] = useState<PublicTrackData | null>(null);
  const [view, setView] = useState<View>("loading");
  const [endInfo, setEndInfo] = useState<EndInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  const dataRef = useRef<PublicTrackData | null>(null);
  dataRef.current = data;
  const seqRef = useRef(0);

  const incidentClosedLocally = () => {
    const st = dataRef.current?.incident?.status;
    return st === "RESOLVED" || st === "CANCELLED";
  };

  /** `incremental`: ask only for trail points after the last one we have (`?since=`); merge either way. */
  const load = useCallback(
    async (incremental: boolean) => {
      if (!token) return;
      const mine = ++seqRef.current;
      const since = incremental ? dataRef.current?.trail.at(-1)?.recordedAt : undefined;
      try {
        const d = await ((!since && takeEarlyTrack<PublicTrackData>(token)) ||
          api<PublicTrackData>(`/public/track/${encodeURIComponent(token)}${since ? `?since=${encodeURIComponent(since)}` : ""}`));
        if (mine !== seqRef.current) return;
        setData((prev) => ({
          ...d,
          incident: d.incident && { ...d.incident, events: publicEvents(d.incident.events) },
          trail: prev && since ? mergeTrail(prev.trail, d.trail) : d.trail.slice(-TRAIL_MAX),
        }));
        const closed = d.incident?.status === "RESOLVED" || d.incident?.status === "CANCELLED";
        if (d.share.endedAt || new Date(d.share.expiresAt) < new Date()) setView(closed ? "resolved" : "ended");
        else setView("live");
      } catch (err) {
        if (mine !== seqRef.current) return;
        if (err instanceof ApiError && err.status === 410) {
          // An ended incident share says how it ended, also after a reload.
          const info = parseEnded(err.body);
          const reason =
            info?.reason && REASONS.has(info.reason) ? info.reason : incidentClosedLocally() ? "RESOLVED" : "EXPIRED";
          const outcome = info?.outcome && OUTCOMES.has(info.outcome) ? info.outcome : null;
          const endedName = typeof info?.firstName === "string" && info.firstName ? info.firstName : null;
          setEndInfo({ reason, outcome, firstName: endedName });
          setView(reason === "EXPIRED" ? "ended" : "resolved");
        } else if (err instanceof ApiError && err.status === 404) {
          // Unknown token. (Older servers also answer 404 for ended shares: if we were watching, it ended.)
          setView(dataRef.current ? (incidentClosedLocally() ? "resolved" : "ended") : "invalid");
        } else if (dataRef.current) {
          // Offline / server blip while watching: keep showing the last known position; the poll retries.
        } else {
          setError(err instanceof Error ? err.message : "Failed to load live tracking");
          setView("error");
        }
      }
    },
    [token],
  );

  useEffect(() => {
    setView("loading");
    setData(null);
    setEndInfo(null);
    void load(false);
  }, [load]);

  // Socket + polling run only while the link is known to be live (no handshake for dead/invalid links).
  const live = view === "live";

  // Poll every 15 s only while the socket is down; otherwise a 60 s incremental catch-up.
  useEffect(() => {
    if (!token || !live) return;
    const timer = setInterval(
      () => void load(true),
      connected ? CATCH_UP_WHILE_CONNECTED_MS : POLL_WHILE_DISCONNECTED_MS,
    );
    return () => clearInterval(timer);
  }, [token, live, connected, load]);

  useEffect(() => {
    if (!token || !live) return;
    // Socket.io loads only once the link is known to be live (dead/invalid links never fetch it).
    let disposed = false;
    let teardown: (() => void) | undefined;
    void import("../lib/socket").then(({ createShareSocket, onReconnect }) => {
      if (disposed) return;
      const socket = createShareSocket(token);
      let retry: ReturnType<typeof setTimeout> | undefined;
      const offReconnect = onReconnect(socket, () => {
        setConnected(true);
        void load(true);
      });

      socket.on("disconnect", () => setConnected(false));
      socket.on("connect_error", (err: Error) => {
        setConnected(false);
        // The share ended or was never valid: ask REST which end state to show (410 reason / 404).
        if (err.message === "SHARE_EXPIRED" || err.message === "UNAUTHORIZED") {
          void load(false);
          return;
        }
        if (!socket.active) retry = setTimeout(() => socket.connect(), 5000);
      });

      socket.on("location", (loc: LocationPayload) => {
        setData((prev) => {
          if (!prev) return prev;
          const newPoint = { lat: loc.lat, lng: loc.lng, recordedAt: loc.recordedAt };
          return {
            ...prev,
            position: {
              lat: loc.lat,
              lng: loc.lng,
              accuracy: loc.accuracy ?? prev.position?.accuracy ?? null,
              battery: loc.battery ?? prev.position?.battery ?? null,
              recordedAt: loc.recordedAt,
            },
            trail: mergeTrail(prev.trail, [newPoint]),
          };
        });
      });

      socket.on("incident:update", (update: IncidentUpdatePayload) => {
        const event = updateEvent(update);
        // B1: personal-share rooms now also get `incident:update` once an SOS passes its grace window. An id we
        // don't know yet (or no incident at all) means a new SOS: refetch so the guardian sees it live.
        if (dataRef.current && dataRef.current.incident?.id !== update.id) {
          void load(false);
          return;
        }
        setData((prev) => {
          if (!prev || !prev.incident || prev.incident.id !== update.id) return prev;
          return {
            ...prev,
            incident: {
              ...prev.incident,
              status: update.status,
              events:
                event && PUBLIC_EVENT_TYPES.has(event.type) ? withEvent(prev.incident.events, event) : prev.incident.events,
            },
          };
        });
      });

      // 410 tells us why it ended (resolved + outcome / cancelled / expired). The live RESOLVED event has
      // its note stripped for the public page, so REST is the only source of the outcome.
      socket.on("share:ended", () => void load(false));

      teardown = () => {
        if (retry) clearTimeout(retry);
        offReconnect();
        socket.disconnect();
      };
    });

    return () => {
      disposed = true;
      teardown?.();
      setConnected(false);
    };
  }, [token, live, load]);

  const isSosNow = !!data?.incident && isLive(data.incident.status);
  const mapData = useMemo(() => {
    if (!data?.position) return { markers: [] as Marker[], trail: [] as MapPoint[], center: undefined, follow: null };
    const trailPoints: MapPoint[] = data.trail.map((t) => ({ lat: t.lat, lng: t.lng }));
    const status = data.incident?.status;

    const markers: Marker[] = [
      {
        id: "guardian-victim-pos",
        lat: data.position.lat,
        lng: data.position.lng,
        // Beacon plain sharing is teal (sharing live); an SOS uses the shared status tone. Pulse only unacked.
        tone: isSosNow && status ? toneOf(status) : "success",
        halo: status === "ACTIVE",
        accuracy: data.position.accuracy,
        label: `${data.user.firstName}'s location`,
      },
    ];

    return {
      markers,
      trail: trailPoints,
      center: { lat: data.position.lat, lng: data.position.lng },
      follow: { lat: data.position.lat, lng: data.position.lng },
    };
  }, [data?.position, data?.trail, data?.incident?.status, data?.user.firstName, isSosNow]);

  const firstName = data?.user.firstName ?? data?.contact?.firstName ?? endInfo?.firstName ?? null;
  const resolvedEvent = data?.incident?.events.filter((e) => e.type === "RESOLVED").at(-1);
  const outcome = endInfo?.outcome ?? resolvedEvent?.note?.split(" — ")[0] ?? "";
  const cancelled = endInfo?.reason === "CANCELLED" || data?.incident?.status === "CANCELLED";
  const contact = data?.contact?.phone ? data.contact : null;
  const contactName = contact?.firstName || firstName || "her";
  const callHer = contact && (
    <ButtonAnchor href={telHref(contact.phone)} variant="outline" size="lg" block>
      <PhoneIcon />
      Call {contactName}
    </ButtonAnchor>
  );

  if (view === "resolved") {
    const end = endCopy(cancelled, outcome, firstName);
    return <EndScreen tone={end.tone} icon={<ShieldCheckIcon size={22} />} title={end.title} body={end.body} action={callHer} />;
  }

  if (view === "ended") {
    return (
      <EndScreen
        tone="neutral"
        icon={<MapPinOffIcon size={22} />}
        title="Sharing has ended"
        body={
          firstName
            ? `${firstName} stopped sharing her location, or this link expired. You'll get a new link if she shares again.`
            : "Live location sharing for this link has ended or expired."
        }
        action={callHer}
      />
    );
  }

  if (view === "invalid") {
    return (
      <EndScreen
        tone="neutral"
        icon={<AlertCircleIcon size={22} />}
        title="Link not valid"
        body="This tracking link doesn't exist or is incomplete. Open the full link from the SafeTrack alert you received. If you think someone is in danger, call 112."
        action={
          <ButtonAnchor href="tel:112" variant="sos" size="lg" block>
            <PhoneIcon />
            Call 112
          </ButtonAnchor>
        }
      />
    );
  }

  if (view === "error") {
    return (
      <EndScreen
        tone="warning"
        icon={<AlertCircleIcon size={22} />}
        title="Couldn't load the live location"
        body={error ?? "Check your connection and try again."}
        action={
          <div className="flex flex-col gap-2">
            <Button
              size="lg"
              block
              onClick={() => {
                setView("loading");
                void load(false);
              }}
            >
              <RetryIcon />
              Try again
            </Button>
            <ButtonAnchor href="tel:112" variant="sos" size="lg" block>
              <PhoneIcon />
              Call 112
            </ButtonAnchor>
          </div>
        }
      />
    );
  }

  // Loading and live share one tree, so the map mounts once.
  const status = data?.incident?.status ?? null;
  const events = data?.incident?.events ?? [];
  const name = data?.user.firstName ?? "She";
  const headline = data ? statusHeadline(status, name, data.incident?.triggeredAt ?? null) : null;

  return (
    <Frame connected={data ? connected : undefined}>
      <div className="relative min-h-0 flex-1" aria-busy={!data || undefined}>
        {/* The map mounts only after the first location answer: MapLibre's ~1 MB script would otherwise hold
            the main thread while it loads and push the location request back. End screens never download it. */}
        {data ? (
          <LazyLiveMap
            center={mapData.center}
            follow={mapData.follow}
            markers={mapData.markers}
            trail={mapData.trail}
            zoom={15}
            theme={scheme}
            attributionPosition="topleft"
            className="h-full w-full"
          />
        ) : (
          <div aria-hidden className="h-full w-full bg-surface" />
        )}

        {!data || !headline ? (
          <div className="absolute inset-x-0 top-4 z-[1000] flex justify-center">
            <span role="status" className="hud rounded-pill px-4 py-2 text-subhead text-fg">
              Loading live location…
            </span>
          </div>
        ) : (
          /* Phone-first bottom sheet, ≤ 45 % of the map. The status sentence leads it. */
          <Sheet label={`${name}'s location and actions`}>
            <div className="px-5 pt-3 md:pt-1">
              <div role={headline.tone === "sos" ? "alert" : "status"} className="flex items-start gap-3">
                <Beacon tone={headline.tone} core={12} pulse={status === "ACTIVE"} className="-ml-1 mt-[3px]" />
                <div className="min-w-0 flex-1">
                  <h1 className="font-display text-title1 text-fg">{headline.title}</h1>
                  {headline.body && <p className="mt-1 text-subhead text-fg-muted">{headline.body}</p>}
                </div>
              </div>

              {/* Only this line re-renders every second. */}
              <Ago
                render={(now) => {
                  const pos = data.position;
                  const age = pos ? secondsSince(pos.recordedAt, now) : null;
                  const stale = age != null && age > STALE_AFTER_SECONDS;
                  return (
                    <p
                      className={`nums mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-subhead ${stale ? "text-warning" : "text-fg-muted"}`}
                    >
                      <span className={stale ? "font-medium" : ""}>
                        {age == null
                          ? "Waiting for her location…"
                          : stale
                            ? `Last update ${formatAgo(age)}. Her phone may be offline.`
                            : `Updated ${formatAgo(age)}`}
                      </span>
                      {pos?.battery != null && (
                        <span
                          className={`inline-flex items-center gap-1 ${pos.battery <= 20 ? "text-warning" : ""}`}
                          aria-label={`Battery ${pos.battery} percent`}
                        >
                          <BatteryLevelIcon level={pos.battery} size={16} />
                          {pos.battery}%
                        </span>
                      )}
                      {pos?.accuracy != null && <span>±{Math.round(pos.accuracy)} m</span>}
                      {!connected && <span className="text-fg-subtle">Reconnecting…</span>}
                    </p>
                  );
                }}
              />

              <div className="mt-4 flex gap-2">
                {contact && (
                  <ButtonAnchor href={telHref(contact.phone)} variant="primary" size="lg" className="min-w-0 flex-[3]">
                    <PhoneIcon />
                    <span className="truncate">Call {contactName}</span>
                  </ButtonAnchor>
                )}
                {/* Plain sharing is calm: no red unless there is an SOS. */}
                <ButtonAnchor
                  href="tel:112"
                  variant={isSosNow ? "sos" : "outline"}
                  size="lg"
                  className={contact ? "flex-[2]" : "flex-1"}
                >
                  <PhoneIcon />
                  Call 112
                </ButtonAnchor>
              </div>

              <div className="mt-2 -mx-3 flex flex-wrap items-center justify-between gap-1">
                {data.position && (
                  <ButtonAnchor
                    href={mapsHref(data.position.lat, data.position.lng)}
                    target="_blank"
                    rel="noopener noreferrer"
                    variant="ghost"
                    size="sm"
                    className="h-11"
                  >
                    <NavigationIcon size={16} />
                    Open in Maps
                  </ButtonAnchor>
                )}
                {events.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls="guardian-timeline"
                    onClick={() => setExpanded((v) => !v)}
                    className="inline-flex h-11 items-center gap-1 rounded-control px-3 text-button-sm text-fg-muted hover:bg-surface-raised hover:text-fg"
                  >
                    What's happened <span className="nums text-fg-subtle">{events.length}</span>
                    <ChevronDownIcon size={16} className={`transition-transform duration-[220ms] ${expanded ? "rotate-180" : ""}`} />
                  </button>
                )}
              </div>

              {expanded && events.length > 0 && (
                <ol id="guardian-timeline" className="mt-2 border-t border-line pt-3">
                  {events.map((ev) => {
                    const line = publicLine(ev.type, name);
                    return (
                      <li key={ev.id} className="flex items-center justify-between gap-3 py-1.5">
                        <span className="flex min-w-0 items-center gap-2.5 text-subhead text-fg">
                          <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${TONE_DOT[line.tone]}`} />
                          {line.text}
                        </span>
                        <time dateTime={ev.at} className="nums shrink-0 text-footnote font-normal text-fg-subtle">
                          {formatTime(ev.at)}
                        </time>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </Sheet>
        )}
      </div>
    </Frame>
  );
}

/** Page frame: a minimal 56 px header, no claims (no "encrypted", no "live stream" badge). */
function Frame({ children, connected }: { children: ReactNode; connected?: boolean }) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg text-fg">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-line bg-surface px-4 md:px-6">
        <Wordmark />
        {connected !== undefined && (
          <span className="flex items-center gap-2 text-footnote text-fg-muted" role="status">
            <span aria-hidden className={`h-2 w-2 rounded-full ${connected ? "bg-success" : "bg-warning"}`} />
            {connected ? "Live" : "Reconnecting…"}
          </span>
        )}
      </header>
      {children}
    </div>
  );
}

/** Calm, distinct closed states, each with one clear next step. The icon sits in a static Beacon. */
function EndScreen({
  tone,
  icon,
  title,
  body,
  action,
}: {
  tone: Tone;
  icon: ReactNode;
  title: string;
  body: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg">
      <header className="flex h-14 shrink-0 items-center px-4 md:px-6">
        <Wordmark />
      </header>
      <main className="flex flex-1 items-center justify-center px-6 pb-16">
        <div className="w-full max-w-sm text-center">
          <Beacon tone={tone} core={44} hollow className="mx-auto mb-6">
            {icon}
          </Beacon>
          <h1 className="font-display text-title1">{title}</h1>
          <p className="mt-3 text-body text-fg-muted">{body}</p>
          {action && <div className="mt-8">{action}</div>}
        </div>
      </main>
    </div>
  );
}

/**
 * The end-screen title follows the outcome. Only a confirmed SAFE says "is safe".
 */
function endCopy(
  cancelled: boolean,
  outcome: string,
  firstName: string | null,
): { tone: Tone; title: string; body: string } {
  const she = firstName ?? "She";
  const her = firstName ?? "her";
  const closing = "The alert is closed and live location sharing has ended.";
  if (cancelled) return { tone: "neutral", title: "Alert cancelled", body: `${she} cancelled the alert. ${closing}` };
  switch (outcome) {
    case "SAFE":
      return { tone: "success", title: `${she} is safe`, body: `A responder confirmed it. ${closing}` };
    case "ASSISTED":
      return { tone: "success", title: `A responder reached ${her}`, body: `${she} was assisted on scene. ${closing}` };
    case "FALSE_ALARM":
      return { tone: "neutral", title: "Alert closed: accidental", body: `The SOS was pressed by mistake. ${closing}` };
    case "ESCALATED_112":
      return { tone: "warning", title: "Handed to 112", body: `Police emergency services took over. ${closing}` };
    default:
      return { tone: "neutral", title: "The alert is closed", body: `A responder closed the alert. ${closing}` };
  }
}

/** The status headline a worried guardian needs, in the same words the phone app uses. */
function statusHeadline(
  status: string | null,
  name: string,
  triggeredAt: string | null,
): { tone: Tone; title: string; body: string | null } {
  const at = triggeredAt ? ` at ${formatTime(triggeredAt)}` : "";
  switch (status) {
    case "ACTIVE":
      return { tone: "sos", title: `${name} needs help`, body: `She sent an SOS${at}. Responders have been alerted.` };
    case "ACKNOWLEDGED":
      return { tone: "warning", title: "A responder is on it", body: `${name}'s SOS${at} was acknowledged.` };
    case "EN_ROUTE":
      return { tone: "accent", title: "A responder is on the way", body: `Help is heading to ${name}.` };
    case "RESOLVED":
      return { tone: "success", title: "The alert is closed", body: null };
    default:
      return { tone: "success", title: `${name} is sharing her location`, body: null };
  }
}

function publicLine(type: string, name: string): { text: string; tone: Tone } {
  switch (type) {
    case "CREATED":
      return { text: `${name} sent an SOS`, tone: "sos" };
    case "ACTIVATED":
      return { text: "Responders alerted", tone: "sos" };
    case "ESCALATED":
      return { text: "Alert escalated", tone: "sos" };
    case "ACKNOWLEDGED":
      return { text: "A responder acknowledged", tone: "warning" };
    case "EN_ROUTE":
      return { text: "A responder is on the way", tone: "accent" };
    case "RESOLVED":
      return { text: "Alert closed", tone: "success" };
    case "CANCELLED":
      return { text: `${name} cancelled the alert`, tone: "neutral" };
    default:
      return { text: "Update", tone: "neutral" };
  }
}
