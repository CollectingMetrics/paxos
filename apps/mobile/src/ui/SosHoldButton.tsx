import { useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  PanResponder,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type PanResponderGestureState,
} from "react-native";
import Svg, { Circle } from "react-native-svg";
import { t } from "../i18n";
import { haptics, motion, radius, size as sz, space, typography, useReducedMotion, useTheme } from "../theme";
import { Beacon } from "./Beacon";
import { Text } from "./Text";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export type SosHoldButtonProps = {
  /** Called once when the hold completes (or TalkBack "Send SOS" action). Navigate immediately — never await the network. */
  onTrigger: () => void;
  /** Hold duration in ms. Default 1500. */
  holdMs?: number;
  /** Visual diameter in dp. Default 200; min 160 on small screens at large font scale. */
  size?: number;
  /** True while an incident is open (Home shows "View SOS status" instead). */
  disabled?: boolean;
  /** Called when the finger lifts before the hold completes (e.g. for analytics or a toast). */
  onReleaseEarly?: () => void;
  /**
 * Early-release hint (throttled to once per 10 s): the label inside the button reads "Keep holding…" for 3 s and
 * TalkBack announces the full hint. No space is reserved under the button. Default true.
 */
  showHint?: boolean;
  /** Fires when the hint shows/hides, so the screen can swap its caption above the button. */
  onHintChange?: (visible: boolean) => void;
  /** Idle Beacon pulse (the one perpetual animation). Off with reduced motion, when disabled or while holding. Default true. */
  halo?: boolean;
  /** Pulse cycles before the Beacon rests static. Default motion.beaconIdleCycles. */
  pulseCycles?: number;
  /** Beacon rings (1–3). Default 3; Home uses 2 so rings never cross text. */
  rings?: 1 | 2 | 3;
  testID?: string;
};

type Phase = "idle" | "holding" | "triggered";

/**
 * Hold-to-SOS. 220 dp signal-red core with "SOS" (Bricolage 44) + "Hold 1.5 s" inside, Beacon rings
 * + radial glow around it (idle pulse for a few cycles), and a white progress ring on the rim during the 1.5 s hold (haptic ticks at 0 / 33 / 66 / 100 %).
 * Cancels on release, on finger drift > 32 dp outside the button, on a second finger, or if the system steals the gesture.
 * Never yields the gesture to a parent ScrollView.
 */
