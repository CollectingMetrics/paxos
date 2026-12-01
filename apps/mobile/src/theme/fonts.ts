// Font families (Beacon). The files are loaded with `useFonts` in app/_layout.tsx (font sources live there so the
// theme stays free of asset requires). On Android each weight is its own family, so tokens name the exact family.

export const FONT = {
  /** Bricolage Grotesque 700: display, title1, countdown, SOS label. */
  display700: "BricolageGrotesque_700Bold",
  /** Bricolage Grotesque 600: title2, timer. */
  display600: "BricolageGrotesque_600SemiBold",
  ui400: "InstrumentSans_400Regular",
  ui500: "InstrumentSans_500Medium",
  ui600: "InstrumentSans_600SemiBold",
} as const;

let ready = false;

/** True once the Beacon fonts are registered. Before that (or if loading failed) text falls back to the system face. */
export function fontsReady(): boolean {
  return ready;
}

/** Called by the root layout when `useFonts` resolves. */
export function markFontsReady(): void {
  ready = true;
}

/**
 * Font style for a family + fallback weight. Loaded: the exact family at weight "normal" (no faux bold on Android).
 * Not loaded: the system face at the fallback weight, so hierarchy survives a slow or failed font load.
 */
export function fontFace(family: string, fallbackWeight: "400" | "500" | "600" | "700") {
  return ready
    ? ({ fontFamily: family, fontWeight: "normal" } as const)
    : ({ fontFamily: undefined, fontWeight: fallbackWeight } as const);
}
