import type { ReactNode } from "react";
import { TONE_SOFT, TONE_TEXT, type Tone } from "./StatusLabel";
import { AlertCircleIcon, CheckCircleIcon, WarningIcon } from "./IconCore";

/**
 * Beacon EmptyState: the icon sits in a quiet, static ring (an echo of the Beacon), a Bricolage title,
 * one sentence, one optional next step. Used everywhere a list, map or page is empty.
 */
export function EmptyState({
  icon,
  title,
  body,
  action,
  tone = "neutral",
  className = "",
}: {
  icon?: ReactNode;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <div className={`flex flex-col items-center justify-center px-6 py-12 text-center ${className}`}>
      {icon && (
        <div className="relative mb-5 grid h-16 w-16 place-items-center" aria-hidden>
          <span className="absolute inset-0 rounded-full border border-line" />
          <span className="absolute inset-2.5 rounded-full border border-line-strong/50" />
          <span className={`relative grid h-9 w-9 place-items-center rounded-full ${TONE_SOFT[tone]} ${TONE_TEXT[tone]}`}>
            {icon}
          </span>
        </div>
      )}
      <p className="font-display text-title2 text-fg">{title}</p>
      {body && <p className="mt-1.5 max-w-xs text-subhead text-fg-muted">{body}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

/** ErrorState: what failed, and the one thing to try. Same anatomy as EmptyState, warning tone (never red). */
export function ErrorState({ title, body, action, className }: { title: string; body?: ReactNode; action?: ReactNode; className?: string }) {
  return <EmptyState tone="warning" icon={<WarningIcon size={18} />} title={title} body={body} action={action} className={className} />;
}

/** Skeleton block (static, no shimmer: stillness). */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`rounded-xs bg-surface-raised ${className}`} />;
}

const BANNER_ICON: Record<Tone, ReactNode> = {
  sos: <AlertCircleIcon />,
  warning: <WarningIcon />,
  accent: <AlertCircleIcon />,
  success: <CheckCircleIcon />,
  neutral: <AlertCircleIcon />,
};

/** Banner (Beacon): soft fill, radius 20, icon + text + trailing action. No border. */
export function Banner({
  tone,
  title,
  children,
  action,
  role,
  className = "",
  flush = false,
}: {
  tone: Tone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  role?: "alert" | "status";
  className?: string;
  /** Full-bleed strip (no radius): only for the page-level SOS banner on the dashboard. */
  flush?: boolean;
}) {
  return (
    <div
      role={role}
      className={`flex items-start gap-3 ${TONE_SOFT[tone]} ${flush ? "px-4 py-3 md:px-6" : "rounded-md p-4"} ${className}`}
    >
      <span className={`mt-0.5 shrink-0 ${TONE_TEXT[tone]}`}>{BANNER_ICON[tone]}</span>
      <div className="min-w-0 flex-1 text-subhead text-fg">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={title ? "mt-0.5 text-fg-muted" : ""}>{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  );
}