export function SosHoldButton({
  onTrigger,
  holdMs = motion.sosHoldMs,
  size = sz.sosButton,
  disabled = false,
  onReleaseEarly,
  showHint = true,
  onHintChange,
  halo = true,
  pulseCycles = motion.beaconIdleCycles,
  rings = 3,
  testID,
}: SosHoldButtonProps) {
  const th = useTheme();
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<Phase>("idle");
  const [hintVisible, setHintVisible] = useState(false);

  const touch = size + (sz.sosTouch - sz.sosButton); // 252 for 220
  const ringR = size / 2 - sz.sosRingStroke / 2 - space.xxs; // progress ring sits on the red rim
  const circumference = 2 * Math.PI * ringR;

  const progress = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(1)).current;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const phaseRef = useRef<Phase>("idle");
  const start = useRef({ x: 0, y: 0 });
  const lastHintAt = useRef(0);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Latest props for the (stable) PanResponder.
  const latest = useRef({ onTrigger, onReleaseEarly, onHintChange, disabled, holdMs, reduced, showHint, size, touch });
  latest.current = { onTrigger, onReleaseEarly, onHintChange, disabled, holdMs, reduced, showHint, size, touch };

  const setP = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };

  const pressScale = (to: number) => {
    if (latest.current.reduced) return;
    Animated.timing(scale, { toValue: to, duration: motion.duration.fast, easing: motion.easing.standard, useNativeDriver: true }).start();
  };

  const showHoldHint = () => {
    const now = Date.now();
    if (!latest.current.showHint || now - lastHintAt.current < motion.holdHintThrottleMs) return;
    lastHintAt.current = now;
    setHintVisible(true);
    latest.current.onHintChange?.(true);
    AccessibilityInfo.announceForAccessibility(t("sosButton.hint"));
    if (hintTimer.current) clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => {
      setHintVisible(false);
      latest.current.onHintChange?.(false);
    }, motion.toastMs);
  };

  const fire = () => {
    if (phaseRef.current === "triggered") return;
    clearTimers();
    progress.stopAnimation();
    progress.setValue(1);
    setP("triggered");
    pressScale(1);
    haptics.sosTriggered();
    latest.current.onTrigger();
    // Reset the visual shortly after; the screen normally navigates away first.
    timers.current.push(
      setTimeout(() => {
        progress.setValue(0);
        setP("idle");
      }, 800),
    );
  };

  const begin = () => {
    if (latest.current.disabled || phaseRef.current !== "idle") return;
    const ms = latest.current.holdMs;
    setP("holding");
    setHintVisible(false);
    if (hintTimer.current) {
      clearTimeout(hintTimer.current);
      hintTimer.current = null;
      latest.current.onHintChange?.(false);
    }
    haptics.holdStart();
    pressScale(motion.pressScale);
    progress.setValue(0);
    Animated.timing(progress, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: false }).start();
    timers.current.push(setTimeout(haptics.holdTick, ms / 3), setTimeout(haptics.holdTick, (ms * 2) / 3), setTimeout(fire, ms));
  };

  const abort = (early: boolean) => {
    if (phaseRef.current !== "holding") return;
    clearTimers();
    progress.stopAnimation();
    Animated.timing(progress, { toValue: 0, duration: motion.sosRewindMs, easing: motion.easing.exit, useNativeDriver: false }).start();
    pressScale(1);
    setP("idle");
    if (early) {
      showHoldHint();
      latest.current.onReleaseEarly?.();
    }
  };

  const tooFar = (g: PanResponderGestureState) => {
    const { size: d, touch: tz } = latest.current;
    const x = start.current.x + g.dx - tz / 2;
    const y = start.current.y + g.dy - tz / 2;
    return Math.hypot(x, y) > d / 2 + sz.dragTolerance;
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !latest.current.disabled,
        onMoveShouldSetPanResponder: () => false,
        onPanResponderTerminationRequest: () => false, // never hand the hold to a ScrollView
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: (e: GestureResponderEvent) => {
          if (e.nativeEvent.touches.length > 1) return;
          start.current = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY };
          begin();
        },
        onPanResponderStart: (e: GestureResponderEvent) => {
          if (e.nativeEvent.touches.length > 1) abort(false); // second finger
        },
        onPanResponderMove: (e: GestureResponderEvent, g: PanResponderGestureState) => {
          if (g.numberActiveTouches > 1 || e.nativeEvent.touches.length > 1 || tooFar(g)) abort(false);
        },
        onPanResponderRelease: () => abort(true),
        onPanResponderTerminate: () => abort(false),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(
    () => () => {
      clearTimers();
      if (hintTimer.current) clearTimeout(hintTimer.current);
    },
    [],
  );

  // If it becomes disabled mid-hold, cancel silently.
  useEffect(() => {
    if (disabled) abort(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const onA11yAction = (e: AccessibilityActionEvent) => {
    if (latest.current.disabled) return;
    if (e.nativeEvent.actionName === "activate" || e.nativeEvent.actionName === "longpress") fire();
  };

  const dashOffset = progress.interpolate({ inputRange: [0, 1], outputRange: [circumference, 0] });
  const fill = disabled ? th.c.surfaceRaised : phase === "idle" ? th.c.sos.fill : th.c.sos.pressed;
  const fg = disabled ? th.c.text.tertiary : th.c.onFill;
  const sub = phase !== "idle" || hintVisible ? t("sosButton.holding") : t("sosButton.sub");

  return (
    <View
      {...responder.panHandlers}
      testID={testID}
      accessible
      accessibilityRole="button"
      accessibilityLabel={t("a11y.sosButton")}
      accessibilityHint={disabled ? t("a11y.sosDisabled") : t("a11y.sosButtonHint")}
      accessibilityState={{ disabled, busy: phase === "holding" }}
      accessibilityActions={disabled ? [] : [{ name: "activate", label: t("a11y.sosActionSend") }, { name: "longpress", label: t("a11y.sosActionSend") }]}
      onAccessibilityAction={onA11yAction}
      style={[s.center, { width: touch, height: touch }]}
    >
      <Beacon
        core={size}
        box={touch}
        tone={disabled ? "neutral" : "sos"}
        pulse={halo && !disabled && !reduced && phase === "idle"}
        cycles={pulseCycles}
        rings={rings}
        style={StyleSheet.absoluteFill as object}
      />
      <Animated.View pointerEvents="none" style={[s.center, { width: size, height: size, transform: [{ scale }] }]}>
        <View style={[s.button, { width: size, height: size, backgroundColor: fill }]}>
          {disabled ? null : <View style={[s.innerRing, { borderColor: th.c.sos.track }]} />}
          <Text
            variant="sosLabel"
            color={fg}
            maxFontSizeMultiplier={typography.sosLabel.maxFontSizeMultiplier}
            importantForAccessibility="no"
          >
            {t("sosButton.label")}
          </Text>
          <Text variant="sosSub" color={fg} align="center" importantForAccessibility="no" numberOfLines={1}>
            {sub}
          </Text>
        </View>
        <Svg width={size} height={size} style={StyleSheet.absoluteFill as object} pointerEvents="none">
          {phase === "idle" || disabled ? null : (
            <Circle cx={size / 2} cy={size / 2} r={ringR} stroke={th.c.sos.track} strokeWidth={sz.sosRingStroke} fill="none" />
          )}
          <AnimatedCircle
            cx={size / 2}
            cy={size / 2}
            r={ringR}
            stroke={th.c.onFill}
            strokeWidth={sz.sosRingStroke}
            strokeLinecap="round"
            fill="none"
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={dashOffset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        </Svg>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center" },
  innerRing: { position: "absolute", top: space.sm, left: space.sm, right: space.sm, bottom: space.sm, borderRadius: radius.pill, borderWidth: 1 },
  button: { borderRadius: radius.pill, alignItems: "center", justifyContent: "center", gap: space.hairline, paddingHorizontal: space.md },
});
