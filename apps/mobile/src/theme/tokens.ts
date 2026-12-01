// Beacon design tokens: the single source for every visual value in the app.
// Every colour, size and radius used by the app is defined here and nowhere else.
// Components read the active palette through `useTheme` (./useTheme.ts). Screens never use raw colours.
import { Easing, type TextStyle } from "react-native";
import { FONT } from "./fonts";

// ───────────────────────────────── Colour ─────────────────────────────────

export type Palette = {
  bg: string;
  surface: string;
  surfaceRaised: string;
  surfaceOverlay: string;
  border: string;
  borderStrong: string;
  /** Press feedback fill on rows / tonal controls (one tone step up). */
  pressed: string;
  text: { primary: string; secondary: string; tertiary: string; inverse: string };
  action: { primary: string; primaryPressed: string };
  accent: string;
  accentSoft: string;
  sos: {
    fill: string;
    pressed: string;
    text: string;
    soft: string;
    /** Beacon glow/rings only. */
    glow: string;
    surface: string;
    textSecondary: string;
    track: string;
  };
  success: { base: string; fill: string; soft: string; glow: string };
  warning: { base: string; soft: string };
  /** Label colour on `sos.fill` / `success.fill`. */
  onFill: string;
  scrim: string;
  mapTrail: string;
  skeleton: string;
  transparent: string;
  /** Alpha of the Beacon radial glow at its centre (dark 0.35 / light 0.22, sos.glow). */
  glowAlpha: number;
};

const WHITE = "#FFFFFF";
const TRANSPARENT = "transparent";

/** SOS-only values: identical in both themes (the SOS place is always the deep red night). */
const SOS_SURFACE = "#3B0B16";
const SOS_TEXT_SECONDARY = "#F7C6CD";
const SOS_TRACK = "rgba(255,255,255,0.18)";
/** Panel on the SOS surface (one tone step up, translucent white). */
const SOS_CARD = "rgba(255,255,255,0.07)";
const SOS_PRESSED = "rgba(255,255,255,0.12)";

export const palettes: Record<"dark" | "light", Palette> = {
  // Night
  dark: {
    bg: "#121A26",
    surface: "#18212F",
    surfaceRaised: "#202B3B",
    surfaceOverlay: "#283547",
    border: "#2B3747",
    borderStrong: "#5E6E85",
    pressed: "#283547",
    text: { primary: "#EEF2F7", secondary: "#A9B4C4", tertiary: "#8390A6", inverse: "#0E1526" },
    action: { primary: "#8FA8FF", primaryPressed: "#7A93F0" },
    accent: "#8FA8FF",
    accentSoft: "#1E2A4D",
    sos: {
      fill: "#E0263F",
      pressed: "#C21C34",
      text: "#FF6F7D",
      soft: "#3A1621",
      glow: "rgba(224,38,63,0.35)",
      surface: SOS_SURFACE,
      textSecondary: SOS_TEXT_SECONDARY,
      track: SOS_TRACK,
    },
    success: { base: "#3DD6B8", fill: "#0A7A67", soft: "#123A36", glow: "rgba(61,214,184,0.30)" },
    warning: { base: "#FFB547", soft: "#3A2E17" },
    onFill: WHITE,
    scrim: "rgba(6,10,16,0.66)",
    mapTrail: "#8FA8FF",
    skeleton: "#202B3B",
    transparent: TRANSPARENT,
    glowAlpha: 0.35,
  },
  // Day
  light: {
    bg: "#F2F4F7",
    surface: "#FFFFFF",
    surfaceRaised: "#E9EDF2",
    surfaceOverlay: "#FFFFFF",
    border: "#DCE2EA",
    borderStrong: "#8391A5",
    pressed: "#E9EDF2",
    text: { primary: "#0F1826", secondary: "#4A5568", tertiary: "#667085", inverse: "#FFFFFF" },
    action: { primary: "#3651D4", primaryPressed: "#2B43B8" },
    accent: "#3651D4",
    accentSoft: "#E7EBFC",
    sos: {
      fill: "#C81830",
      pressed: "#A51227",
      text: "#C81830",
      soft: "#FDE9EC",
      glow: "rgba(200,24,48,0.22)",
      surface: SOS_SURFACE,
      textSecondary: SOS_TEXT_SECONDARY,
      track: SOS_TRACK,
    },
    success: { base: "#0A7A67", fill: "#0A7A67", soft: "#E1F5F0", glow: "rgba(10,122,103,0.20)" },
    warning: { base: "#985800", soft: "#FFF2DC" },
    onFill: WHITE,
    scrim: "rgba(15,24,38,0.40)",
    mapTrail: "#3651D4",
    skeleton: "#E9EDF2",
    transparent: TRANSPARENT,
    glowAlpha: 0.22,
  },
};

