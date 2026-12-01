import { forwardRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Link, type LinkProps } from "react-router";

/**
 * Beacon Button. Radius `control` 14 (pills are for status chips and the map HUD only).
 * primary = periwinkle fill + ink label · tonal = surfaceRaised · outline = 1 px borderStrong ·
 * sos = red fill (Call 112, destructive confirm) · ghost / text = accent label, no fill.
 * Sizes (web): sm 36 · md 44 · lg 56. Disabled = 40 % of the same variant.
 */
export type ButtonVariant = "primary" | "tonal" | "outline" | "sos" | "ghost" | "text";
export type ButtonSize = "sm" | "md" | "lg";

const BASE =
  "inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-control font-sans " +
  "transition-[background-color,color,transform] duration-[120ms] ease-standard active:scale-[0.97] " +
  "disabled:pointer-events-none disabled:opacity-40 aria-disabled:pointer-events-none aria-disabled:opacity-40";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-primary text-fg-on-primary hover:bg-primary-pressed active:bg-primary-pressed",
  tonal: "bg-surface-raised text-fg hover:bg-line active:bg-line",
  outline: "border border-line-strong text-fg hover:bg-surface-raised active:bg-surface-raised",
  sos: "bg-sos text-on-fill hover:bg-sos-pressed active:bg-sos-pressed",
  ghost: "text-accent hover:bg-accent-soft active:bg-accent-soft",
  text: "text-accent hover:bg-accent-soft active:bg-accent-soft",
};

const SIZE: Record<ButtonSize, string> = {
  sm: "h-9 px-3.5 text-button-sm",
  md: "h-11 px-5 text-button",
  lg: "h-14 px-6 text-button",
};
const ICON_ONLY: Record<ButtonSize, string> = {
  sm: "h-9 w-9 px-0",
  md: "h-11 w-11 px-0",
  lg: "h-14 w-14 px-0",
};

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Stretch to the container width. */
  block?: boolean;
  /** Square/circular icon-only button: give it an aria-label. */
  iconOnly?: boolean;
  className?: string;
}

export function buttonClass({ variant = "primary", size = "md", block, iconOnly, className }: ButtonStyleOptions = {}) {
  return [BASE, VARIANT[variant], iconOnly ? ICON_ONLY[size] : SIZE[size], block ? "w-full" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");
}

type ButtonProps = ButtonStyleOptions &
  ButtonHTMLAttributes<HTMLButtonElement> & {
    /** Shows a quiet "busy" state: disables the button and swaps the label. */
    busy?: boolean;
    busyLabel?: ReactNode;
  };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, block, iconOnly, className, busy, busyLabel, children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={buttonClass({ variant, size, block, iconOnly, className })}
      {...rest}
    >
      {busy && busyLabel ? busyLabel : children}
    </button>
  );
});

/** An external / tel: link styled as a button. */
export function ButtonAnchor({
  variant,
  size,
  block,
  iconOnly,
  className,
  ...rest
}: ButtonStyleOptions & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a className={buttonClass({ variant, size, block, iconOnly, className })} {...rest} />;
}

/** An in-app route link styled as a button. */
export function ButtonLink({ variant, size, block, iconOnly, className, ...rest }: ButtonStyleOptions & LinkProps) {
  return <Link className={buttonClass({ variant, size, block, iconOnly, className })} {...rest} />;
}
