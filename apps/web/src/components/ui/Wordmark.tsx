/**
 * The SafeTrack mark: a small Beacon (red core, two rings), same drawing as public/favicon.svg.
 * Colours come from tokens (fill-sos / stroke-sos), never raw hex.
 */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <circle cx="16" cy="16" r="14.5" fill="none" className="stroke-sos" strokeOpacity={0.28} strokeWidth={1.5} />
      <circle cx="16" cy="16" r="10" fill="none" className="stroke-sos" strokeOpacity={0.55} strokeWidth={1.75} />
      <circle cx="16" cy="16" r="5.5" className="fill-sos" />
    </svg>
  );
}

export function Wordmark({ suffix }: { suffix?: string }) {
  return (
    <span className="flex items-center gap-2">
      <Mark />
      <span className="font-display text-[20px] leading-6 font-bold tracking-[-0.02em] text-fg">SafeTrack</span>
      {suffix && (
        <span className="ml-1 hidden border-l border-line pl-3 text-subhead text-fg-subtle sm:inline">{suffix}</span>
      )}
    </span>
  );
}
