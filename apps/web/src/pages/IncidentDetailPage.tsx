import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { LiveMap, type MapPoint, type Marker } from "../components/LiveMap";
import { Ago } from "../components/Ago";
import { api, ApiError, isAuthError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { alerts } from "../lib/alerts";
import { getResponderSocket, onReconnect } from "../lib/socket";
import { useToast } from "../components/ui/Toast";
import { Dialog, RadioCards } from "../components/ui/Dialog";
import { ResponderHeader } from "../components/ResponderHeader";
import { Button, ButtonAnchor, ButtonLink, buttonClass } from "../components/ui/Button";
import { Banner, EmptyState, ErrorState, Skeleton } from "../components/ui/Feedback";
import { STATUS, StatusLabel, TONE_DOT, toneOf, type Tone } from "../components/ui/StatusLabel";
import { Stepper, type Step } from "../components/ui/Stepper";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  BatteryLevelIcon,
  CheckCircleIcon,
  CopyIcon,
  ExternalLinkIcon,
  MapPinOffIcon,
  PhoneIcon,
  SendIcon,
} from "../components/ui/Icons";
import { formatAgo, formatClock, formatFull, formatTime, formatTimeSec, mapsHref, secondsSince, triggerText } from "../components/format";
import {
  type IncidentEventDTO,
  type IncidentUpdatePayload,
  type LocationPayload,
  type NotificationUpdatePayload,
  type Outcome,
  type ResponderIncidentDetail as IncidentDetail,
  isLive,
  mergeTrail,
  updateEvent,
  withEvent,
} from "../lib/types";

const STALE_FIX_SECONDS = 60;
/** A burst of socket events (status + notifications) collapses into one detail refetch. */
const REFETCH_DEBOUNCE_MS = 300;

/** Outcomes that don't overlap. */
const OUTCOMES: { value: Outcome; label: string; description: string }[] = [
  { value: "SAFE", label: "Confirmed safe", description: "Spoke to her. She's OK." },
  { value: "FALSE_ALARM", label: "Accidental trigger", description: "No danger. Pressed by mistake." },
  { value: "ASSISTED", label: "Assisted on scene", description: "A responder or guardian reached her." },
  { value: "ESCALATED_112", label: "Handed to 112", description: "Police emergency services took over." },
];
const OUTCOME_LABEL: Record<string, string> = Object.fromEntries(OUTCOMES.map((o) => [o.value, o.label]));

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;
const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] || name;

