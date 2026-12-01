// Theme runtime: follows the system light/dark setting (app.json userInterfaceStyle "automatic").
// SOS screens force the always-dark SOS place with <ThemeScope scheme="sos">.
import { createContext, createElement, useContext, type ReactNode } from "react";
import { StyleSheet, useColorScheme } from "react-native";
import { allPalettes, elevation, tonesFor, type Palette, type ThemeName, type Tone, type ToneColors } from "./tokens";

export type Theme = {
  name: ThemeName;
  /** True for dark and sos. */
  dark: boolean;
  /** The active palette. */
  c: Palette;
  /** Tone colours (accepts legacy aliases danger / info / primary). */
  tone: (t: Tone) => ToneColors;
  /** Status bar content style for this theme. */
  statusBar: "light" | "dark";
  /** Shadow for overlays (light only; dark uses tone steps). */
  overlayShadow: object;
  toastShadow: object;
};

function build(name: ThemeName): Theme {
  const c = allPalettes[name];
  const tones = tonesFor(c);
  const light = name === "light";
  return {
    name,
    dark: !light,
    c,
    tone: (t) => tones[t],
    statusBar: light ? "dark" : "light",
    overlayShadow: light ? elevation.overlayLight : elevation.none,
    toastShadow: light ? elevation.toastLight : elevation.none,
  };
}

export const themes: Record<ThemeName, Theme> = { dark: build("dark"), light: build("light"), sos: build("sos") };

/**
 * Follow the system light/dark setting. Flip to `false` to pin the app to dark (SOS stays the SOS place either way),
 * e.g. if a screen still uses the deprecated static `colors` and would be unreadable on the light theme.
 */
export const THEME_FOLLOWS_SYSTEM = true;

const ThemeContext = createContext<ThemeName | null>(null);

/** Forces a theme for a subtree: "sos" on SOS screens, "light"/"dark" in the gallery. */
export function ThemeScope({ scheme, children }: { scheme: ThemeName; children?: ReactNode }) {
  return createElement(ThemeContext.Provider, { value: scheme }, children);
}

/** The active theme: nearest <ThemeScope>, else the system scheme (dark when unknown). */
export function useTheme(): Theme {
  const forced = useContext(ThemeContext);
  const system = useColorScheme();
  return themes[forced ?? (THEME_FOLLOWS_SYSTEM && system === "light" ? "light" : "dark")];
}

/** Name of the active theme (cheap, for memo keys). */
export function useThemeName(): ThemeName {
  return useTheme().name;
}

/**
 * Themed StyleSheet factory. Styles are created once per theme and cached:
 * const useStyles = makeStyles((t) => ({ card: { backgroundColor: t.c.surface } }));
 * const s = useStyles;
 */
export function makeStyles<T extends StyleSheet.NamedStyles<T>>(factory: (t: Theme) => T): () => T {
  const cache: Partial<Record<ThemeName, T>> = {};
  return function useStyles(): T {
    const t = useTheme();
    return (cache[t.name] ??= StyleSheet.create(factory(t)));
  };
}
