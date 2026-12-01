import { CheckIcon } from "./Icons";
import { TONE_DOT, TONE_TEXT, type Tone } from "./StatusLabel";

export interface Step {
  key: string;
  label: string;
  tone: Tone;
  state: "done" | "current" | "todo";
  /** Secondary line under the label (a time, or the outcome). */
  detail?: string;
  /** Full timestamp for the title tooltip. */
  title?: string;
}

/**
 * Beacon Stepper (incident lifecycle). A genuine sequence, so numbers are appropriate for steps not reached.
 * Done = small check in its tone; current = filled tone dot with a soft ring; todo = numbered hollow circle.
 */
export function Stepper({ steps, label }: { steps: Step[]; label: string }) {
  return (
    <ol aria-label={label} className="grid" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        const reached = s.state !== "todo";
        const nextReached = !last && steps[i + 1]!.state !== "todo";
        return (
          <li key={s.key} className="relative min-w-0 pr-2" aria-current={s.state === "current" ? "step" : undefined}>
            {!last && (
              <span
                aria-hidden
                className={`absolute top-[11px] right-0 left-7 h-px ${nextReached ? "bg-line-strong" : "bg-line"}`}
              />
            )}
            <span aria-hidden className="relative grid h-6 w-6 place-items-center">
              {s.state === "done" ? (
                <span className={`grid h-6 w-6 place-items-center rounded-full bg-surface-raised ${TONE_TEXT[s.tone]}`}>
                  <CheckIcon size={14} strokeWidth={2.25} />
                </span>
              ) : s.state === "current" ? (
                <span className={`grid h-6 w-6 place-items-center rounded-full ring-4 ring-surface-raised ${TONE_DOT[s.tone]}`}>
                  <span className="h-2 w-2 rounded-full bg-bg" />
                </span>
              ) : (
                <span className="nums grid h-6 w-6 place-items-center rounded-full border border-line-strong text-micro text-fg-subtle">
                  {i + 1}
                </span>
              )}
            </span>
            <p
              className={`mt-2 text-micro leading-tight break-words sm:truncate sm:text-footnote ${
                s.state === "current" ? `font-semibold ${TONE_TEXT[s.tone]}` : reached ? "text-fg" : "text-fg-subtle"
              }`}
            >
              <span className="sr-only">{s.state === "done" ? "Done: " : s.state === "current" ? "Now: " : "Next: "}</span>
              {s.label}
            </p>
            {s.detail && (
              <p className="nums truncate text-footnote font-normal text-fg-subtle" title={s.title}>
                {s.detail}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
