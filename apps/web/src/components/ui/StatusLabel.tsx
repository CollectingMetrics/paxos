import type { IncidentStatus } from "../../lib/types";

/**
 * the ONE status → tone map. Chips, map markers, counts and the timeline all read it,
 * so EN_ROUTE can never be violet in one place and blue in another again.
 */
export type Tone = "sos" | "warning" | "accent" | "success" | "neutral";

export const STATUS: Record<IncidentStatus, { label: string; tone: Tone }> = {
  PENDING: { label: "Starting", tone: "neutral" },
  ACTIVE: { label: "Active", tone: "sos" },
  ACKNOWLEDGED: { label: "Acknowledged", tone: "warning" },
  EN_ROUTE: { label: "En route", tone: "accent" },
  RESOLVED: { label: "Resolved", tone: "success" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

/** Text colour per tone (for icons and short labels on neutral surfaces). */
export const TONE_TEXT: Record<Tone, string> = {
  sos: "text-sos-fg",
  warning: "text-warning",
  accent: "text-accent",
  success: "text-success",
  neutral: "text-fg-subtle",
};

/** Dot fill per tone. */
export const TONE_DOT: Record<Tone, string> = {
  sos: "bg-sos",
  warning: "bg-warning",
  accent: "bg-accent",
  success: "bg-success",
  neutral: "bg-fg-subtle",
};

/** Soft surface per tone (banners). No tinted borders, ever. */
export const TONE_SOFT: Record<Tone, string> = {
  sos: "bg-sos-soft",
  warning: "bg-warning-soft",
  accent: "bg-accent-soft",
  success: "bg-success-soft",
  neutral: "bg-surface-raised",
};

/** Map marker class (index.css.st-pin--*). */
export const toneOf = (status: IncidentStatus): Tone => STATUS[status]?.tone ?? "neutral";

/** 3 px status rail per tone (AlertRow, Stepper). */
export const TONE_RAIL: Record<Tone, string> = {
  sos: "bg-sos",
  warning: "bg-warning",
  accent: "bg-accent",
  success: "bg-success",
  neutral: "bg-line-strong",
};

/**
 * Beacon StatusLabel: 8 px dot + micro label in the tone colour. ACTIVE sits in a `sos.soft` pill.
 * `halo` adds the unacknowledged-SOS pulse ring to the dot (the one perpetual animation).
 */
export function StatusLabel({
  status,
  halo = false,
  className = "",
}: {
  status: IncidentStatus;
  halo?: boolean;
  className?: string;
}) {
  const s = STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  if (status === "ACTIVE") {
    return (
      <span
        className={`inline-flex h-6 items-center gap-1.5 rounded-pill bg-sos-soft px-2.5 text-micro text-sos-fg ${className}`}
      >
        <span aria-hidden className={`h-2 w-2 rounded-full bg-sos text-sos ${halo ? "st-halo-dot" : ""}`} />
        {s.label}
      </span>
    );
  }
  return (
    <span className={`inline-flex h-6 items-center gap-1.5 text-micro ${TONE_TEXT[s.tone]} ${className}`}>
      <span aria-hidden className={`h-2 w-2 rounded-full ${TONE_DOT[s.tone]}`} />
      {s.label}
    </span>
  );
}
