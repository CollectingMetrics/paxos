import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import type { ComponentProps } from "react";
import { size as sz, useTheme } from "../theme";

export type IconName = ComponentProps<typeof MaterialCommunityIcons>["name"];

export type IconProps = {
  name: IconName;
  size?: number;
  color?: string;
  /**
 * Icons render in the OUTLINE style by default (one consistent style). When a glyph has an
 * `-outline` sibling it is used automatically. Pass `filled` only for active / critical states.
 */
  filled?: boolean;
};

const glyphs: Record<string, number> | undefined = (MaterialCommunityIcons as unknown as { glyphMap?: Record<string, number> }).glyphMap;

/** Stroke-only glyphs: their "-outline" sibling is a doubled-stroke variant, not the outline style. */
const STROKE_ONLY = /^(close|check|plus|minus|menu|magnify|refresh)$|^(arrow|chevron|dots)-/;

/** Resolves the outline variant of a glyph when one exists ("check-circle" → "check-circle-outline"). */
export function outlineName(name: IconName): IconName {
  if (!glyphs || name.endsWith("-outline") || STROKE_ONLY.test(name)) return name;
  const o = `${name}-outline`;
  return (o in glyphs ? o : name) as IconName;
}

/** One icon set, outline by default, sizes 16/20/24/32/48 only. Decorative: hidden from TalkBack. */
export function Icon({ name, size = sz.icon, color, filled = false }: IconProps) {
  const { c } = useTheme();
  return (
    <MaterialCommunityIcons
      name={filled ? name : outlineName(name)}
      size={size}
      color={color ?? c.text.primary}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      allowFontScaling={false}
    />
  );
}

/** MDI has no Telegram brand glyph; a paper plane stands in. Say "via Telegram" once in a header, not per row. */
export const TELEGRAM_ICON: IconName = "send";
