import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { LiveMap, type Marker } from "../components/LiveMap";
import { api, isAuthError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { getResponderSocket, onReconnect } from "../lib/socket";
import { alerts, useAlerts } from "../lib/alerts";
import { useNow } from "../components/Ago";
import { useToast } from "../components/ui/Toast";
import { ResponderHeader } from "../components/ResponderHeader";
import { Button, buttonClass } from "../components/ui/Button";
import { Banner, EmptyState, ErrorState, Skeleton } from "../components/ui/Feedback";
import { STATUS, StatusLabel, TONE_DOT, TONE_RAIL, toneOf } from "../components/ui/StatusLabel";
import { BatteryLevelIcon, InboxIcon, SearchIcon, ShieldCheckIcon, XIcon } from "../components/ui/Icons";
import { formatAgo, formatClock, secondsSince, triggerText } from "../components/format";
import {
  type IncidentNewPayload,
  type IncidentStatus,
  type IncidentUpdatePayload,
  type LocationPayload,
  type ResponderIncidentListItem,
  isLive,
} from "../lib/types";

const URGENT_AFTER_SECONDS = 60;
const ESCALATED_AFTER_SECONDS = 120;
/** Bursts of socket events (one per guardian notified) collapse into one refetch. */
const REFETCH_DEBOUNCE_MS = 300;

/** Severity first (unacked > acknowledged > en route), then the oldest alert first. */
const SEVERITY: Record<IncidentStatus, number> = {
  ACTIVE: 0,
  ACKNOWLEDGED: 1,
  EN_ROUTE: 2,
  PENDING: 3,
  RESOLVED: 4,
  CANCELLED: 5,
};

const OUTCOME_TEXT: Record<string, string> = {
  SAFE: "Confirmed safe",
  ASSISTED: "Assisted on scene",
  FALSE_ALARM: "Accidental trigger",
  ESCALATED_112: "Handed to 112",
};

export function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { error: toastError, success: toastSuccess } = useToast();
  const [scope, setScope] = useState<"open" | "closed">("open");
  const [searchQuery, setSearchQuery] = useState("");
  const [incidents, setIncidents] = useState<ResponderIncidentListItem[]>([]);
  const [fetchedAt, setFetchedAt] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { noGuardian } = useAlerts();
  // Every new SOS is kept (a second one no longer overwrites the first) until it's acknowledged anywhere.
  const [newAlerts, setNewAlerts] = useState<{ id: string; name: string }[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Toast functions are read from a ref inside socket handlers / callbacks.
  const toastRef = useRef({ toastError, toastSuccess });
  toastRef.current = { toastError, toastSuccess };
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const incidentsRef = useRef(incidents);
  incidentsRef.current = incidents;
  const userNameRef = useRef(user?.name ?? null);
  userNameRef.current = user?.name ?? null;

  // A request counter so an older response never overwrites a newer one.
  const seqRef = useRef(0);
  const fetchIncidents = useCallback(async () => {
    const currentScope = scopeRef.current;
    const mine = ++seqRef.current;
    const requestedAt = Date.now();
    try {
      const data = await api<ResponderIncidentListItem[]>(`/responder/incidents?scope=${currentScope}`);
      if (mine !== seqRef.current) return;
      setError(null);
      setIncidents(data);
      setFetchedAt(Date.now());
      if (currentScope === "open") alerts.syncOpenList(data, requestedAt);
    } catch (e) {
      if (mine !== seqRef.current || isAuthError(e)) return; // 401: the auth layer redirects to /login
      // One signal only (the inline banner), no echo toast.
      setError(e instanceof Error ? e.message : "Couldn't load alerts.");
    } finally {
      if (mine === seqRef.current) setLoading(false);
    }
  }, []);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefetch = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      void fetchIncidents();
    }, REFETCH_DEBOUNCE_MS);
  }, [fetchIncidents]);
  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

  useEffect(() => {
    setLoading(true);
    void fetchIncidents();
  }, [scope, fetchIncidents]);

  useEffect(() => {
    const socket = getResponderSocket();

    // The alarm itself is owned by lib/alerts (it keeps ringing until the SOS is acknowledged).
    // A new SOS gets the banner + chime only, no toast.
    const onIncidentNew = (newInc: IncidentNewPayload) => {
      setNewAlerts((prev) =>
        prev.some((a) => a.id === newInc.id) ? prev : [...prev, { id: newInc.id, name: newInc.userName }],
      );
      if (scopeRef.current === "open") scheduleRefetch();
    };

    // Patch in place. Refetch (debounced) only for ids we don't have, ids that leave this
    // tab, or a real status change (to pick up acknowledgedAt / responderName). NOTIFIED / NOTE: no fetch.
    const onIncidentUpdate = (u: IncidentUpdatePayload) => {
      // Another responder (or she) handled it: the "new SOS" banner for it goes away.
      if (u.status !== "ACTIVE") setNewAlerts((prev) => (prev.some((a) => a.id === u.id) ? prev.filter((a) => a.id !== u.id) : prev));
      const cur = incidentsRef.current.find((i) => i.id === u.id);
      const belongsHere = scopeRef.current === "open" ? isLive(u.status) : !isLive(u.status);
      if (!cur) {
        if (belongsHere) scheduleRefetch();
        return;
      }
      if (!belongsHere) {
        setIncidents((prev) => prev.filter((i) => i.id !== u.id));
        return;
      }
      if (cur.status === u.status) return;
      setIncidents((prev) =>
        prev.map((i) =>
          i.id === u.id
            ? { ...i, status: u.status, unacknowledgedSeconds: u.status === "ACTIVE" ? i.unacknowledgedSeconds : null }
            : i,
        ),
      );
      scheduleRefetch();
    };

    const onLocation = (loc: LocationPayload) => {
      setIncidents((prev) => {
        if (!loc.userId || !prev.some((inc) => inc.user.id === loc.userId)) return prev;
        return prev.map((inc) => {
          if (inc.user.id === loc.userId) {
            return {
              ...inc,
              lastPosition: {
                lat: loc.lat,
                lng: loc.lng,
                battery: loc.battery ?? inc.lastPosition?.battery ?? null,
                accuracy: loc.accuracy ?? inc.lastPosition?.accuracy ?? null,
                recordedAt: loc.recordedAt,
              },
            };
          }
          return inc;
        });
      });
    };

    socket.on("incident:new", onIncidentNew);
    socket.on("incident:update", onIncidentUpdate);
    socket.on("location", onLocation);
    const offReconnect = onReconnect(socket, () => void fetchIncidents());

    return () => {
      offReconnect();
      socket.off("incident:new", onIncidentNew);
      socket.off("incident:update", onIncidentUpdate);
      socket.off("location", onLocation);
    };
  }, [fetchIncidents, scheduleRefetch]);

  /** A3: inline Acknowledge from the queue (the most time-critical action, no navigation needed). */
  const acknowledge = useCallback(
    async (incident: ResponderIncidentListItem) => {
      try {
        await api(`/responder/incidents/${incident.id}/ack`, { method: "POST" });
        setIncidents((prev) =>
          prev.map((i) =>
            i.id === incident.id
              ? { ...i, status: "ACKNOWLEDGED", unacknowledgedSeconds: null, responderName: userNameRef.current ?? i.responderName }
              : i,
          ),
        );
        setNewAlerts((prev) => prev.filter((a) => a.id !== incident.id));
        toastRef.current.toastSuccess("Acknowledged", `${incident.user.name}'s alert is assigned to you.`);
      } catch (e) {
        if (!isAuthError(e)) {
          toastRef.current.toastError("Couldn't acknowledge", e instanceof Error ? e.message : undefined);
        }
      } finally {
        scheduleRefetch();
      }
    },
    [scheduleRefetch],
  );

  const sorted = useMemo(() => {
    if (scope !== "open") return incidents;
    return [...incidents].sort((a, b) => {
      const s = (SEVERITY[a.status] ?? 9) - (SEVERITY[b.status] ?? 9);
      if (s !== 0) return s;
      return (a.activatedAt ?? a.triggeredAt).localeCompare(b.activatedAt ?? b.triggeredAt);
    });
  }, [incidents, scope]);

  const filtered = useMemo(() => {
    if (!searchQuery.trim()) return sorted;
    const q = searchQuery.toLowerCase().trim();
    return sorted.filter(
      (i) =>
        i.user.name.toLowerCase().includes(q) ||
        (i.user.phone && i.user.phone.includes(q)) ||
        i.status.toLowerCase().includes(q),
    );
  }, [sorted, searchQuery]);

  const counts = useMemo(() => {
    const c = { ACTIVE: 0, ACKNOWLEDGED: 0, EN_ROUTE: 0 };
    for (const i of incidents) if (i.status in c) c[i.status as keyof typeof c]++;
    return c;
  }, [incidents]);

  // Keep the selection only while that row is in view.
  useEffect(() => {
    if (selectedId && !filtered.some((i) => i.id === selectedId)) setSelectedId(null);
  }, [filtered, selectedId]);

  // The Open tab plots every live alert; the Closed tab plots only the selected one (no world view).
  const mapMarkers = useMemo<Marker[]>(() => {
    const source = scope === "open" ? filtered : filtered.filter((i) => i.id === selectedId);
    return source
      .filter((i) => i.lastPosition?.lat != null && i.lastPosition?.lng != null)
      .map((i) => ({
        id: i.id,
        lat: i.lastPosition!.lat,
        lng: i.lastPosition!.lng,
        tone: toneOf(i.status),
        // the pulse only while the SOS is unacknowledged.
        halo: i.status === "ACTIVE",
        label:
          scope === "open"
            ? `${i.user.name}, ${STATUS[i.status]?.label ?? i.status}. Open alert`
            : `${i.user.name}, closed alert. View details`,
        onClick: () => navigate(`/dashboard/incidents/${i.id}`),
      }));
  }, [filtered, navigate, scope, selectedId]);

  // Fit every plotted alert; the selected row is highlighted and flown to by the map itself (`selectedId`).
  const fitKey = useMemo(() => mapMarkers.map((m) => m.id).sort().join(","), [mapMarkers]);
  const firstMarker = mapMarkers[0];
  // The map only reads the initial center; keep the reference stable so the memoised map doesn't re-render.
  const mapCenter = useMemo(
    () => (firstMarker ? { lat: firstMarker.lat, lng: firstMarker.lng } : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [firstMarker?.id],
  );

  const openCount = scope === "open" ? incidents.length : null;
  const firstNew = newAlerts[0];
  const mapEmpty = !loading && !error && scope === "open" && incidents.length === 0;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-bg text-fg">
      <ResponderHeader>
        <StatusCounters counts={counts} visible={scope === "open" && !loading && !error} />
      </ResponderHeader>

      {firstNew && (
        <Banner
          flush
          tone="sos"
          role="alert"
          title={
            newAlerts.length === 1
              ? `${firstNew.name} sent an SOS`
              : `${newAlerts.length} new SOS alerts: ${newAlerts.map((a) => a.name).join(", ")}`
          }
          action={
            <div className="flex items-center gap-1">
              <Link
                to={`/dashboard/incidents/${firstNew.id}`}
                className={buttonClass({ variant: "sos", size: "sm" })}
              >
                {newAlerts.length === 1 ? "Open" : `Open ${firstNew.name.split(" ")[0]}`}
              </Link>
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                aria-label="Dismiss"
                onClick={() => setNewAlerts([])}
                className="text-fg-muted"
              >
                <XIcon size={18} />
              </Button>
            </div>
          }
        />
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Queue */}
        <section
          aria-label="Alerts"
          className="flex max-h-[55%] min-h-0 w-full shrink-0 flex-col border-b border-line bg-bg md:max-h-none md:w-[400px] md:border-r md:border-b-0"
        >
          <div className="flex items-center gap-2 border-b border-line px-4 py-3">
            <div
              role="radiogroup"
              aria-label="Show alerts"
              className="grid shrink-0 grid-cols-2 rounded-sm bg-surface-raised p-0.5"
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  const nextScope = scope === "open" ? "closed" : "open";
                  setScope(nextScope);
                  (e.currentTarget.querySelector(`[data-scope="${nextScope}"]`) as HTMLElement | null)?.focus();
                }
              }}
            >
              {(["open", "closed"] as const).map((s) => (
                <button
                  key={s}
                  role="radio"
                  type="button"
                  data-scope={s}
                  aria-checked={scope === s}
                  tabIndex={scope === s ? 0 : -1}
                  onClick={() => setScope(s)}
                  className={
                    "h-8 min-w-[76px] rounded-[8px] px-3 text-button-sm transition-colors duration-[120ms] max-sm:h-10 " +
                    (scope === s ? "bg-surface-overlay text-fg shadow-overlay" : "text-fg-muted hover:text-fg")
                  }
                >
                  {s === "open" ? "Open" : "Closed"}
                  {s === "open" && openCount != null && !loading && !error && (
                    <span className="nums ml-1.5 text-fg-subtle">{openCount}</span>
                  )}
                </button>
              ))}
            </div>
            <div className="relative min-w-0 flex-1">
              <SearchIcon
                size={16}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-subtle"
              />
              <input
                type="search"
                role="searchbox"
                aria-label="Filter alerts"
                placeholder="Filter alerts"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={
                  "h-9 w-full rounded-sm border border-line bg-surface pr-8 pl-9 text-footnote font-normal text-fg " +
                  "placeholder:text-fg-subtle transition-colors hover:border-line-strong focus-visible:border-accent " +
                  "focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent max-sm:h-10 " +
                  "[&::-webkit-search-cancel-button]:hidden"
                }
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear filter"
                  onClick={() => setSearchQuery("")}
                  className="absolute top-1/2 right-1 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-xs text-fg-subtle hover:text-fg"
                >
                  <XIcon size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {loading && incidents.length === 0 ? (
              <QueueSkeleton />
            ) : error ? (
              <ErrorState
                title="Couldn't load alerts"
                body={`${error} New alerts still ring. Try again to reload the list.`}
                action={
                  <Button variant="outline" size="sm" onClick={() => void fetchIncidents()}>
                    Try again
                  </Button>
                }
              />
            ) : sorted.length === 0 ? (
              scope === "open" ? (
                <EmptyState
                  tone="success"
                  icon={<ShieldCheckIcon size={18} />}
                  title="No open alerts"
                  body="New SOS alerts appear here, with sound."
                />
              ) : (
                <EmptyState
                  icon={<InboxIcon size={18} />}
                  title="No closed alerts yet"
                  body="Resolved and cancelled alerts show up here."
                />
              )
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={<SearchIcon size={18} />}
                title="No matching alerts"
                body={`No alerts match "${searchQuery}".`}
              />
            ) : (
              <ul aria-label={scope === "open" ? "Open alerts" : "Closed alerts"}>
                {filtered.map((incident) => (
                  <li key={incident.id} className="border-b border-line last:border-b-0">
                    <AlertRow
                      incident={incident}
                      fetchedAt={fetchedAt}
                      selected={incident.id === selectedId}
                      onSelect={setSelectedId}
                      noGuardian={noGuardian.has(incident.id) || !!incident.noGuardianReachable}
                      onAcknowledge={acknowledge}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Map */}
        <div className="relative min-h-[240px] flex-1">
          <LiveMap
            center={mapCenter}
            markers={mapMarkers}
            fitTo={mapMarkers}
            fitKey={fitKey}
            selectedId={selectedId}
            theme="dark"
            className="h-full w-full"
          />
          {mapEmpty && (
            <div className="pointer-events-none absolute inset-0 z-[500] grid place-items-center bg-bg/40">
              <p className="hud rounded-pill px-4 py-2 text-subhead text-fg-muted">
                The map is clear. New alerts appear here.
              </p>
            </div>
          )}
          {scope === "closed" && !selectedId && filtered.length > 0 && (
            <div className="pointer-events-none absolute inset-x-0 top-4 z-[500] flex justify-center px-4">
              <p className="hud rounded-pill px-4 py-2 text-subhead text-fg-muted">
                Select a closed alert to see where it ended.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Live counters in the header: dot + Bricolage count + label, one per open status (never colour alone). */
function StatusCounters({
  counts,
  visible,
}: {
  counts: { ACTIVE: number; ACKNOWLEDGED: number; EN_ROUTE: number };
  visible: boolean;
}) {
  if (!visible) return null;
  const items = [
    { key: "ACTIVE", n: counts.ACTIVE, label: "active" },
    { key: "ACKNOWLEDGED", n: counts.ACKNOWLEDGED, label: "acknowledged" },
    { key: "EN_ROUTE", n: counts.EN_ROUTE, label: "en route" },
  ] as const;
  return (
    <ul aria-label="Open alerts by status" aria-live="polite" className="ml-2 flex items-center gap-6 max-md:hidden">
      {items.map((it) => {
        const tone = toneOf(it.key);
        const hot = it.key === "ACTIVE" && it.n > 0;
        return (
          <li key={it.key} aria-label={`${it.n} ${it.label}`} className="flex items-center gap-2">
            <span
              aria-hidden
              className={`h-2 w-2 shrink-0 rounded-full ${it.n > 0 ? TONE_DOT[tone] : "bg-line-strong"}`}
            />
            <span
              aria-hidden
              className={`nums font-display text-[20px] leading-6 font-semibold ${hot ? "text-sos-fg" : it.n > 0 ? "text-fg" : "text-fg-subtle"}`}
            >
              {it.n}
            </span>
            <span aria-hidden className="text-subhead text-fg-muted max-lg:hidden">
              {it.label}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function QueueSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading alerts">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex gap-4 border-b border-line py-4 pr-4 pl-5">
          <div className="min-w-0 flex-1">
            <Skeleton className="h-6 w-36" />
            <Skeleton className="mt-2.5 h-4 w-48" />
            <Skeleton className="mt-3 h-4 w-32" />
          </div>
          <Skeleton className="h-7 w-14" />
        </div>
      ))}
    </div>
  );
}

function statusLine(i: ResponderIncidentListItem): string {
  switch (i.status) {
    case "ACTIVE":
      return "Not acknowledged";
    case "ACKNOWLEDGED":
      return `Acknowledged by ${i.responderName ?? "a responder"}`;
    case "EN_ROUTE":
      return `${i.responderName ?? "A responder"} is on the way`;
    case "RESOLVED":
      return OUTCOME_TEXT[i.outcome ?? ""] ?? "Resolved";
    case "CANCELLED":
      return "Cancelled by her";
    default:
      return STATUS[i.status]?.label ?? i.status;
  }
}

/**
 * Beacon AlertRow. each row owns the 1 s clock its timer needs, so the page and map don't re-render.
 * 3 px status rail · name in Bricolage · status label + sentence · elapsed timer (red when unacked > 60 s) ·
 * battery / fix / source meta. Click selects (the map flies to her); the name opens the alert.
 */
const AlertRow = memo(function AlertRow({
  incident,
  fetchedAt,
  selected,
  onSelect,
  noGuardian,
  onAcknowledge,
}: {
  incident: ResponderIncidentListItem;
  fetchedAt: number;
  selected: boolean;
  onSelect: (id: string | null) => void;
  noGuardian: boolean;
  onAcknowledge: (incident: ResponderIncidentListItem) => Promise<void>;
}) {
  const now = useNow();
  const [acking, setAcking] = useState(false);
  const unackSec =
    incident.unacknowledgedSeconds != null ? incident.unacknowledgedSeconds + Math.floor((now - fetchedAt) / 1000) : null;
  const isActive = incident.status === "ACTIVE";
  const isOverdue = isActive && (unackSec ?? 0) >= URGENT_AFTER_SECONDS;
  const isEscalated = isActive && (unackSec ?? 0) >= ESCALATED_AFTER_SECONDS;
  const closed = !isLive(incident.status) && incident.status !== "PENDING";
  const elapsed = unackSec ?? secondsSince(incident.activatedAt ?? incident.triggeredAt, now);
  const pos = incident.lastPosition;
  const fixAge = pos ? secondsSince(pos.recordedAt, now) : null;
  const href = `/dashboard/incidents/${incident.id}`;
  const tone = toneOf(incident.status);

  return (
    <article
      data-urgency={isEscalated ? "escalated" : isOverdue ? "overdue" : "normal"}
      aria-current={selected || undefined}
      onClick={(e) => {
        // Row click selects; links and buttons inside keep their own behaviour.
        if ((e.target as HTMLElement).closest("a,button")) return;
        onSelect(selected ? null : incident.id);
      }}
      className={
        "relative cursor-pointer py-4 pr-4 pl-5 transition-colors duration-[120ms] " +
        (selected ? "bg-accent-soft" : "bg-surface/0 hover:bg-surface")
      }
    >
      <span aria-hidden className={`absolute inset-y-0 left-0 w-[3px] ${TONE_RAIL[tone]} ${closed ? "opacity-40" : ""}`} />

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="truncate font-display text-title2">
            <Link to={href} className="rounded-xs hover:underline hover:decoration-line-strong hover:underline-offset-4">
              {incident.user.name}
            </Link>
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusLabel status={incident.status} halo={isActive} />
            <span className="text-footnote font-normal text-fg-muted">{statusLine(incident)}</span>
          </div>
        </div>
        <div className="shrink-0 text-right">
          {closed ? (
            <span className="nums text-footnote font-normal text-fg-subtle">
              {incident.resolvedAt ? formatAgo(secondsSince(incident.resolvedAt, now)) : ""}
            </span>
          ) : (
            <>
              <span
                className={`nums block font-display text-timer ${isOverdue ? "text-sos-fg" : "text-fg"}`}
                aria-label={`${formatClock(elapsed)} ${isActive ? "without acknowledgement" : "since the SOS"}`}
              >
                {formatClock(elapsed)}
              </span>
              <span className="text-micro font-medium text-fg-subtle">{isActive ? "waiting" : "since SOS"}</span>
            </>
          )}
        </div>
      </div>

      <p className="nums mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-footnote font-normal text-fg-subtle">
        {pos?.battery != null && (
          <span className={`inline-flex items-center gap-1 ${pos.battery <= 20 ? "text-warning" : ""}`}>
            <BatteryLevelIcon level={pos.battery} size={15} />
            {pos.battery}%
          </span>
        )}
        {closed ? (
          !pos && <span>No location recorded</span>
        ) : (
          <span className={fixAge != null && fixAge > 60 ? "text-warning" : ""}>
            {fixAge != null ? `Fix ${formatAgo(fixAge)}` : "No location yet"}
          </span>
        )}
        <span>From {triggerText(incident.trigger)}</span>
      </p>

      {isEscalated && (
        <p className="mt-2 text-footnote text-sos-fg">Not acknowledged for over 2 min: escalated.</p>
      )}

      {noGuardian && isLive(incident.status) && (
        <p className="mt-2 text-footnote text-warning">
          No guardian could be reached. Call{" "}
          <a href={`tel:${incident.user.phone}`} className="nums underline underline-offset-2">
            {incident.user.phone}
          </a>{" "}
          directly.
        </p>
      )}

      {isActive && (
        <div className="mt-3.5 flex items-center gap-2">
          <Button
            size="sm"
            busy={acking}
            busyLabel="Acknowledging…"
            onClick={async () => {
              setAcking(true);
              await onAcknowledge(incident);
              setAcking(false);
            }}
            className="max-sm:h-11"
          >
            Acknowledge
          </Button>
          <Link to={href} className={buttonClass({ variant: "ghost", size: "sm", className: "max-sm:h-11" })}>
            Open
          </Link>
        </div>
      )}
    </article>
  );
});
