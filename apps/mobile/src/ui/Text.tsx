import { Fragment, type ReactNode } from "react";
import { Text as RNText, type TextProps as RNTextProps, type TextStyle, type StyleProp } from "react-native";
import { FONT, fontFace, typography, useTheme, type Palette, type TypeVariant } from "../theme";

/**
 * Semantic text tones. `danger`/`sos` = red text on neutral surfaces, `link`/`accent` = periwinkle.
 * Legacy names kept: `disabled` → tertiary, `info` → accent, `onPrimary` → inverse, `onFill` → white on red/teal fills.
 */
export type TextTone =
  | "primary"
  | "secondary"
  | "tertiary"
  | "inverse"
  | "accent"
  | "link"
  | "sos"
  | "danger"
  | "success"
  | "warning"
  | "disabled"
  | "info"
  | "onPrimary"
  | "onFill";

export const toneColor = (c: Palette, tone: TextTone): string => {
  switch (tone) {
    case "primary":
      return c.text.primary;
    case "secondary":
      return c.text.secondary;
    case "tertiary":
    case "disabled":
      return c.text.tertiary;
    case "inverse":
    case "onPrimary":
      return c.text.inverse;
    case "accent":
    case "link":
    case "info":
      return c.accent;
    case "sos":
    case "danger":
      return c.sos.text;
    case "success":
      return c.success.base;
    case "warning":
      return c.warning.base;
    case "onFill":
      return c.onFill;
  }
};

export type TextProps = RNTextProps & {
  variant?: TypeVariant;
  tone?: TextTone;
  /** Override colour (use a theme token). */
  color?: string;
  align?: TextStyle["textAlign"];
  /** Tabular figures: every time, countdown, distance, count and "8 s ago". */
  tabular?: boolean;
  style?: StyleProp<TextStyle>;
};

/**
 * Themed Beacon text: Bricolage Grotesque for display tokens, Instrument Sans for UI. Each token names its exact
 * family (Android: one family per weight, so no faux bold). Font scaling is on; each variant caps it.
 */
export function Text({ variant = "body", tone = "primary", color, align, tabular, style, maxFontSizeMultiplier, ...rest }: TextProps) {
  const { c } = useTheme();
  const tk = typography[variant];
  return (
    <RNText
      allowFontScaling
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? tk.maxFontSizeMultiplier}
      style={[
        {
          ...fontFace(tk.fontFamily, tk.fontWeight),
          fontSize: tk.fontSize,
          lineHeight: tk.lineHeight,
          letterSpacing: tk.letterSpacing,
          color: color ?? toneColor(c, tone),
          textAlign: align,
          fontVariant: tabular ? ["tabular-nums"] : tk.fontVariant,
        },
        style,
      ]}
      {...rest}
    />
  );
}

/** Splits `**bold**` spans into nested emphasised Text (Instrument Sans 600). `boldColor` tints the spans. */
export function renderBold(source: string, boldColor?: string): ReactNode {
  const parts = source.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  return parts.map((p, i) =>
    p.startsWith("**") && p.endsWith("**") ? (
      <RNText key={i} style={[fontFace(FONT.ui600, "600"), boldColor ? { color: boldColor } : null]}>
        {p.slice(2, -2)}
      </RNText>
    ) : (
      <Fragment key={i}>{p}</Fragment>
    ),
  );
}

/** Text that renders `**bold**` spans from strings.en.ts. */
export function RichText({ children, boldColor, ...props }: Omit<TextProps, "children"> & { children: string; boldColor?: string }) {
  return <Text {...props}>{renderBold(children, boldColor)}</Text>;
}
