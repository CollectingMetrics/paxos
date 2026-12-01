import { useEffect, useId, useRef, type ReactNode } from "react";
import { XIcon } from "./Icons";
import { Button } from "./Button";

/**
 * A native <dialog> opened with showModal. The browser makes everything behind it inert (a real
 * focus trap), Esc closes it, and focus returns to whatever opened it. Initial focus goes to the element
 * marked `data-autofocus` (or the first control).
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  className = "",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      const target = dialog.querySelector<HTMLElement>("[data-autofocus]");
      target?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Restore focus whenever it closes (Esc, backdrop, a button, or unmount).
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const onNativeClose = () => {
      returnTo.current?.focus?.();
      returnTo.current = null;
    };
    dialog.addEventListener("close", onNativeClose);
    return () => dialog.removeEventListener("close", onNativeClose);
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        // Esc: let React state drive closing so `open` stays the source of truth.
        e.preventDefault();
        onCloseRef.current();
      }}
      onClick={(e) => {
        // A click on the <dialog> box itself (not its content) is a click on the backdrop.
        if (e.target === ref.current) onCloseRef.current();
      }}
      className={
        "m-auto w-[calc(100%-32px)] max-w-lg rounded-lg border border-line bg-surface-overlay p-0 text-fg shadow-overlay " +
        "open:animate-enter backdrop:bg-scrim " +
        className
      }
    >
      <div className="p-6">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h2 id={titleId} className="font-display text-title2 text-fg">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-1 text-subhead text-fg-muted">
                {description}
              </p>
            )}
          </div>
          <Button variant="ghost" size="sm" iconOnly aria-label="Close" className="-mt-1 -mr-2 text-fg-muted" onClick={() => onCloseRef.current()}>
            <XIcon size={18} />
          </Button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/**
 * Radio cards: native radio inputs, so arrow keys move the selection and screen readers announce
 * "radio, 1 of 4". `value` may be null (nothing preselected, the choice must be deliberate).
 * Initial dialog focus goes to the checked option, or to the first option without checking it.
 */
export function RadioCards<T extends string>({
  name,
  legend,
  value,
  onChange,
  options,
}: {
  name: string;
  legend: string;
  value: T | null;
  onChange: (v: T) => void;
  options: { value: T; label: string; description: string; icon?: ReactNode }[];
}) {
  const legendId = useId();
  return (
    <fieldset role="radiogroup" aria-labelledby={legendId} className="mx-0 mt-0 min-w-0 border-0 p-0">
      <legend id={legendId} className="mb-2 text-footnote text-fg-muted">
        {legend}
      </legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((opt, idx) => {
          const checked = opt.value === value;
          const autofocus = value == null ? idx === 0 : checked;
          return (
            <label
              key={opt.value}
              className={
                "relative flex cursor-pointer gap-3 rounded-md border p-4 transition-colors duration-[120ms] " +
                "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent " +
                (checked ? "border-accent bg-accent-soft" : "border-line bg-surface hover:border-line-strong")
              }
            >
              <input
                type="radio"
                name={name}
                value={opt.value}
                checked={checked}
                onChange={() => onChange(opt.value)}
                data-autofocus={autofocus ? "" : undefined}
                className="peer sr-only"
              />
              <span
                aria-hidden
                className={
                  "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 " +
                  (checked ? "border-accent" : "border-line-strong")
                }
              >
                {checked && <span className="h-2.5 w-2.5 rounded-full bg-accent" />}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-subhead font-semibold text-fg">
                  {opt.label}
                  {opt.icon}
                </span>
                <span className="mt-0.5 block text-footnote font-normal text-fg-muted">{opt.description}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
