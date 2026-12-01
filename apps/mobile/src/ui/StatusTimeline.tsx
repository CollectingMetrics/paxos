import { View } from "react-native";
import { formatTime, t, type StringKey } from "../i18n";
import { makeStyles, radius, size, space, statusTone, useTheme, type Tone } from "../theme";
import { StatusDot } from "./Chips";
import { Icon } from "./Icon";
import { Text } from "./Text";

/** Mirrors IncidentStatus in CONTRACTS (structurally compatible with src/api/types). */
export type TimelineIncidentStatus = "PENDING" | "ACTIVE" | "ACKNOWLEDGED" | "EN_ROUTE" | "RESOLVED" | "CANCELLED";
/** Subset of IncidentEventDTO the timeline needs. `type`: CREATED ACTIVATED ACKNOWLEDGED EN_ROUTE NOTE RESOLVED … */
export type TimelineEvent = { id?: string | number; type: string; at: string | number | Date; note?: string | null };

type StepKey = "sent" | "acknowledged" | "enRoute" | "resolved";
const STEPS: { key: StepKey; label: StringKey; events: string[] }[] = [
  { key: "sent", label: "sos.timeline.sent", events: ["ACTIVATED"] },
  { key: "acknowledged", label: "sos.timeline.acknowledged", events: ["ACKNOWLEDGED"] },
  { key: "enRoute", label: "sos.timeline.enRoute", events: ["EN_ROUTE"] },
  { key: "resolved", label: "sos.timeline.resolved", events: ["RESOLVED", "CANCELLED"] },
];

const OPEN: readonly TimelineIncidentStatus[] = ["PENDING", "ACTIVE", "ACKNOWLEDGED", "EN_ROUTE"];
const ms = (d: string | number | Date) => (d instanceof Date ? d.getTime() : typeof d === "number" ? d : Date.parse(d));

/**
 * Which steps really happened. A step is done only when an IncidentEvent backs it, or the
 * server's *current* status is that step (ACKNOWLEDGED / EN_ROUTE). A RESOLVED status never implies an ack or en route.
 */
export function reachedSteps(status: TimelineIncidentStatus, events: readonly TimelineEvent[]): Record<StepKey, number | null | false> {
  const at = (types: string[]) => {
    const ev = events.find((e) => types.includes(e.type));
    return ev ? ms(ev.at) : null;
  };
  const sentAt = at(["ACTIVATED"]);
  const ackAt = at(["ACKNOWLEDGED"]);
  const enRouteAt = at(["EN_ROUTE"]);
  const endAt = at(["RESOLVED", "CANCELLED"]);
  const open = OPEN.includes(status);
  // false = not reached; null = reached, time unknown; number = reached at.
  const pick = (time: number | null, implied: boolean) => (time !== null ? time : implied ? null : false);
  return {
    sent: pick(sentAt, (open && status !== "PENDING") || ackAt !== null || enRouteAt !== null),
    acknowledged: pick(ackAt, status === "ACKNOWLEDGED"),
    enRoute: pick(enRouteAt, status === "EN_ROUTE"),
    resolved: pick(endAt, status === "RESOLVED" || status === "CANCELLED"),
  };
}

export type StatusTimelineProps = {
  status: TimelineIncidentStatus;
  events: readonly TimelineEvent[];
  /** Read-only summary (resolved screen): no pulse, no future steps. */
  compact?: boolean;
  /** Label of the closing step, e.g. "You marked yourself safe". Default "Resolved" / "Cancelled". */
  endLabel?: string;
};

type Row = { key: string; label: string; state: "done" | "current" | "future"; time: number | null };

/**
 * Stepper rail (Beacon): Alert sent → Responder acknowledged → Help on the way → Resolved.
 * Only real steps are ticked. The next step is shown in the status tone with "Waiting…" (subhead, never the done
 * weight). Skipped steps are hidden, later ones are hollow. Works on the normal theme and on the SOS surface.
 */
