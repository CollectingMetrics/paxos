import { Pressable, StyleSheet, View } from "react-native";
import { radius, size, space, useTheme } from "../theme";
import { usePressGuard } from "./Button";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

export type IconButtonProps = {
  icon: IconName;
  /** Required: icon-only controls need a spoken name. */
  accessibilityLabel: string;
  onPress: () => void;
  /** Visible text next to the icon, e.g. app bar "Add". */
  label?: string;
  color?: string;
  disabled?: boolean;
  accessibilityHint?: string;
  testID?: string;
};

/** 48 × 48 dp round icon control (app bars, rows). Pressed = one tone step up. */
export function IconButton({ icon, accessibilityLabel, onPress, label, color, disabled, accessibilityHint, testID }: IconButtonProps) {
  const { c } = useTheme();
  const guarded = usePressGuard(onPress, !!disabled);
  const fg = color ?? c.text.primary;
  return (
    <Pressable
      onPress={guarded}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled }}
      hitSlop={space.xxs}
      testID={testID}
      style={({ pressed }) => [s.base, label ? s.withLabel : null, pressed && { backgroundColor: c.pressed }, disabled && s.disabled]}
    >
      <View style={s.row}>
        <Icon name={icon} color={fg} />
        {label ? (
          <Text variant="button" color={fg}>
            {label}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  base: { minWidth: size.touchMin, minHeight: size.touchMin, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  withLabel: { paddingHorizontal: space.sm },
  disabled: { opacity: 0.4 },
  row: { flexDirection: "row", alignItems: "center", gap: space.xxs },
});
