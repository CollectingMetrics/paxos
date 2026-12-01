import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, StyleSheet, View } from "react-native";
import { t } from "../i18n";
import { haptics, radius, size as sz, space, ThemeScope, themes } from "../theme";
import { Beacon } from "./Beacon";
import { PrimaryButton, SosOutlineButton } from "./Button";
import { RichText, Text } from "./Text";

const toMs = (d: Date | number) => (typeof d === "number" ? d : d.getTime());
/** The countdown always lives on the SOS surface. */
const sosC = themes.sos.c;

/**
 * Whole seconds left until `endsAt` (never < 0). Re-renders once per second, on the second boundary
 * (no 200 ms state ticks; the ring animates on the native driver). Pass a skew-corrected local time.
 */
export function useCountdown(endsAt: Date | number, enabled: boolean = true) {
  const end = toMs(endsAt);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    let id: ReturnType<typeof setTimeout>;
    const tick = () => {
      const n = Date.now();
      setNow(n);
      const left = end - n;
      if (left <= 0) return;
      // Wake just after the next whole-second boundary of the remaining time.
      id = setTimeout(tick, (left % 1000 || 1000) + 5);
    };
    tick();
    return () => clearTimeout(id);
  }, [end, enabled]);
  const remainingMs = Math.max(0, end - now);
  return { remainingMs, seconds: Math.ceil(remainingMs / 1000), done: remainingMs <= 0 };
}

export type CountdownRingProps = {
  /** When the cancel window ends (local clock, already skew-corrected). */
  endsAt: Date | number;
  /** Full window length for the ring. Default 5000. */
  totalMs?: number;
  /** Called once when the countdown reaches 0. */
  onElapsed?: () => void;
  size?: number;
  /** Light haptic each second. Default true. */
  haptic?: boolean;
  /** Optional pre-computed countdown state from parent to deduplicate timers. */
  countdownState?: { remainingMs: number; seconds: number; done: boolean };
};

/**
 * Depleting ring drawn with two clipped half-rings rotated on the NATIVE driver (no per-frame JS).
 * `progress` 1 → 0 = remaining fraction. The visible arc runs clockwise from the elapsed angle back to 12 o'clock.
 */
function NativeRing({ progress, diameter, stroke, color }: { progress: Animated.Value; diameter: number; stroke: number; color: string }) {
  const half = diameter / 2;
  // Elapsed angle a = 360·(1 − p). Right half shows [a, 180] while a ≤ 180; left half shows [a, 360] once a ≥ 180.
  const rightRot = progress.interpolate({ inputRange: [0.5, 1], outputRange: ["225deg", "45deg"], extrapolate: "clamp" });
  const leftRot = progress.interpolate({ inputRange: [0, 0.5], outputRange: ["225deg", "45deg"], extrapolate: "clamp" });
  // Hide each half once it has fully rotated out, so no antialiased sliver remains at 12 / 6 o'clock.
  const rightOpacity = progress.interpolate({ inputRange: [0.5, 0.505], outputRange: [0, 1], extrapolate: "clamp" });
  const leftOpacity = progress.interpolate({ inputRange: [0, 0.005], outputRange: [0, 1], extrapolate: "clamp" });
  const ring = { width: diameter, height: diameter, borderRadius: radius.pill, borderWidth: stroke, borderColor: sosC.transparent } as const;
  return (
    <>
      <View style={[s.clip, { left: half, width: half, height: diameter }]}>
        <Animated.View
          style={[ring, { position: "absolute", left: -half, borderTopColor: color, borderRightColor: color, opacity: rightOpacity, transform: [{ rotate: rightRot }] }]}
        />
      </View>
      <View style={[s.clip, { left: 0, width: half, height: diameter }]}>
        <Animated.View
          style={[ring, { position: "absolute", left: 0, borderBottomColor: color, borderLeftColor: color, opacity: leftOpacity, transform: [{ rotate: leftRot }] }]}
        />
      </View>
    </>
  );
}

