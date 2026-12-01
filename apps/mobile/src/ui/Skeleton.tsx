import { useEffect, useRef } from "react";
import { Animated, StyleSheet, View, type DimensionValue } from "react-native";
import { t } from "../i18n";
import { motion, radius, size, space, useReducedMotion, useTheme } from "../theme";

export type SkeletonProps = {
  /** row (list row) · bar (status bar) · card · line (one text line). */
  variant?: "row" | "bar" | "card" | "line";
  /** Repeat count (rows). */
  count?: number;
  width?: DimensionValue;
};

/** Loading shimmer: a gentle opacity breath, only while loading (it is never perpetual UI). Static under reduced motion. */
function Pulse({ style }: { style: object }) {
  const th = useTheme();
  const reduced = useReducedMotion();
  const a = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(a, { toValue: 0.55, duration: motion.skeletonMs / 2, easing: motion.easing.standard, useNativeDriver: true }),
        Animated.timing(a, { toValue: 1, duration: motion.skeletonMs / 2, easing: motion.easing.standard, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, a]);
  return <Animated.View style={[{ backgroundColor: th.c.skeleton }, style, { opacity: reduced ? 1 : a }]} />;
}

/** Loading placeholder. */
export function Skeleton({ variant = "row", count = 1, width }: SkeletonProps) {
  const items = Array.from({ length: count });
  return (
    <View accessible accessibilityLabel={t("a11y.loading")} accessibilityState={{ busy: true }} style={s.stack}>
      {items.map((_, i) => {
        if (variant === "line") return <Pulse key={i} style={{ height: space.sm, width: width ?? "100%", borderRadius: radius.xs }} />;
        if (variant === "bar") return <Pulse key={i} style={{ height: size.statusBarMin, width: width ?? "100%", borderRadius: radius.md }} />;
        if (variant === "card") return <Pulse key={i} style={{ height: space.xxl * 2, width: width ?? "100%", borderRadius: radius.md }} />;
        return (
          <View key={i} style={s.row}>
            <Pulse style={{ width: size.avatar, height: size.avatar, borderRadius: radius.pill }} />
            <View style={s.rowText}>
              <Pulse style={{ height: space.sm, width: "55%", borderRadius: radius.xs }} />
              <Pulse style={{ height: space.sm, width: "35%", borderRadius: radius.xs }} />
            </View>
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  stack: { gap: space.xs },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.xs, paddingHorizontal: space.md, minHeight: size.touchMin + space.xs },
  rowText: { flex: 1, gap: space.xs },
});
