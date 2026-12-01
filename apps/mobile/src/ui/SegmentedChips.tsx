import { Pressable, View } from "react-native";
import { haptics, makeStyles, radius, size, space, useTheme } from "../theme";
import { Text } from "./Text";

export type SegmentedOption<V extends string | number> = { value: V; label: string };

export type SegmentedChipsProps<V extends string | number> = {
  options: readonly SegmentedOption<V>[];
  value: V;
  onChange: (v: V) => void;
  /** Group name read by TalkBack, e.g. "How long". */
  accessibilityLabel: string;
  disabled?: boolean;
};

const useStyles = makeStyles((th) => ({
  // Separate chips (radius 10), not a grey track: selected = accentSoft fill + periwinkle border (Beacon).
  track: { flexDirection: "row", gap: space.xs },
  segment: {
    flex: 1,
    minHeight: size.segmented,
    borderRadius: radius.sm,
    borderWidth: size.hairline,
    borderColor: th.c.border,
    backgroundColor: th.c.surface,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xxs,
  },
  selected: { backgroundColor: th.c.accentSoft, borderColor: th.c.accent, borderWidth: 1.5 },
  disabled: { opacity: 0.4 },
}));

/** Equal-width segmented control (radio group), e.g. share duration 30 min · 1 h · 2 h · 4 h. */
export function SegmentedChips<V extends string | number>({ options, value, onChange, accessibilityLabel, disabled }: SegmentedChipsProps<V>) {
  const th = useTheme();
  const s = useStyles();
  return (
    <View style={[s.track, disabled && s.disabled]} accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            onPress={() => {
              if (selected) return;
              haptics.selection();
              onChange(o.value);
            }}
            disabled={disabled}
            hitSlop={{ top: space.hairline, bottom: space.hairline }}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ selected, checked: selected, disabled: !!disabled }}
            style={({ pressed }) => [s.segment, selected ? s.selected : pressed ? { backgroundColor: th.c.pressed } : null]}
          >
            <Text variant="button" tabular align="center" numberOfLines={2} color={selected ? th.c.accent : th.c.text.primary}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
