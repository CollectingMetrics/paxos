// The Beacon map marker: core dot + three concentric rings (1.35 / 1.7 / 2.1× the core,
// 40 / 22 / 10 % alpha) + a soft radial glow, toned by incident status (status map). Rendered as plain
// DOM because MapLibre markers are DOM elements; styles live in map.css (`.st-mk*`).
//
// MapLibre positions the marker ROOT with `position:absolute` + translate. Nothing here (or in
// map.css) may set `position` on the root; everything positioned lives inside `.st-marker__body`.
import type { Tone } from "../ui/StatusLabel";

export interface BeaconSpec {
  tone?: Tone;
  /** Pulse the rings: only for an ACTIVE, unacknowledged SOS. Off under prefers-reduced-motion (CSS). */
  pulse?: boolean;
  kind?: "live" | "start";
  stale?: boolean;
  selected?: boolean;
  label?: string;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Inner HTML of a marker root. Pure string, so callers can skip DOM writes when nothing changed. */
export function beaconHtml(spec: BeaconSpec): string {
  const tone = spec.tone ?? "neutral";
  const kind = spec.kind ?? "live";
  const cls = [
    "st-mk",
    `st-mk--${tone}`,
    kind === "start" ? "st-mk--start" : "",
    spec.stale ? "st-mk--stale" : "",
    spec.pulse && kind === "live" && !spec.stale ? "st-mk--pulse" : "",
    spec.selected ? "st-mk--selected" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const decor =
    kind === "start"
      ? ""
      : '<span class="st-mk__glow"></span>' +
        '<span class="st-mk__ring st-mk__ring--1"></span>' +
        '<span class="st-mk__ring st-mk__ring--2"></span>' +
        '<span class="st-mk__ring st-mk__ring--3"></span>';
  const tip = spec.label ? `<span class="st-tooltip" aria-hidden="true">${escapeHtml(spec.label)}</span>` : "";
  return `<span class="st-marker__body"><span class="${cls}" aria-hidden="true">${decor}<span class="st-mk__core"></span></span>${tip}</span>`;
}