/**
 * The SOS place: full-bleed `sos.surface`, always dark. Every component rendered inside
 * `<ThemeScope scheme="sos">` (or `<Screen sos>`) picks these up automatically:
 * primary = white control with deep-red ink ("Cancel, I'm OK"), outline = light outline, text = white.
 * Sheets and dialogs sit on `sos.surface` too (one palette, not two themes).
 */
const sosPalette: Palette = {
  ...palettes.dark,
  bg: SOS_SURFACE,
  surface: SOS_CARD,
  surfaceRaised: SOS_PRESSED,
  surfaceOverlay: SOS_SURFACE,
  border: SOS_TRACK,
  borderStrong: SOS_TEXT_SECONDARY,
  pressed: SOS_PRESSED,
  text: { primary: WHITE, secondary: SOS_TEXT_SECONDARY, tertiary: SOS_TEXT_SECONDARY, inverse: SOS_SURFACE },
  action: { primary: WHITE, primaryPressed: SOS_TEXT_SECONDARY },
  skeleton: SOS_TRACK,
};

export type ThemeName = "dark" | "light" | "sos";
export const allPalettes: Record<ThemeName, Palette> = { ...palettes, sos: sosPalette };

// ───────────────────────────────── Tones (status → colour) ─────────────────────────────────

/**
 * Semantic tones. `sos` = signal red (danger), `accent` = periwinkle (en route, selection), `success` = haven teal
 * (resolved, linked, sharing live), `warning` = lantern amber (acknowledged, offline, problems).
 * Legacy aliases kept for screens: `danger` → sos, `info` → accent, `primary` → accent.
 */
export type ToneName = "sos" | "accent" | "success" | "warning" | "neutral";
export type Tone = ToneName | "danger" | "info" | "primary";

export type ToneColors = {
  /** Icon / dot / one-word colour. */
  fg: string;
  /** Soft fill for status surfaces (never paired with a tinted border). */
  bg: string;
  /** Solid fill (dot, pill for ACTIVE). */
  solid: string;
  /** Label on `solid`. */
  onSolid: string;
};

export const toneAlias: Record<Tone, ToneName> = {
  sos: "sos",
  danger: "sos",
  accent: "accent",
  info: "accent",
  primary: "accent",
  success: "success",
  warning: "warning",
  neutral: "neutral",
};

export function tonesFor(c: Palette): Record<Tone, ToneColors> {
  // On the SOS surface a `sos.fill` dot disappears into the deep red, so dots use the brighter `sos.text`.
  const onSosSurface = c.bg === c.sos.surface;
  const base: Record<ToneName, ToneColors> = {
    sos: { fg: c.sos.text, bg: c.sos.soft, solid: onSosSurface ? c.sos.text : c.sos.fill, onSolid: onSosSurface ? c.text.inverse : c.onFill },
    accent: { fg: c.accent, bg: c.accentSoft, solid: c.accent, onSolid: c.text.inverse },
    success: { fg: c.success.base, bg: c.success.soft, solid: c.success.base, onSolid: c.text.inverse },
    warning: { fg: c.warning.base, bg: c.warning.soft, solid: c.warning.base, onSolid: c.text.inverse },
    neutral: { fg: c.text.tertiary, bg: c.surfaceRaised, solid: c.text.tertiary, onSolid: c.text.inverse },
  };
  return Object.fromEntries((Object.keys(toneAlias) as Tone[]).map((k) => [k, base[toneAlias[k]]])) as Record<Tone, ToneColors>;
}

/** Incident status → tone. One shared map for chips, timeline, markers. */
export type IncidentStatusName = "PENDING" | "ACTIVE" | "ACKNOWLEDGED" | "EN_ROUTE" | "RESOLVED" | "CANCELLED";
export const statusTone: Record<IncidentStatusName, ToneName> = {
  PENDING: "neutral",
  ACTIVE: "sos",
  ACKNOWLEDGED: "warning",
  EN_ROUTE: "accent",
  RESOLVED: "success",
  CANCELLED: "neutral",
};

// ───────────────────────────────── Typography (Bricolage Grotesque + Instrument Sans) ─────────────────────────────────

/**
 * On Android every weight loaded with `useFonts` is its own family, so each token names a concrete family and the
 * Text component leaves `fontWeight` at "normal" (no faux bold). `fontWeight` here is only the system-font fallback,
 * used when the fonts are not loaded yet (2 s splash timeout, see app/_layout.tsx).
 */