/** SOS Phase A ring: white depleting ring on a visible `sos.track` + 112 sp tabular digit. At 0: spinner, no text. */
export function CountdownRing({ endsAt, totalMs = 5000, onElapsed, size = sz.countdownRing, haptic = true, countdownState }: CountdownRingProps) {
  const internalState = useCountdown(endsAt, !countdownState);
  const { remainingMs, seconds, done } = countdownState ?? internalState;
  const stroke = sz.countdownStroke;
  const progress = useRef(new Animated.Value(Math.min(1, remainingMs / totalMs))).current;
  const elapsedFired = useRef(false);
  const lastSecond = useRef<number | null>(null);
  const announcedStart = useRef(false);

  // One native-driver animation from the current fraction to 0 over what's left. Re-based when endsAt changes.
  useEffect(() => {
    const left = Math.max(0, toMs(endsAt) - Date.now());
    progress.setValue(Math.min(1, left / totalMs));
    elapsedFired.current = left <= 0 && elapsedFired.current;
    const anim = Animated.timing(progress, { toValue: 0, duration: left, easing: Easing.linear, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [endsAt, totalMs, progress]);

  useEffect(() => {
    if (!announcedStart.current && seconds > 0) {
      announcedStart.current = true;
      AccessibilityInfo.announceForAccessibility(t("a11y.countdownStart", { n: seconds }));
    } else if (lastSecond.current !== null && seconds !== lastSecond.current) {
      if (seconds > 0 && haptic) haptics.countdownTick();
      if (seconds === 3) AccessibilityInfo.announceForAccessibility(t("a11y.countdownTick", { n: 3 }));
    }
    lastSecond.current = seconds;
    if (done && !elapsedFired.current) {
      elapsedFired.current = true;
      AccessibilityInfo.announceForAccessibility(t("a11y.countdownDone"));
      onElapsed?.();
    }
  }, [seconds, done, haptic, onElapsed]);

  return (
    <View style={[s.ringBox, { width: size, height: size }]}>
      <View style={[StyleSheet.absoluteFill, { borderRadius: radius.pill, borderWidth: stroke, borderColor: sosC.sos.track }]} />
      <NativeRing progress={progress} diameter={size} stroke={stroke} color={sosC.text.primary} />
      {done ? (
        <ActivityIndicator size="large" color={sosC.text.primary} accessibilityElementsHidden importantForAccessibility="no" />
      ) : (
        <Text variant="countdown" color={sosC.text.primary} align="center" importantForAccessibility="no">
          {String(seconds)}
        </Text>
      )}
    </View>
  );
}

export type CountdownOverlayProps = {
  endsAt: Date | number;
  totalMs?: number;
  onCancel: () => void;
  /** After tapping Cancel: button shows "Cancelling…" and is disabled. */
  cancelling?: boolean;
  /** Extra note under the body, e.g. t("sos.countdown.cancelOffline") or "Getting your location…". */
  note?: string;
  onElapsed?: () => void;
  /** Optional "Call 112" outline pill. */
  onCall112?: () => void;
};

/**
 * Full SOS Phase A body on the SOS surface with 20 dp gutters: ring · title · body · thumb zone with
 * "Cancel — I'm OK" (64 dp white pill), centred "Call 112" outline pill, trust line. No SOS chip.
 */
export function CountdownOverlay({ endsAt, totalMs, onCancel, cancelling, note, onElapsed, onCall112 }: CountdownOverlayProps) {
  const countdown = useCountdown(endsAt);
  const { done } = countdown;
  return (
    <ThemeScope scheme="sos">
      <View style={s.wrap}>
        <View style={s.hero}>
          <Beacon core={sz.countdownRing} tone="onSos" rings={2} intensity={0.8}>
            <CountdownRing endsAt={endsAt} totalMs={totalMs} onElapsed={onElapsed} countdownState={countdown} />
          </Beacon>
          <View style={s.copy}>
            <Text variant="title1" align="center" accessibilityRole="header" accessibilityLiveRegion="polite">
              {done ? t("sos.countdown.sendingRestore") : t("sos.status.PENDING.title")}
            </Text>
            <Text variant="body" tone="secondary" align="center" style={s.body}>
              {t("sos.countdown.body")}
            </Text>
            {note ? (
              <RichText variant="subhead" tone="warning" align="center" accessibilityLiveRegion="polite">
                {note}
              </RichText>
            ) : null}
          </View>
        </View>
        <View style={s.bottom}>
          <PrimaryButton
            size="xl"
            fullWidth
            label={t("sos.countdown.cancel")}
            loading={cancelling}
            loadingLabel={t("sos.countdown.cancelling")}
            accessibilityLabel={t("a11y.cancelSos")}
            onPress={onCancel}
          />
          {onCall112 ? (
            <SosOutlineButton size="lg" fullWidth label={t("common.call112")} icon="phone" onPress={onCall112} accessibilityLabel={t("a11y.call112")} />
          ) : null}
          <Text variant="footnote" tone="secondary" align="center">
            {t("sos.countdown.trust")}
          </Text>
        </View>
      </View>
    </ThemeScope>
  );
}

const s = StyleSheet.create({
  wrap: {
    flex: 1,
    justifyContent: "space-between",
    backgroundColor: sosC.bg,
    paddingHorizontal: space.gutter,
    paddingVertical: space.lg,
    gap: space.lg,
  },
  hero: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.xxl },
  copy: { alignItems: "center", gap: space.xs },
  body: { maxWidth: sz.countdownRing + space.xxxl + space.lg },
  ringBox: { alignItems: "center", justifyContent: "center" },
  clip: { position: "absolute", top: 0, overflow: "hidden" },
  bottom: { gap: space.sm, alignItems: "stretch" },
});
