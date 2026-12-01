import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertCircleIcon, CheckCircleIcon, WarningIcon, XIcon } from "./IconCore";

/**
 * Toasts are only for the result of the responder's OWN action: "Acknowledged", "Note added",
 * "Couldn't resolve". New SOS alerts use the banner + chime, never a toast.
 * Errors are announced assertively (role=alert); everything else politely.
 */
type ToastType = "success" | "error" | "warning" | "info";

interface ToastItem {
  id: number;
  type: ToastType;
  title: string;
  message?: string;
}

interface ToastContextValue {
  toast: (options: { type?: ToastType; title: string; message?: string; duration?: number }) => void;
  success: (title: string, message?: string) => void;
  error: (title: string, message?: string) => void;
  warning: (title: string, message?: string) => void;
  info: (title: string, message?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const ICON: Record<ToastType, ReactNode> = {
  success: <CheckCircleIcon className="text-success" />,
  error: <AlertCircleIcon className="text-sos-fg" />,
  warning: <WarningIcon className="text-warning" />,
  info: <AlertCircleIcon className="text-accent" />,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const remove = useCallback((id: number) => setToasts((prev) => prev.filter((t) => t.id !== id)), []);

  const toast = useCallback<ToastContextValue["toast"]>(
    ({ type = "info", title, message, duration }) => {
      const id = nextId.current++;
      // Max 3 on screen; errors stay a little longer.
      setToasts((prev) => [...prev.slice(-2), { id, type, title, message }]);
      const ms = duration ?? (type === "error" ? 6000 : 3500);
      if (ms > 0) setTimeout(() => remove(id), ms);
    },
    [remove],
  );

  // Stable identities, so pages can list these in effect deps without re-subscribing.
  const value = useMemo<ToastContextValue>(
    () => ({
      toast,
      success: (title, message) => toast({ type: "success", title, message }),
      error: (title, message) => toast({ type: "error", title, message }),
      warning: (title, message) => toast({ type: "warning", title, message }),
      info: (title, message) => toast({ type: "info", title, message }),
    }),
    [toast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* Toasts never sit on Call 112. Phones: top edge (the sticky action bar with Call 112 is at the
 bottom). Desktop: bottom-centre, clear of the header's Call 112 and the map HUD corners. */}
      <div
        data-testid="toast-region"
        className={
          "pointer-events-none fixed inset-x-0 top-[max(8px,env(safe-area-inset-top))] z-[4000] flex flex-col items-center gap-2 px-4 " +
          "md:top-auto md:bottom-6"
        }
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.type === "error" ? "alert" : "status"}
            className={
              "pointer-events-auto flex w-full max-w-sm animate-enter items-start gap-3 rounded-md " +
              "bg-surface-overlay py-3 pr-3 pl-4 text-fg shadow-overlay ring-1 ring-line"
            }
          >
            <span className="mt-0.5 shrink-0">{ICON[t.type]}</span>
            <div className="min-w-0 flex-1">
              <p className="text-subhead font-semibold">{t.title}</p>
              {t.message && <p className="mt-0.5 text-footnote font-normal text-fg-muted">{t.message}</p>}
            </div>
            <button
              type="button"
              onClick={() => remove(t.id)}
              className="-m-1 grid h-8 w-8 shrink-0 place-items-center rounded-sm text-fg-subtle hover:bg-surface-raised hover:text-fg"
              aria-label="Dismiss"
            >
              <XIcon size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}