export function StatusTimeline({ status, events, compact, endLabel }: StatusTimelineProps) {
  const th = useTheme();
  const s = useStyles();
  const reached = reachedSteps(status, events);
  const open = OPEN.includes(status);
  const curTone: Tone = statusTone[status === "PENDING" ? "ACTIVE" : status];

  const rows: Row[] = [];
  const lastDone = STEPS.reduce((acc, st, i) => (reached[st.key] !== false ? i : acc), -1);
  STEPS.forEach((st, i) => {
    const r = reached[st.key];
    const label =
      st.key === "resolved"
        ? (endLabel ?? t(status === "CANCELLED" ? "sos.timeline.cancelled" : "sos.timeline.resolved"))
        : t(st.label);
    if (r !== false) rows.push({ key: st.key, label, state: "done", time: r });
    else if (open && i === lastDone + 1) rows.push({ key: st.key, label, state: "current", time: null });
    else if (open && !compact && i > lastDone + 1) rows.push({ key: st.key, label, state: "future", time: null });
  });

  const notes = events.filter((e) => e.type === "NOTE" && e.note);
  // Attach each note to the last done row that had started by then.
  const notesFor = (row: Row) =>
    notes.filter((n) => {
      const nAt = ms(n.at);
      const owner = [...rows].reverse().find((r) => r.state === "done" && (r.time === null || r.time <= nAt));
      return owner?.key === row.key;
    });

  return (
    <View style={s.list} accessibilityLiveRegion="polite">
      {rows.map((row, i) => {
        const last = i === rows.length - 1;
        const a11y =
          row.state === "done"
            ? t("a11y.timelineDone", { label: row.label, time: row.time ? formatTime(row.time) : "" })
            : row.state === "current"
              ? t("a11y.timelineCurrent", { label: row.label })
              : t("a11y.timelinePending", { label: row.label });
        return (
          <View key={row.key} style={s.row} accessible accessibilityLabel={a11y}>
            <View style={s.rail}>
              <View style={s.markerBox}>
                {row.state === "done" ? (
                  <View style={[s.doneDot, { backgroundColor: th.c.text.primary }]}>
                    <Icon name="check" size={size.iconXs - 2} color={th.c.bg} />
                  </View>
                ) : row.state === "current" ? (
                  <StatusDot tone={curTone} pulse={!compact && status === "ACTIVE"} />
                ) : (
                  <View style={s.hollow} />
                )}
              </View>
              {!last ? <View style={[s.line, { backgroundColor: row.state === "done" ? th.c.borderStrong : th.c.border }]} /> : null}
            </View>
            <View style={s.body}>
              <View style={s.titleRow}>
                {row.state === "done" ? (
                  <Text variant="headline" style={s.flex}>
                    {row.label}
                  </Text>
                ) : row.state === "current" ? (
                  <Text variant="subhead" color={th.tone(curTone).fg} style={s.flex}>
                    {t("sos.timeline.waitingFor", { label: row.label })}
                  </Text>
                ) : (
                  <Text variant="subhead" tone="tertiary" style={s.flex}>
                    {row.label}
                  </Text>
                )}
                {row.state === "done" && row.time ? (
                  <Text variant="footnote" tone="secondary" tabular>
                    {formatTime(row.time)}
                  </Text>
                ) : null}
              </View>
              {notesFor(row).map((n, k) => (
                <View key={String(n.id ?? k)} style={s.note}>
                  <Text variant="subhead" tone="secondary" style={s.flex}>
                    {t("sos.timeline.note", { note: n.note ?? "" })}
                  </Text>
                  <Text variant="footnote" tone="tertiary" tabular>
                    {formatTime(ms(n.at))}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const useStyles = makeStyles((th) => ({
  flex: { flex: 1 },
  list: { gap: 0 },
  row: { flexDirection: "row", gap: space.sm, minHeight: size.touchMin },
  rail: { width: size.icon, alignItems: "center" },
  markerBox: { width: size.icon, height: size.icon, alignItems: "center", justifyContent: "center" },
  doneDot: { width: size.iconSm - 2, height: size.iconSm - 2, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  hollow: { width: space.sm, height: space.sm, borderRadius: radius.pill, borderWidth: space.hairline, borderColor: th.c.borderStrong },
  line: { flex: 1, width: space.hairline, marginVertical: space.xxs, borderRadius: radius.pill },
  body: { flex: 1, paddingBottom: space.md, gap: space.xxs, paddingTop: space.hairline / 2 },
  titleRow: { flexDirection: "row", alignItems: "baseline", gap: space.sm },
  note: { flexDirection: "row", alignItems: "baseline", gap: space.sm, marginTop: space.xxs },
}));