export function IncidentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { success: toastSuccess, error: toastError } = useToast();
  const [incident, setIncident] = useState<IncidentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  // Note form state
  const [noteText, setNoteText] = useState("");
  const [sendingNote, setSendingNote] = useState(false);

  // Resolve dialog state. no default outcome; the responder must choose one.
  const [showResolveModal, setShowResolveModal] = useState(false);
  const [resolveOutcome, setResolveOutcome] = useState<Outcome | null>(null);
  const [resolveNote, setResolveNote] = useState("");
  const [resolving, setResolving] = useState(false);

  // Action button states
  const [actionLoading, setActionLoading] = useState(false);

  // Ignore responses that arrive after a newer request (or after an action's own response).
  const seqRef = useRef(0);
  const showDetail = useCallback((data: IncidentDetail) => {
    setIncident(data);
    setLoading(false);
    alerts.markNoGuardian(data.id, data.events.some((e) => e.type === "NO_GUARDIAN_REACHABLE"));
  }, []);
  /** An action's own response is the newest truth: drop any fetch still in flight, then show it. */
  const applyDetail = useCallback(
    (data: IncidentDetail) => {
      seqRef.current++;
      showDetail(data);
    },
    [showDetail],
  );

  const fetchDetail = useCallback(async () => {
    if (!id) return;
    const mine = ++seqRef.current;
    try {
      const data = await api<IncidentDetail>(`/responder/incidents/${id}`);
      if (mine !== seqRef.current) return;
      showDetail(data);
      setError(null);
      setNotFound(false);
    } catch (e) {
      if (mine !== seqRef.current || isAuthError(e)) return;
      // B1: grace-cancelled incidents (and unknown ids) answer 404: say so plainly.
      if (e instanceof ApiError && e.status === 404) {
        setNotFound(true);
        setIncident(null);
        return;
      }
      // Shown inline, not echoed as a toast.
      setError(e instanceof Error ? e.message : "Couldn't load this alert.");
    } finally {
      if (mine === seqRef.current) setLoading(false);
    }
  }, [id, showDetail]);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefetch = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      void fetchDetail();
    }, REFETCH_DEBOUNCE_MS);
  }, [fetchDetail]);
  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

  useEffect(() => {
    setLoading(true);
    setIncident(null);
    setNotFound(false);
    void fetchDetail();
  }, [fetchDetail]);

  // The current status, readable from socket handlers without re-subscribing.
  const statusRef = useRef<string | null>(null);
  statusRef.current = incident?.status ?? null;

  // Socket.io integration
  useEffect(() => {
    if (!id) return;
    const socket = getResponderSocket();

    socket.emit("join:incident", { id });

    // Status changes show in the header and timeline; no toast for socket events.
    // A status change made elsewhere (another tab, another responder, her phone) also refetches, so
    // acknowledgedAt, responderName, outcome and resolvedAt are never left stale.
    const onIncidentUpdate = (data: IncidentUpdatePayload) => {
      if (data.id !== id) return;
      const event = updateEvent(data);
      const statusChanged = statusRef.current != null && statusRef.current !== data.status;
      setIncident((prev) => {
        if (!prev) return prev;
        return { ...prev, status: data.status, events: event ? withEvent(prev.events, event) : prev.events };
      });
      if (statusChanged) scheduleRefetch();
      if (event?.type === "NO_GUARDIAN_REACHABLE") alerts.markNoGuardian(data.id, true);
    };

    const onLocation = (loc: LocationPayload) => {
      setIncident((prev) => {
        if (!prev || !loc.userId || prev.user.id !== loc.userId) return prev;
        const newPoint = {
          lat: loc.lat,
          lng: loc.lng,
          accuracy: loc.accuracy ?? null,
          recordedAt: loc.recordedAt,
        };
        return {
          ...prev,
          lastPosition: {
            lat: loc.lat,
            lng: loc.lng,
            accuracy: loc.accuracy ?? prev.lastPosition?.accuracy ?? null,
            battery: loc.battery ?? prev.lastPosition?.battery ?? null,
            recordedAt: loc.recordedAt,
          },
          trail: mergeTrail(prev.trail, [newPoint]),
        };
      });
    };

    const onNotificationUpdate = ({ incidentId, notification }: NotificationUpdatePayload) => {
      if (incidentId === id) {
        setIncident((prev) => {
          if (!prev) return prev;
          const exists = prev.notifications.some((n) => n.id === notification.id);
          return {
            ...prev,
            notifications: exists
              ? prev.notifications.map((n) => (n.id === notification.id ? notification : n))
              : [...prev.notifications, notification],
          };
        });
      }
    };

    socket.on("incident:update", onIncidentUpdate);
    socket.on("location", onLocation);
    socket.on("notification:update", onNotificationUpdate);

    const offReconnect = onReconnect(socket, () => {
      socket.emit("join:incident", { id });
      void fetchDetail();
    });

    return () => {
      offReconnect();
      socket.emit("leave:incident", { id });
      socket.off("incident:update", onIncidentUpdate);
      socket.off("location", onLocation);
      socket.off("notification:update", onNotificationUpdate);
    };
  }, [id, fetchDetail, scheduleRefetch]);

  const reportFailure = (err: unknown, title: string) => {
    if (isAuthError(err)) return;
    toastError(title, err instanceof Error ? err.message : undefined);
    void fetchDetail();
  };

  const runAction = async (path: "ack" | "enroute", okTitle: string, failTitle: string) => {
    if (!id) return;
    setActionLoading(true);
    try {
      const updated = await api<IncidentDetail>(`/responder/incidents/${id}/${path}`, { method: "POST" });
      applyDetail(updated);
      toastSuccess(okTitle);
    } catch (e) {
      reportFailure(e, failTitle);
    } finally {
      setActionLoading(false);
    }
  };
  const handleAcknowledge = () => runAction("ack", "Acknowledged", "Couldn't acknowledge");
  const handleEnroute = () => runAction("enroute", "Marked en route", "Couldn't mark en route");
  const openResolve = () => {
    setResolveOutcome(null);
    setResolveNote("");
    setShowResolveModal(true);
  };

  const handleResolve = async (e: FormEvent) => {
    e.preventDefault();
    if (!id || !resolveOutcome) return;
    setResolving(true);
    try {
      const updated = await api<IncidentDetail>(`/responder/incidents/${id}/resolve`, {
        method: "POST",
        json: {
          outcome: resolveOutcome,
          note: resolveNote.trim() || undefined,
        },
      });
      applyDetail(updated);
      setShowResolveModal(false);
      toastSuccess("Alert resolved", `${OUTCOME_LABEL[resolveOutcome]}. Live tracking has ended for her guardians.`);
    } catch (err) {
      reportFailure(err, "Couldn't resolve");
      setShowResolveModal(false);
    } finally {
      setResolving(false);
    }
  };

  const handleAddNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!id || !noteText.trim()) return;
    setSendingNote(true);
    try {
      const updated = await api<IncidentDetail>(`/responder/incidents/${id}/note`, {
        method: "POST",
        json: { text: noteText.trim() },
      });
      applyDetail(updated);
      setNoteText("");
      toastSuccess("Note added");
    } catch (err) {
      if (!isAuthError(err)) toastError("Couldn't add the note", err instanceof Error ? err.message : undefined);
    } finally {
      setSendingNote(false);
    }
  };

  const handleResendNotification = async (nid: string) => {
    if (!id) return;
    try {
      await api(`/responder/incidents/${id}/notifications/${nid}/resend`, { method: "POST" });
      toastSuccess("Alert re-sent", "The Telegram alert is queued again.");
      void fetchDetail();
    } catch (err) {
      reportFailure(err, "Couldn't re-send");
    }
  };

  const live = incident ? isLive(incident.status) : false;

  const mapData = useMemo(() => {
    if (!incident) return { markers: [] as Marker[], trail: [] as MapPoint[], center: undefined, follow: null };

    const trailPoints: MapPoint[] = incident.trail.map((t) => ({ lat: t.lat, lng: t.lng }));
    const last = incident.lastPosition;
    const isLiveNow = isLive(incident.status);

    const markers: Marker[] = [];
    if (incident.start) {
      markers.push({ id: "start", lat: incident.start.lat, lng: incident.start.lng, kind: "start", label: "Where the SOS started" });
    }
    if (last) {
      markers.push({
        id: "current",
        lat: last.lat,
        lng: last.lng,
        tone: toneOf(incident.status),
        // the pulse only while unacknowledged.
        halo: incident.status === "ACTIVE",
        accuracy: last.accuracy,
        label: isLiveNow ? `${incident.user.name}, last known location` : `${incident.user.name}, where the alert ended`,
      });
    }

    return {
      markers,
      trail: trailPoints,
      center: last ? { lat: last.lat, lng: last.lng } : incident.start ? { lat: incident.start.lat, lng: incident.start.lng } : undefined,
      // No follow mode (and no Following chip) once the alert is closed.
      follow: last && isLiveNow ? { lat: last.lat, lng: last.lng } : null,
    };
  }, [incident]);

  // Closed alerts: frame the whole trail once (live ones follow her instead).
  const closedFit = useMemo(
    () => (!live && mapData.trail.length > 1 ? mapData.trail : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [live, incident?.id, mapData.trail.length > 1],
  );

  // One map at a stable tree position for loading and loaded states (no second WebGL context).
  const mapNode = (
    <LiveMap
      center={mapData.center}
      follow={mapData.follow}
      markers={mapData.markers}
      trail={mapData.trail}
      fitTo={closedFit}
      fitKey={closedFit && incident ? `closed:${incident.id}` : undefined}
      zoom={15}
      theme="dark"
      className="h-full w-full"
    />
  );

  if (notFound) {
    return (
      <div className="flex h-full flex-col bg-bg">
        <ResponderHeader />
        <main className="flex flex-1 items-center justify-center">
          <EmptyState
            icon={<MapPinOffIcon size={18} />}
            title="This alert isn't available"
            body="It was cancelled during the countdown on her phone, or the link is wrong."
            action={
              <ButtonLink to="/dashboard" variant="primary">
                Back to alerts
              </ButtonLink>
            }
          />
        </main>
      </div>
    );
  }

  if (!loading && (error || !incident)) {
    return (
      <div className="flex h-full flex-col bg-bg">
        <ResponderHeader />
        <main className="flex flex-1 items-center justify-center">
          <ErrorState
            title="Couldn't open this alert"
            body={error ?? "It may have been removed."}
            action={
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => void fetchDetail()}>
                  Try again
                </Button>
                <ButtonLink to="/dashboard" variant="primary">
                  Back to alerts
                </ButtonLink>
              </div>
            }
          />
        </main>
      </div>
    );
  }

  const me = user?.name ?? null;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-bg text-fg" aria-busy={!incident || undefined}>
      <ResponderHeader />

      {/* Body: header block + map + rail. On phones everything scrolls above a sticky action bar. */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
        {incident ? (
          <IncidentHeader incident={incident} me={me} />
        ) : (
          <div className="shrink-0 border-b border-line px-4 pt-4 pb-5 md:px-6">
            <Skeleton className="h-4 w-16" />
            <Skeleton className="mt-5 h-8 w-56" />
            <Skeleton className="mt-3 h-6 w-80 max-w-full" />
            <Skeleton className="mt-2 h-4 w-64 max-w-full" />
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <div className="relative h-[45vh] shrink-0 lg:h-auto lg:flex-1">
            {mapNode}
            {incident && <FixCard incident={incident} onCopied={() => toastSuccess("Coordinates copied")} />}
          </div>

          {incident && (
            <Rail
              incident={incident}
              me={me}
              actionLoading={actionLoading}
              onAcknowledge={handleAcknowledge}
              onEnroute={handleEnroute}
              onResolve={openResolve}
              onResend={handleResendNotification}
              note={{ text: noteText, setText: setNoteText, sending: sendingNote, onSubmit: handleAddNote }}
            />
          )}
        </div>
      </div>

      {/* Phone: the next step and the calls stay under the thumb (live alerts only). */}
      {incident && live && (
        <PhoneActionBar
          incident={incident}
          busy={actionLoading}
          next={nextStep(incident, { onAcknowledge: handleAcknowledge, onEnroute: handleEnroute, onResolve: openResolve })}
        />
      )}

      <Dialog
        open={showResolveModal}
        onClose={() => setShowResolveModal(false)}
        title="Resolve this alert"
        description="This ends live tracking for her guardians."
      >
        <form onSubmit={handleResolve} className="space-y-5">
          <RadioCards
            name="outcome"
            legend="What happened? Choose one."
            value={resolveOutcome}
            onChange={setResolveOutcome}
            options={OUTCOMES}
          />
          <div>
            <label htmlFor="resolve-note" className="mb-2 block text-footnote text-fg-muted">
              Closing note (optional)
            </label>
            <textarea
              id="resolve-note"
              value={resolveNote}
              onChange={(e) => setResolveNote(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Anything the next person should know"
              className={
                "w-full resize-none rounded-control border border-line-strong bg-surface-raised p-3 text-subhead text-fg " +
                "placeholder:text-fg-subtle focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
              }
            />
          </div>
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:items-center sm:justify-end">
            {!resolveOutcome && (
              <p className="text-footnote font-normal text-fg-subtle sm:mr-auto">Choose what happened first.</p>
            )}
            <Button variant="tonal" onClick={() => setShowResolveModal(false)}>
              Cancel
            </Button>
            <Button type="submit" busy={resolving} busyLabel="Resolving…" disabled={!resolveOutcome}>
              Resolve alert
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

type Handlers = { onAcknowledge: () => void; onEnroute: () => void; onResolve: () => void };

/** Exactly one primary button, always the next legal step of the state machine. */
function nextStep(incident: IncidentDetail, h: Handlers): { label: string; onClick: () => void } | null {
  switch (incident.status) {
    case "ACTIVE":
      return { label: "Acknowledge", onClick: h.onAcknowledge };
    case "ACKNOWLEDGED":
      return { label: "Mark en route", onClick: h.onEnroute };
    case "EN_ROUTE":
      return { label: "Resolve…", onClick: h.onResolve };
    default:
      return null;
  }
}

function IncidentHeader({ incident, me }: { incident: IncidentDetail; me: string | null }) {
  return (
    <div className="shrink-0 border-b border-line px-4 pt-3 pb-5 md:px-6">
      <Link to="/dashboard" className={buttonClass({ variant: "ghost", size: "sm", className: "-ml-3 text-fg-muted" })}>
        <ArrowLeftIcon size={16} />
        Alerts
      </Link>
      <div className="mt-2 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="truncate font-display text-title1">{incident.user.name}</h1>
            <StatusLabel status={incident.status} halo={incident.status === "ACTIVE"} />
          </div>
          <Ago render={(now) => <StatusSentence incident={incident} now={now} me={me} />} />
          <p className="nums mt-1.5 text-footnote font-normal text-fg-subtle">
            <a href={telHref(incident.user.phone)} className="text-fg-muted hover:text-fg hover:underline">
              {incident.user.phone}
            </a>
            <span> · SOS from {triggerText(incident.trigger)} at </span>
            <time dateTime={incident.triggeredAt} title={formatFull(incident.triggeredAt)}>
              {formatTimeSec(incident.triggeredAt)}
            </time>
          </p>
        </div>
        <div className="w-full shrink-0 lg:w-[540px]">
          <Stepper label="Alert progress" steps={lifecycleSteps(incident)} />
        </div>
      </div>
    </div>
  );
}

function Rail({
  incident,
  me,
  actionLoading,
  onAcknowledge,
  onEnroute,
  onResolve,
  onResend,
  note,
}: Handlers & {
  incident: IncidentDetail;
  me: string | null;
  actionLoading: boolean;
  onResend: (nid: string) => void;
  note: { text: string; setText: (v: string) => void; sending: boolean; onSubmit: (e: FormEvent) => void };
}) {
  const live = isLive(incident.status);
  const closed = incident.status === "RESOLVED" || incident.status === "CANCELLED";
  const herFirstName = firstNameOf(incident.user.name);
  const noGuardianReachable =
    !!incident.noGuardianReachable || incident.events.some((e) => e.type === "NO_GUARDIAN_REACHABLE");
  const next = nextStep(incident, { onAcknowledge, onEnroute, onResolve });
  const secondary: { label: string; onClick: () => void }[] = [];
  if (incident.status === "ACTIVE") secondary.push({ label: "Mark en route", onClick: onEnroute });
  if (incident.status === "ACTIVE" || incident.status === "ACKNOWLEDGED") secondary.push({ label: "Resolve…", onClick: onResolve });
  const sent = incident.notifications.filter((n) => n.status === "SENT").length;

  return (
    <aside className="w-full shrink-0 pb-8 lg:w-[420px] lg:overflow-y-auto lg:border-l lg:border-line lg:pb-6">
      <Section title={closed ? "Outcome" : "Next step"} className={next && secondary.length === 0 ? "max-lg:hidden" : ""}>
        {next ? (
          <>
            <div className="hidden lg:block">
              <Button block size="lg" busy={actionLoading} busyLabel="Saving…" onClick={next.onClick}>
                {next.label}
              </Button>
            </div>
            {secondary.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1 lg:justify-center">
                {secondary.map((s) => (
                  <Button key={s.label} variant="ghost" size="sm" disabled={actionLoading} onClick={s.onClick} className="max-sm:h-11">
                    {s.label}
                  </Button>
                ))}
              </div>
            )}
            {/* Desktop: reaching her and 112 sit right under the next step. Phones have them in the sticky bar. */}
            <div className="mt-4 hidden gap-2 lg:flex">
              <ButtonAnchor href={telHref(incident.user.phone)} variant="tonal" className="flex-1">
                <PhoneIcon size={18} />
                Call {herFirstName}
              </ButtonAnchor>
              <ButtonAnchor href="tel:112" variant="sos" className="flex-1">
                <PhoneIcon size={18} />
                Call 112
              </ButtonAnchor>
            </div>
          </>
        ) : live || incident.status === "PENDING" ? (
          <p className="text-subhead text-fg-muted">Waiting for the SOS to go live.</p>
        ) : (
          <ClosedSummary incident={incident} me={me} />
        )}
      </Section>

      {/* Dispatch reached nobody. Inside the rail, so it never pushes the map off a phone screen. */}
      {noGuardianReachable && live && (
        <div className="px-4 pt-6 md:px-6">
          <Banner tone="warning" role="alert" title="No guardian could be reached">
            Call {herFirstName} on{" "}
            <a href={telHref(incident.user.phone)} className="nums font-semibold text-fg underline underline-offset-2">
              {incident.user.phone}
            </a>{" "}
            or hand over to 112.
          </Banner>
        </div>
      )}

      <Section title="Guardians" count={incident.notifications.length}>
        {incident.notifications.length === 0 ? (
          <p className="text-subhead text-fg-muted">No guardian has Telegram linked, so nobody was alerted.</p>
        ) : (
          <>
            <p className="nums mb-2 text-subhead text-fg-muted">
              Alert sent to {sent} of {incident.notifications.length} guardian{incident.notifications.length === 1 ? "" : "s"}.
            </p>
            <ul className="-mx-2">
              {incident.notifications.map((n) => (
                <li key={n.id} className="flex min-h-12 items-center justify-between gap-3 rounded-sm px-2 py-2">
                  <div className="flex min-w-0 items-center gap-3">
                    {n.status === "SENT" ? (
                      <CheckCircleIcon className="shrink-0 text-success" aria-hidden={false} aria-label="Delivered" />
                    ) : (
                      <AlertCircleIcon className="shrink-0 text-sos-fg" aria-hidden={false} aria-label="Failed" />
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-subhead font-medium text-fg">{n.guardianName}</p>
                      <p className={`nums text-footnote font-normal ${n.status === "SENT" ? "text-fg-subtle" : "text-sos-fg"}`}>
                        {n.status === "SENT" ? "Delivered" : "Not delivered"} · Telegram · {formatTime(n.sentAt)}
                        {n.attempts > 1 ? ` · ${n.attempts} tries` : ""}
                      </p>
                    </div>
                  </div>
                  {n.status === "FAILED" && live && (
                    <Button variant="tonal" size="sm" onClick={() => onResend(n.id)}>
                      Re-send
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>

      <Section title={closed ? "Closing notes" : "Notes"}>
        <form onSubmit={note.onSubmit} className="flex gap-2">
          <label htmlFor="incident-note" className="sr-only">
            {closed ? "Add a closing note" : "Add a note"}
          </label>
          <input
            id="incident-note"
            type="text"
            value={note.text}
            onChange={(e) => note.setText(e.target.value)}
            maxLength={500}
            placeholder={closed ? "Add a closing note" : "Add a note (ETA, what you heard…)"}
            className={
              "h-11 min-w-0 flex-1 rounded-control border border-line-strong bg-surface-raised px-4 text-subhead text-fg " +
              "placeholder:text-fg-subtle focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
            }
          />
          <Button type="submit" variant="tonal" iconOnly aria-label="Add note" busy={note.sending} disabled={!note.text.trim()}>
            <SendIcon size={18} />
          </Button>
        </form>
      </Section>

      <Section title="Timeline" last>
        <Timeline events={incident.events} me={me} />
      </Section>
    </aside>
  );
}

function PhoneActionBar({
  incident,
  busy,
  next,
}: {
  incident: IncidentDetail;
  busy: boolean;
  next: { label: string; onClick: () => void } | null;
}) {
  const herFirstName = firstNameOf(incident.user.name);
  return (
    <div className="flex shrink-0 gap-2 border-t border-line bg-bg px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] lg:hidden">
      {next && (
        <Button block busy={busy} busyLabel="Saving…" onClick={next.onClick} className="h-12 flex-1">
          {next.label}
        </Button>
      )}
      <ButtonAnchor
        href={telHref(incident.user.phone)}
        variant="tonal"
        iconOnly
        className="h-12 w-12"
        aria-label={`Call ${herFirstName}`}
      >
        <PhoneIcon size={18} />
      </ButtonAnchor>
      <ButtonAnchor href="tel:112" variant="sos" className={`h-12 ${next ? "" : "flex-1"}`}>
        <PhoneIcon size={18} />
        Call 112
      </ButtonAnchor>
    </div>
  );
}

function Section({
  title,
  count,
  children,
  last,
  className = "",
}: {
  title: string;
  count?: number;
  children: ReactNode;
  last?: boolean;
  className?: string;
}) {
  return (
    <section className={`px-4 py-6 md:px-6 ${last ? "" : "border-b border-line"} ${className}`}>
      <h2 className="mb-3 flex items-center gap-2 text-footnote font-semibold text-fg-muted">
        {title}
        {count != null && <span className="nums font-normal text-fg-subtle">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

const who = (name: string | null, me: string | null) => (name && me && name === me ? "You" : name ?? "A responder");

/**
 * The status sentence in Bricolage (Beacon): what is true right now, with the one number that matters.
 * Ticks inside <Ago>; the line under it carries elapsed time.
 */
function StatusSentence({ incident, now, me }: { incident: IncidentDetail; now: number; me: string | null }) {
  const start = incident.activatedAt ?? incident.triggeredAt;
  const elapsed = secondsSince(start, now);
  const ackAfter =
    incident.acknowledgedAt != null
      ? Math.max(0, (new Date(incident.acknowledgedAt).getTime() - new Date(start).getTime()) / 1000)
      : null;
  const responder = who(incident.responderName, me);

  let sentence: ReactNode;
  let sub: string | null = null;
  switch (incident.status) {
    case "ACTIVE":
      sentence = (
        <>
          Waiting <span className={elapsed >= 60 ? "text-sos-fg" : ""}>{formatClock(elapsed)}</span> for acknowledgement
        </>
      );
      break;
    case "ACKNOWLEDGED":
      sentence = `${responder} acknowledged${ackAfter != null ? ` after ${formatClock(ackAfter)}` : ""}`;
      sub = `${formatClock(elapsed)} since SOS`;
      break;
    case "EN_ROUTE":
      sentence = responder === "You" ? "You're on the way" : `${responder} is on the way`;
      sub = `${formatClock(elapsed)} since SOS${ackAfter != null ? ` · acknowledged after ${formatClock(ackAfter)}` : ""}`;
      break;
    case "RESOLVED": {
      const outcome = OUTCOME_LABEL[incident.outcome ?? ""];
      sentence = outcome ? `Resolved: ${outcome.toLowerCase()}` : "Resolved";
      const end = incident.resolvedAt;
      sub = end
        ? `Closed at ${formatTime(end)} after ${formatClock((new Date(end).getTime() - new Date(start).getTime()) / 1000)}${
            incident.responderName ? ` by ${who(incident.responderName, me).replace(/^You$/, "you")}` : ""
          }`
        : null;
      break;
    }
    case "CANCELLED":
      sentence = "She cancelled the SOS";
      sub = incident.resolvedAt ? `Cancelled at ${formatTime(incident.resolvedAt)}` : null;
      break;
    default:
      sentence = "SOS countdown running on her phone";
  }
  return (
    <>
      <p className="nums mt-2 font-display text-title2 text-fg">{sentence}</p>
      {sub && <p className="nums mt-0.5 text-subhead text-fg-muted">{sub}</p>}
    </>
  );
}

/** Active → Acknowledged → En route → Resolved (Beacon). The last step shows the outcome once closed. */
function lifecycleSteps(incident: IncidentDetail): Step[] {
  const enRouteAt = incident.events.filter((e) => e.type === "EN_ROUTE").at(-1)?.at ?? null;
  const order = ["ACTIVE", "ACKNOWLEDGED", "EN_ROUTE", "RESOLVED"] as const;
  const reached: Record<string, number> = { PENDING: -1, ACTIVE: 0, ACKNOWLEDGED: 1, EN_ROUTE: 2, RESOLVED: 3, CANCELLED: 3 };
  const reachedIdx = reached[incident.status] ?? -1;
  const times: (string | null)[] = [incident.activatedAt, incident.acknowledgedAt, enRouteAt, incident.resolvedAt];
  const cancelled = incident.status === "CANCELLED";
  return order.map((key, i) => {
    const isLast = i === 3;
    const at = times[i] ?? null;
    let state: Step["state"] = i < reachedIdx ? "done" : i === reachedIdx ? "current" : "todo";
    // A closed alert has no "current" step: everything up to the end is done.
    if (isLast && reachedIdx === 3) state = "done";
    const label = isLast
      ? cancelled
        ? "Cancelled"
        : incident.status === "RESOLVED"
          ? OUTCOME_LABEL[incident.outcome ?? ""] ?? "Resolved"
          : "Resolved"
      : STATUS[key].label;
    return {
      key,
      label,
      tone: isLast && cancelled ? "neutral" : toneOf(key),
      state,
      // A step passed over on the way (resolved straight from Active, say) shows "Skipped".
      detail: state === "todo" ? undefined : at ? formatTime(at) : i < reachedIdx ? "Skipped" : undefined,
      title: at ? formatFull(at) : undefined,
    };
  });
}

/** Last fix as part of the map HUD: age first, then accuracy, battery, coordinates (mono: the only place). */
function FixCard({ incident, onCopied }: { incident: IncidentDetail; onCopied: () => void }) {
  const pos = incident.lastPosition;
  const live = isLive(incident.status);
  return (
    <div className="hud absolute bottom-10 left-3 z-[1000] max-w-[calc(100%-24px)] rounded-md px-4 py-3">
      {pos ? (
        <>
          <Ago
            render={(now) => {
              const age = secondsSince(pos.recordedAt, now);
              const stale = age > STALE_FIX_SECONDS && live;
              return (
                <p className={`nums text-subhead font-semibold ${stale ? "text-warning" : "text-fg"}`}>
                  {live ? `Last fix ${formatAgo(age)}` : `Last fix at ${formatTime(pos.recordedAt)}`}
                </p>
              );
            }}
          />
          <p className="nums mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-footnote font-normal text-fg-muted">
            {pos.accuracy != null && <span>±{Math.round(pos.accuracy)} m</span>}
            {pos.battery != null && (
              <span className={`inline-flex items-center gap-1 ${pos.battery <= 20 ? "text-warning" : ""}`}>
                <BatteryLevelIcon level={pos.battery} size={16} />
                {pos.battery}%
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <span className="font-mono text-fg">
                {pos.lat.toFixed(5)}, {pos.lng.toFixed(5)}
              </span>
              <button
                type="button"
                aria-label="Copy coordinates"
                className="grid h-8 w-8 place-items-center rounded-sm text-fg-subtle hover:bg-surface-raised hover:text-fg"
                onClick={() => {
                  void navigator.clipboard?.writeText(`${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}`).then(onCopied, () => {});
                }}
              >
                <CopyIcon size={16} />
              </button>
              <a
                href={mapsHref(pos.lat, pos.lng)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open in Google Maps"
                className="grid h-8 w-8 place-items-center rounded-sm text-fg-subtle hover:bg-surface-raised hover:text-fg"
              >
                <ExternalLinkIcon size={16} />
              </a>
            </span>
          </p>
        </>
      ) : (
        <p className="text-subhead text-fg-muted">
          {live ? "Waiting for her first location…" : "No location was recorded for this alert."}
        </p>
      )}
    </div>
  );
}

function ClosedSummary({ incident, me }: { incident: IncidentDetail; me: string | null }) {
  const resolved = incident.status === "RESOLVED";
  return (
    <div className={`flex items-start gap-3 rounded-md p-4 ${resolved ? "bg-success-soft" : "bg-surface-raised"}`}>
      <CheckCircleIcon className={`mt-0.5 shrink-0 ${resolved ? "text-success" : "text-fg-subtle"}`} />
      <div className="text-subhead">
        <p className="font-semibold text-fg">
          {resolved ? OUTCOME_LABEL[incident.outcome ?? ""] ?? "Resolved" : "Cancelled by her"}
        </p>
        <p className="mt-0.5 text-fg-muted">
          {resolved && incident.responderName ? `Closed by ${who(incident.responderName, me).replace(/^You$/, "you")}. ` : ""}
          This alert is closed.
        </p>
      </div>
    </div>
  );
}

// ── a human-readable timeline with real hierarchy ──
interface Line {
  text: string;
  detail?: string | null;
  tone: Tone;
  /** Milestones (lifecycle changes) are emphasised; delivery receipts and system notes are quiet. */
  major: boolean;
}

function actorName(actor: string, me: string | null): string {
  if (actor.startsWith("RESPONDER:")) {
    const name = actor.slice("RESPONDER:".length);
    return me && name === me ? "You" : name || "A responder";
  }
  if (actor === "USER") return "She";
  return "SafeTrack";
}

/** "2 sent, 1 failed" → "Alert sent to 2 of 3 guardians"; "0 sent, 0 failed" → nobody linked. */
function dispatchText(note: string | null): string {
  const m = note?.match(/(\d+)\s*sent\D+(\d+)\s*failed/i);
  if (!m) return note ? `Guardian alerts: ${note}` : "Guardian alerts dispatched";
  const sent = Number(m[1]);
  const total = sent + Number(m[2]);
  if (total === 0) return "No guardian has Telegram linked";
  return `Alert sent to ${sent} of ${total} guardian${total === 1 ? "" : "s"}`;
}

function describe(e: IncidentEventDTO, me: string | null): Line {
  const actor = actorName(e.actor, me);
  const afterArrow = e.note?.split("→ ")[1]?.split(":")[0]?.trim();
  switch (e.type) {
    case "CREATED":
      return { text: `SOS sent from ${triggerText(e.note)}`, tone: "sos", major: true };
    case "ACTIVATED":
      return { text: "Responders alerted", tone: "sos", major: true };
    case "RETRIGGERED":
      return { text: "She pressed SOS again", tone: "sos", major: true };
    case "ESCALATED":
      return { text: "Escalated: not acknowledged in time", tone: "sos", major: true };
    case "ACKNOWLEDGED":
      return { text: `${actor} acknowledged`, tone: "warning", major: true };
    case "EN_ROUTE":
      return { text: `${actor} ${actor === "You" ? "are" : "is"} on the way`, tone: "accent", major: true };
    case "NOTE":
      return { text: `${actor} added a note`, detail: e.note, tone: "neutral", major: false };
    case "RESOLVED": {
      const [outcome, ...rest] = (e.note ?? "").split(" — ");
      return {
        text: `Resolved: ${(OUTCOME_LABEL[outcome ?? ""] ?? "closed").toLowerCase()}`,
        detail: rest.join(" — ") || null,
        tone: "success",
        major: true,
      };
    }
    case "CANCELLED":
      return { text: e.actor === "USER" ? "She cancelled the SOS" : "Alert cancelled", tone: "neutral", major: true };
    case "NOTIFIED":
      return { text: `Alert delivered to ${afterArrow || "a guardian"}`, tone: "success", major: false };
    case "NOTIFY_FAILED":
      return { text: `Alert to ${afterArrow || "a guardian"} failed`, tone: "warning", major: false };
    case "DISPATCHED":
      // Truthful: "0 sent, 0 failed" must not read as "alerts sent".
      return { text: dispatchText(e.note), tone: "neutral", major: false };
    case "NO_GUARDIAN_REACHABLE":
      return { text: "No guardian could be reached", detail: e.note, tone: "warning", major: false };
    default:
      return { text: String(e.type).toLowerCase().replace(/_/g, " "), detail: e.note, tone: "neutral", major: false };
  }
}

function Timeline({ events, me }: { events: IncidentEventDTO[]; me: string | null }) {
  if (events.length === 0) return <p className="text-subhead text-fg-muted">Nothing yet.</p>;
  return (
    <ol className="relative">
      {events.map((e, idx) => {
        const line = describe(e, me);
        return (
          <li key={e.id} className="relative grid grid-cols-[64px_20px_1fr] gap-x-2 pb-4 last:pb-0">
            <time dateTime={e.at} title={formatFull(e.at)} className="nums pt-px text-right text-footnote font-normal whitespace-nowrap text-fg-subtle">
              {formatTime(e.at)}
            </time>
            <span aria-hidden className="relative flex justify-center">
              {idx < events.length - 1 && <span className="absolute top-3 -bottom-4 w-px bg-line" />}
              {line.major ? (
                <span className={`relative mt-[4px] h-2.5 w-2.5 rounded-full ring-4 ring-bg ${TONE_DOT[line.tone]}`} />
              ) : (
                <span className="relative mt-[7px] h-1.5 w-1.5 rounded-full bg-line-strong ring-4 ring-bg" />
              )}
            </span>
            <div className="min-w-0">
              <p className={line.major ? "text-subhead font-semibold text-fg" : "text-subhead text-fg-muted"}>{line.text}</p>
              {line.detail && (
                <p className="mt-1.5 border-l-2 border-line-strong pl-3 text-subhead break-words text-fg-muted">{line.detail}</p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