type Weight = "400" | "500" | "600" | "700";
export type TypeToken = {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  /** System-font fallback weight (fonts not loaded). */
  fontWeight: Weight;
  letterSpacing: number;
  /** Per-token cap so SOS never breaks at 200 % font scale. */
  maxFontSizeMultiplier: number;
  fontVariant?: TextStyle["fontVariant"];
};

const tk = (
  fontFamily: string,
  fontSize: number,
  lineHeight: number,
  fontWeight: Weight,
  maxFontSizeMultiplier: number,
  tabular = false,
): TypeToken => ({
  fontFamily,
  fontSize,
  lineHeight,
  fontWeight,
  // Display tracking −0.02em at ≥ 28 px; −0.01em for the 22–26 px display sizes; UI face untracked.
  letterSpacing: fontFamily.startsWith("Bricolage") ? Math.round(fontSize * (fontSize >= 28 ? -0.02 : -0.01) * 10) / 10 : 0,
  maxFontSizeMultiplier,
  ...(tabular ? { fontVariant: ["tabular-nums"] as TextStyle["fontVariant"] } : null),
});

const beaconType = {
  display: tk(FONT.display700, 40, 44, "700", 1.3),
  countdown: tk(FONT.display700, 120, 124, "700", 1.2, true),
  title1: tk(FONT.display700, 30, 36, "700", 1.5),
  title2: tk(FONT.display600, 22, 28, "600", 1.6),
  timer: tk(FONT.display600, 26, 30, "600", 1.4, true),
  headline: tk(FONT.ui600, 17, 22, "600", 1.8),
  body: tk(FONT.ui400, 16, 24, "400", 2.0),
  bodyStrong: tk(FONT.ui500, 16, 24, "500", 2.0),
  button: tk(FONT.ui600, 16, 20, "600", 1.6),
  subhead: tk(FONT.ui400, 14, 20, "400", 2.0),
  footnote: tk(FONT.ui500, 13, 18, "500", 2.0),
  /** Section headers: footnote at 600. */
  footnoteStrong: tk(FONT.ui600, 13, 18, "600", 2.0),
  micro: tk(FONT.ui600, 12, 16, "600", 1.6),
  sosLabel: tk(FONT.display700, 44, 48, "700", 1.2),
  sosSub: tk(FONT.ui600, 13, 16, "600", 1.2),
};

export const typography = {
  ...beaconType,
  // Legacy names (pre-overhaul screens). Prefer the Beacon names above.
  /** @deprecated use title1 */ h1: beaconType.title1,
  /** @deprecated use title2 */ h2: beaconType.title2,
  /** @deprecated use headline */ title: beaconType.headline,
  /** @deprecated use subhead */ bodySm: beaconType.subhead,
  /** @deprecated use footnoteStrong */ label: beaconType.footnoteStrong,
  /** @deprecated use footnote */ caption: beaconType.footnote,
  /** @deprecated use sosSub */ sosSubLabel: beaconType.sosSub,
} as const satisfies Record<string, TypeToken>;

export type TypeVariant = keyof typeof typography;
/** Contract name. Same object as `typography`. */
export { typography as type };

// ───────────────────────────────── Space, radius, size, elevation ─────────────────────────────────

/** 4 pt base: 0 · 2 · 4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48 · 64. */
export const space = {
  none: 0,
  hairline: 2,
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  ml: 20,
  lg: 24,
  xl: 32,
  xl2: 40,
  xxl: 48,
  xxxl: 64,
  /** Screen side padding. */
  gutter: 20,
  cardPadding: 16,
  cardPaddingLg: 20,
  /** Between sections. */
  sectionGap: 32,
} as const;

/** Radii by hierarchy (Beacon), not one radius for everything. */
export const radius = {
  xs: 6, // status dots, badges
  sm: 10, // chips, segmented
  control: 14, // buttons, inputs
  md: 20, // panels, cards, banners
  lg: 28, // sheets, SOS blocks
  pill: 999, // status chips, avatars, the SOS button
  /** @deprecated use control */ input: 14,
  /** @deprecated use lg */ xl: 28,
  /** @deprecated use pill */ full: 999,
} as const;

