import type { CSSProperties, ReactNode } from "react";
import type { Tone } from "./StatusLabel";

/**
 * Beacon, the one decorative device: a core, three concentric rings (1.35 / 1.7 / 2.1×, 40 / 22 / 10 %)
 * and a radial glow. `pulse` only for an unacknowledged SOS (static under reduced motion, see index.css).
 * Map markers draw their own Beacon in the map module; this one is for the login hero, guardian header,
 * end screens and inline status.
 */
export function Beacon({
  tone = "neutral",
  core = 24,
  pulse = false,
  hollow = false,
  glow = true,
  children,
  className = "",
  label,
}: {
  tone?: Tone;
  /** Core diameter in px. The box is 2.1× this. */
  core?: number;
  pulse?: boolean;
  hollow?: boolean;
  glow?: boolean;
  children?: ReactNode;
  className?: string;
  /** Accessible name; without it the Beacon is decorative. */
  label?: string;
}) {
  return (
    <span
      className={`st-beacon ${className}`}
      data-tone={tone}
      data-pulse={pulse || undefined}
      data-hollow={hollow || undefined}
      style={{ "--beacon-core": `${core}px` } as CSSProperties}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {glow ? <i className="st-beacon__glow" /> : <i />}
      <i className="st-beacon__ring" data-r="1" />
      <i className="st-beacon__ring" data-r="2" />
      <i className="st-beacon__ring" data-r="3" />
      <span className="st-beacon__core">{children}</span>
    </span>
  );
}
