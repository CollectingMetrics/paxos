import { useCallback, useRef } from "react";
import { ActivityIndicator, Animated, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { motion, radius, size, space, useReducedMotion, useTheme, type Palette } from "../theme";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

/**
 * Beacon variants, radius `control` 14:
 * - `primary` periwinkle fill (white control with deep-red ink on the SOS place). One per screen.
 * - `tonal` `surfaceRaised` fill.
 * - `outline` 1 dp `borderStrong`.
 * - `sos` signal-red fill. Only SOS, Call 112 and destructive confirms.
 * - `sosOutline` red outline + red label ("Call 112" on Home, "End SOS" in the SOS sheet).
 * - `sosSoft` `sos.soft` tint + red label: Home "Call 112", visibly below the solid SOS core.
 * - `text` accent label, no container.
 * - `dangerText` red label, no container.
 * Legacy aliases: `secondary` → tonal, `danger` → sos, `neutralOutline` → outline, `dangerOutline` → sosOutline.
 */
export type ButtonVariant =
  | "primary"
  | "tonal"
  | "outline"
  | "sos"
  | "sosOutline"
  | "sosSoft"
  | "text"
  | "dangerText"
  | "secondary"
  | "danger"
  | "neutralOutline"
  | "dangerOutline";
export type ButtonSize = "sm" | "md" | "lg" | "xl";

export type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  /** sm 36 dp · md 52 dp · lg 56 dp (SOS screens) · xl 64 dp ("Cancel, I'm OK"). Text buttons keep a 48 dp target. */
  size?: ButtonSize;
  /** Shows a spinner and ignores presses. */
  loading?: boolean;
  /** Label while loading, e.g. "Creating account…". Defaults to `label`. */
  loadingLabel?: string;
  disabled?: boolean;
  icon?: IconName;
  fullWidth?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

type Look = { bg: string; bgPressed: string; fg: string; border?: string; text?: boolean };

function lookFor(variant: ButtonVariant, c: Palette): Look {
  switch (variant) {
    case "primary":
      return { bg: c.action.primary, bgPressed: c.action.primaryPressed, fg: c.text.inverse };
    case "tonal":
    case "secondary":
      return { bg: c.surfaceRaised, bgPressed: c.pressed, fg: c.text.primary };
    case "outline":
    case "neutralOutline":
      return { bg: c.transparent, bgPressed: c.pressed, fg: c.text.primary, border: c.borderStrong };
    case "sosOutline":
    case "dangerOutline":
      return { bg: c.transparent, bgPressed: c.sos.soft, fg: c.sos.text, border: c.sos.text };
    case "sosSoft":
      return { bg: c.sos.soft, bgPressed: c.pressed, fg: c.sos.text };
    case "sos":
    case "danger":
      return { bg: c.sos.fill, bgPressed: c.sos.pressed, fg: c.onFill };
    case "text":
      return { bg: c.transparent, bgPressed: c.pressed, fg: c.accent, text: true };
    case "dangerText":
      return { bg: c.transparent, bgPressed: c.pressed, fg: c.sos.text, text: true };
  }
}

const heights: Record<ButtonSize, number> = { sm: size.buttonHeightSm, md: size.buttonHeight, lg: size.buttonHeightLg, xl: size.buttonHeightXl };

/** Ignores presses while `busy` and for `motion.pressGuardMs` after each press. */
export function usePressGuard(onPress: () => void, busy: boolean) {
  const last = useRef(0);
  return useCallback(() => {
    const now = Date.now();
    if (busy || now - last.current < motion.pressGuardMs) return;
    last.current = now;
    onPress();
  }, [onPress, busy]);
}

/** Press feedback: scale 0.97 over 120 ms on the native driver; off with reduced motion. */
export function usePressScale() {
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const to = (v: number) => {
    if (reduced) return;
    Animated.timing(scale, { toValue: v, duration: motion.duration.fast, easing: motion.easing.standard, useNativeDriver: true }).start();
  };
  return { scale, onPressIn: () => to(motion.pressScale), onPressOut: () => to(1) };
}

/** Control button (radius 14). Prefer the named variants below. Parents decide alignment (alignSelf "auto",. */
export function Button({
  label,
  onPress,
  variant = "primary",
  size: sizeKey = "md",
  loading = false,
  loadingLabel,
  disabled = false,
  icon,
  fullWidth = false,
  accessibilityLabel,
  accessibilityHint,
  style,
  testID,
}: ButtonProps) {
  const { c } = useTheme();
  const look = lookFor(variant, c);
  const isText = !!look.text;
  const inactive = disabled || loading;
  const guarded = usePressGuard(onPress, inactive);
  const press = usePressScale();
  const shown = loading && loadingLabel ? loadingLabel : label;
  const height = isText ? Math.min(heights[sizeKey], size.touchMin) : heights[sizeKey];

  return (
    <Animated.View
      style={[
        { alignSelf: fullWidth ? "stretch" : "auto", transform: [{ scale: press.scale }], opacity: disabled ? 0.4 : 1 },
        style,
      ]}
    >
      <Pressable
        onPress={guarded}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        disabled={inactive}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? shown}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ disabled: inactive, busy: loading }}
        testID={testID}
        style={({ pressed }) => [
          s.base,
          {
            minHeight: Math.max(height, isText ? size.touchMin : 0),
            backgroundColor: pressed ? look.bgPressed : look.bg,
            borderColor: look.border,
            borderWidth: look.border ? size.hairline : 0,
            paddingHorizontal: isText ? space.sm : space.md,
          },
        ]}
      >
        <View style={s.row}>
          {loading ? (
            <ActivityIndicator size="small" color={look.fg} />
          ) : icon ? (
            <Icon name={icon} size={size.iconSm} color={look.fg} />
          ) : null}
          <Text variant="button" color={look.fg} numberOfLines={2} align="center" style={s.label}>
            {shown}
          </Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

type Named = Omit<ButtonProps, "variant">;
/** Periwinkle fill. One per screen. */
export const PrimaryButton = (p: Named) => <Button {...p} variant="primary" />;
/** Tonal `surfaceRaised` control. */
export const TonalButton = (p: Named) => <Button {...p} variant="tonal" />;
/** @deprecated alias of TonalButton. */
export const SecondaryButton = TonalButton;
/** Neutral outline control. */
export const OutlineButton = (p: Named) => <Button {...p} variant="outline" />;
/** Red fill. SOS / Call 112 / destructive confirm only (red = emergency). */
export const SosButton = (p: Named) => <Button {...p} variant="sos" />;
/** @deprecated alias of SosButton. */
export const DangerButton = SosButton;
/** Red outline + red label: Home "Call 112", "End SOS, I'm safe". */
export const SosOutlineButton = (p: Named) => <Button {...p} variant="sosOutline" />;
/** @deprecated alias of SosOutlineButton. */
export const DangerOutlineButton = SosOutlineButton;
/** @deprecated alias of OutlineButton (on the SOS surface it renders as the light outline). */
export const NeutralButton = OutlineButton;
/** Text-only button, 48 dp touch target. `danger` for red labels. */
export const TextButton = ({ danger, ...p }: Named & { danger?: boolean }) => <Button {...p} variant={danger ? "dangerText" : "text"} />;

const s = StyleSheet.create({
  base: { borderRadius: radius.control, alignItems: "center", justifyContent: "center", paddingVertical: space.xs },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs },
  label: { flexShrink: 1 },
});
