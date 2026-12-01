import type { ReactNode } from "react";

/**
 * Map bottom sheet (Beacon Sheet, on the HUD surface: overlay 88 % + 12 px blur).
 * Phone: docked to the bottom edge of the map, radius 28 on top, capped at 45 % of the map's height.
 * ≥ md: a floating 400 px card at the bottom-left of the map.
 * The parent must be `position: relative` and be the map's box.
 */
export function Sheet({
  children,
  label,
  className = "",
}: {
  children: ReactNode;
  /** Accessible name of the region. */
  label: string;
  className?: string;
}) {
  return (
    <section
      aria-label={label}
      className={
        "hud absolute inset-x-0 bottom-0 z-[1000] max-h-[45%] animate-sheet overflow-y-auto overscroll-contain " +
        "rounded-t-lg border-b-0 pb-[max(16px,env(safe-area-inset-bottom))] text-fg " +
        "md:inset-x-auto md:bottom-6 md:left-6 md:max-h-[calc(100%-48px)] md:w-[400px] md:rounded-lg md:border-b md:pb-5 " +
        className
      }
    >
      <div aria-hidden className="mx-auto mt-2 mb-1 h-1 w-9 rounded-pill bg-line-strong md:hidden" />
      {children}
    </section>
  );
}