export const size = {
  touchMin: 48,
  buttonHeightSm: 36,
  buttonHeight: 52,
  buttonHeightLg: 56, // SOS-screen action buttons
  buttonHeightXl: 64, // "Cancel, I'm OK"
  iconXs: 16,
  iconSm: 20,
  icon: 24,
  iconLg: 32,
  iconHero: 48,
  /** Onboarding / resolved illustration symbol. */
  iconIllustration: 64,
  /** @deprecated the illustration slot is now a bare 64 dp symbol (iconIllustration). */
  iconCircle: 96,
  sosButton: 220,
  sosTouch: 252,
  sosMin: 168,
  sosRingStroke: 6,
  countdownRing: 232,
  countdownStroke: 6,
  appBar: 56,
  statusBarMin: 56,
  segmented: 48,
  avatar: 40,
  avatarSm: 32,
  avatarLg: 64,
  dot: 8,
  hairline: 1,
  inputHeight: 52,
  progressBar: 4,
  dragTolerance: 32, // SOS hold: finger may drift this far outside the button
  /** Beacon ring multipliers (Beacon). */
  beaconRings: [1.35, 1.7, 2.1] as const,
  beaconRingAlpha: [0.4, 0.22, 0.1] as const,
  beaconStroke: 1.5,
  /** Readable max width for prose blocks. */
  proseMax: 560,
} as const;

/** Night = tone steps only. Day = 1 dp border on panels, shadow on overlays (0 12 32 rgba(15,24,38,.12)). */
export const elevation = {
  overlayLight: {
    shadowColor: "#0F1826",
    shadowOpacity: 0.12,
    shadowRadius: 32,
    shadowOffset: { width: 0, height: 12 },
    elevation: 8,
  },
  toastLight: {
    shadowColor: "#0F1826",
    shadowOpacity: 0.12,
    shadowRadius: 32,
    shadowOffset: { width: 0, height: 12 },
    elevation: 4,
  },
  none: { elevation: 0 },
} as const;

// ───────────────────────────────── Motion ─────────────────────────────────

export const motion = {
  duration: {
    fast: 120,
    base: 220,
    slow: 320,
    /** @deprecated use fast */ micro: 120,
    /** @deprecated use base */ standard: 220,
    /** @deprecated use slow */ emphasis: 320,
  },
  easing: {
    /** cubic-bezier(0.2, 0, 0, 1). */
    standard: Easing.bezier(0.2, 0, 0, 1),
    /** cubic-bezier(0.3, 0, 1, 1). */
    exit: Easing.bezier(0.3, 0, 1, 1),
  },
  sosHoldMs: 1500, // functional, linear, kept with reduced motion
  sosRewindMs: 220,
  sosTicksMs: [500, 1000] as const,
  /** The one perpetual animation: the Beacon pulse (rings 1 → 1.12 and fade, 2400 ms). Off under reduced motion. */
  beaconPulse: { durationMs: 2400, scaleTo: 1.12, opacityTo: 0.45 },
  /**
 * Idle Home pulse runs this many cycles after the screen gains focus, then rests static (a never-ending
 * loop keeps uiautomator / TalkBack tooling from ever reaching idle). An unacknowledged SOS pulses without limit.
 */
  beaconIdleCycles: 4,
  /** @deprecated use beaconPulse */
  sosHalo: { durationMs: 2400, scaleTo: 1.12, opacityFrom: 0.35 },
  pressScale: 0.97,
  pressGuardMs: 500, // buttons ignore presses for this long after a press
  toastMs: 3000,
  holdHintThrottleMs: 10_000,
  skeletonMs: 1000,
  /** @deprecated use beaconPulse.durationMs */
  pulseMs: 2400,
} as const;

/** Vibration pattern for the SOS trigger (ms). */
export const SOS_VIBRATION = [0, 120, 80, 120];

// ───────────────────────────────── Legacy static exports ─────────────────────────────────
const d = palettes.dark;
/** @deprecated use `useTheme.c` (follows the system light/dark theme). Night palette, legacy key names. */
export const colors = {
  bg: d.bg,
  surface: d.surface,
  surfaceRaised: d.surfaceRaised,
  surfaceOverlay: d.surfaceOverlay,
  border: d.border,
  borderStrong: d.borderStrong,
  text: { primary: d.text.primary, secondary: d.text.secondary, tertiary: d.text.tertiary, disabled: d.text.tertiary, inverse: d.text.inverse },
  primary: d.accent,
  primaryPressed: d.action.primaryPressed,
  primarySoft: d.accentSoft,
  onPrimary: d.text.inverse,
  accent: d.accent,
  accentSoft: d.accentSoft,
  danger: { base: d.sos.fill, strong: d.sos.pressed, text: d.sos.text, soft: d.sos.soft, ring: d.sos.track },
  sos: d.sos,
  success: { base: d.success.base, soft: d.success.soft },
  warning: { base: d.warning.base, soft: d.warning.soft },
  info: { base: d.accent, soft: d.accentSoft },
  onFill: d.onFill,
  scrim: d.scrim,
  skeleton: d.skeleton,
  transparent: TRANSPARENT,
} as const;

/** @deprecated use `useTheme.tone(x)`. Night palette. */
export const tones = tonesFor(d);
