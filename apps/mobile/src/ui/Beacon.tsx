// The Beacon: concentric rings at 1.35 / 1.7 / 2.1 × the core, 1.5 dp stroke at 40 / 22 / 10 %
// alpha, plus a soft radial glow behind the core. The only decorative device in the product.
// Pulse: rings breathe 1 → 1.12 and fade, 2400 ms, only for an unacknowledged SOS and the idle Home SOS button.
// Static under reduced motion and while the app is in the background.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Animated, AppState, Easing, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";
import { motion, size as sz, useReducedMotion, useTheme, type ToneName } from "../theme";

export type BeaconTone = Exclude<ToneName, "neutral"> | "neutral" | "onSos";

export type BeaconProps = {
  /** Diameter of the core the rings surround (the SOS button, an avatar, a dot). */
  core: number;
  tone?: BeaconTone;
  /** Number of rings, innermost first (1–3). Default 3. */
  rings?: 1 | 2 | 3;
  /** Radial glow behind the core. Default true. */
  glow?: boolean;
  /** Breathe the rings. Off under reduced motion / in the background. */
  pulse?: boolean;
  /** Stop pulsing after this many cycles and rest static. Default: forever. */
  cycles?: number;
  /** Multiplies every alpha (decorative uses, e.g. the welcome hero at low alpha). Default 1. */
  intensity?: number;
  /** Layout box (dp). Rings may overflow it; they never take touches. Default = core. */
  box?: number;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
};

function useAppActive() {
  const [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => setActive(st === "active"));
    return () => sub.remove();
  }, []);
  return active;
}

export function Beacon({ core, tone = "sos", rings = 3, glow = true, pulse = false, cycles, intensity = 1, box, children, style }: BeaconProps) {
  const th = useTheme();
  const reduced = useReducedMotion();
  const appActive = useAppActive();
  const gid = `bg${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const a = useRef(new Animated.Value(0)).current;
  const animate = pulse && !reduced && appActive;

  useEffect(() => {
    if (!animate) {
      a.stopAnimation();
      a.setValue(0);
      return;
    }
    const half = motion.beaconPulse.durationMs / 2;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(a, { toValue: 1, duration: half, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(a, { toValue: 0, duration: half, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
      { iterations: cycles ?? -1 },
    );
    loop.start();
    return () => loop.stop();
  }, [animate, cycles, a]);

  const color =
    tone === "onSos"
      ? th.c.sos.textSecondary
      : tone === "neutral"
        ? th.c.text.tertiary
        : tone === "sos"
          ? th.c.sos.fill
          : th.tone(tone).solid;
  const outer = core * sz.beaconRings[2] + sz.beaconStroke * 2;
  const c = outer / 2;
  const layout = box ?? core;
  const glowAlpha = th.c.glowAlpha * intensity;

  return (
    <View style={[s.center, { width: layout, height: layout }, style]}>
      <Animated.View
        pointerEvents="none"
        style={[
          s.layer,
          {
            width: outer,
            height: outer,
            left: (layout - outer) / 2,
            top: (layout - outer) / 2,
            opacity: a.interpolate({ inputRange: [0, 1], outputRange: [1, motion.beaconPulse.opacityTo] }),
            transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [1, motion.beaconPulse.scaleTo] }) }],
          },
        ]}
      >
        <Svg width={outer} height={outer}>
          {glow ? (
            <Defs>
              <RadialGradient id={gid} cx={c} cy={c} r={(core * sz.beaconRings[1]) / 2} gradientUnits="userSpaceOnUse">
                <Stop offset="0" stopColor={color} stopOpacity={glowAlpha} />
                <Stop offset="0.55" stopColor={color} stopOpacity={glowAlpha * 0.8} />
                <Stop offset="1" stopColor={color} stopOpacity={0} />
              </RadialGradient>
            </Defs>
          ) : null}
          {glow ? <Circle cx={c} cy={c} r={(core * sz.beaconRings[1]) / 2} fill={`url(#${gid})`} /> : null}
          {sz.beaconRings.slice(0, rings).map((m, i) => (
            <Circle
              key={m}
              cx={c}
              cy={c}
              r={(core * m) / 2}
              stroke={color}
              strokeOpacity={sz.beaconRingAlpha[i] * intensity}
              strokeWidth={sz.beaconStroke}
              fill="none"
            />
          ))}
        </Svg>
      </Animated.View>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center" },
  layer: { position: "absolute" },
});
