import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Modal, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../i18n";
import { makeStyles, motion, radius, size, space, toneAlias, useReducedMotion, useTheme, type Tone, type ToneName } from "../theme";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";
import { IconButton } from "./IconButton";
import { RichText, Text } from "./Text";

// ───────────────────────────────── Sheet ─────────────────────────────────

export type SheetProps = {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Footer actions (stacked full-width buttons). */
  footer?: ReactNode;
};

/** Bottom sheet. Back / scrim tap closes it. Slides up unless reduce-motion. */
export function Sheet({ visible, title, onClose, children, footer }: SheetProps) {
  const th = useTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const y = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!visible) return;
    if (reduced) {
      y.setValue(0);
      return;
    }
    y.setValue(1);
    Animated.timing(y, { toValue: 0, duration: motion.duration.slow, easing: motion.easing.standard, useNativeDriver: true }).start();
  }, [visible, reduced, y]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={s.fill}>
        <Pressable style={s.scrim} onPress={onClose} accessibilityRole="button" accessibilityLabel={t("common.close")} />
        <Animated.View
          accessibilityViewIsModal
          style={[
            s.sheet,
            th.overlayShadow,
            { paddingBottom: insets.bottom + space.md, transform: [{ translateY: y.interpolate({ inputRange: [0, 1], outputRange: [0, 600] }) }] },
          ]}
        >
          <View style={s.grabber} />
          <View style={s.sheetHead}>
            <Text variant="title2" style={s.flex} accessibilityRole="header">
              {title}
            </Text>
            <IconButton icon="close" accessibilityLabel={t("common.close")} onPress={onClose} />
          </View>
          <ScrollView style={s.sheetBody} contentContainerStyle={s.sheetBodyContent} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? <View style={s.footer}>{footer}</View> : null}
        </Animated.View>
      </View>
    </Modal>
  );
}

// ───────────────────────────────── ConfirmDialog ─────────────────────────────────

export type ConfirmDialogProps = {
  visible: boolean;
  title: string;
  body?: string;
  /** Extra paragraph, e.g. "You'll have no linked guardians." */
  bodyExtra?: string;
  /** Omit for an info dialog with a single button (`cancelLabel`, e.g. "OK"). */
  confirmLabel?: string;
  /** "danger" for destructive confirms (red). Default "primary". */
  confirmTone?: "danger" | "primary";
  cancelLabel: string;
  /** Which button is the filled, first, default action. "cancel" for "End your SOS?" (Keep SOS on). Default "confirm". */
  defaultAction?: "confirm" | "cancel";
  onConfirm?: () => void;
  /** Also called on Back and scrim tap. */
  onCancel: () => void;
  confirmLoading?: boolean;
};

/**
 * Confirm for destructive or important actions. Buttons stacked full width, default action first.
 * On the SOS place it is a bottom sheet on `sos.surface` (Beacon): the destructive action is a red outline
 * control, never a text link. Elsewhere a centred dialog on `surfaceOverlay`.
 */
export function ConfirmDialog({
  visible,
  title,
  body,
  bodyExtra,
  confirmLabel,
  confirmTone = "primary",
  cancelLabel,
  defaultAction = "confirm",
  onConfirm,
  onCancel,
  confirmLoading,
}: ConfirmDialogProps) {
  const th = useTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const danger = confirmTone === "danger";
  const asSheet = th.name === "sos";
  const confirmVariant = defaultAction === "confirm" ? (danger ? "sos" : "primary") : danger ? (asSheet ? "sosOutline" : "dangerText") : asSheet ? "outline" : "text";
  const confirmBtn = confirmLabel ? (
    <Button
      key="confirm"
      label={confirmLabel}
      onPress={() => onConfirm?.()}
      loading={confirmLoading}
      fullWidth
      size={asSheet ? "lg" : "md"}
      variant={confirmVariant}
    />
  ) : null;
  const cancelBtn = (
    <Button
      key="cancel"
      label={cancelLabel}
      onPress={onCancel}
      fullWidth
      size={asSheet ? "lg" : "md"}
      disabled={confirmLoading}
      variant={defaultAction === "cancel" || !confirmLabel ? "primary" : "text"}
    />
  );
  const content = (
    <>
      <Text variant={asSheet ? "title1" : "title2"} accessibilityRole="header">
        {title}
      </Text>
      {body ? (
        <RichText variant="body" tone="secondary">
          {body}
        </RichText>
      ) : null}
      {bodyExtra ? (
        <RichText variant="body" tone={danger ? "warning" : "secondary"}>
          {bodyExtra}
        </RichText>
      ) : null}
      <View style={s.dialogActions}>{defaultAction === "cancel" ? [cancelBtn, confirmBtn] : [confirmBtn, cancelBtn]}</View>
    </>
  );
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent navigationBarTranslucent>
      <View style={[s.fill, !asSheet && s.center]}>
        <Pressable style={s.scrim} onPress={onCancel} accessibilityRole="button" accessibilityLabel={cancelLabel} />
        {asSheet ? (
          <View style={[s.sosSheet, { paddingBottom: insets.bottom + space.md }]} accessibilityViewIsModal accessibilityRole="alert">
            <View style={s.grabber} />
            {content}
          </View>
        ) : (
          <View style={[s.dialog, th.overlayShadow]} accessibilityViewIsModal accessibilityRole="alert">
            {content}
          </View>
        )}
      </View>
    </Modal>
  );
}

// ───────────────────────────────── Toast ─────────────────────────────────

export type ToastTone = Exclude<Tone, "primary">;
export type ToastOptions = { tone?: ToastTone; duration?: number };
type ToastItem = { id: number; message: string; tone: ToastTone; duration: number };

const TOAST_ICON: Record<ToneName, IconName> = {
  neutral: "information",
  accent: "information",
  success: "check-circle",
  warning: "alert",
  sos: "alert-circle",
};

const ToastCtx = createContext<{ show: (message: string, opts?: ToastOptions) => void } | null>(null);

/** Wrap the app once (root layout). Shows one toast at a time above the bottom inset; queues the rest. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const show = useCallback((message: string, opts?: ToastOptions) => {
    setQueue((q) => [...q, { id: nextId.current++, message, tone: opts?.tone ?? "neutral", duration: opts?.duration ?? motion.toastMs }]);
  }, []);
  const value = useMemo(() => ({ show }), [show]);
  const current = queue[0];
  return (
    <ToastCtx.Provider value={value}>
      {children}
      {current ? <ToastView key={current.id} item={current} onDone={() => setQueue((q) => q.slice(1))} /> : null}
    </ToastCtx.Provider>
  );
}

/** `const toast = useToast; toast.show(t("share.stoppedToast"), { tone: "success" })`. No-op without a provider. */
export function useToast() {
  return useContext(ToastCtx) ?? { show: () => undefined };
}

function ToastView({ item, onDone }: { item: ToastItem; onDone: () => void }) {
  const th = useTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(item.message);
    const d = reduced ? 0 : motion.duration.base;
    const anim = Animated.sequence([
      Animated.timing(a, { toValue: 1, duration: d, useNativeDriver: true }),
      Animated.delay(item.duration),
      Animated.timing(a, { toValue: 0, duration: d, useNativeDriver: true }),
    ]);
    anim.start(({ finished }) => finished && onDone());
    return () => anim.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const tone = toneAlias[item.tone];
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        s.toastWrap,
        {
          bottom: insets.bottom + space.md,
          opacity: a,
          transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [reduced ? 0 : 16, 0] }) }],
        },
      ]}
    >
      <Pressable onPress={onDone} style={[s.toast, th.toastShadow]} accessibilityRole="alert" accessibilityLiveRegion="polite" accessibilityLabel={item.message}>
        <Icon name={TOAST_ICON[tone]} size={size.iconSm} color={tone === "neutral" ? th.c.text.secondary : th.tone(tone).fg} />
        <Text variant="subhead" style={s.flex}>
          {item.message}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

const useStyles = makeStyles((th) => ({
  flex: { flex: 1 },
  fill: { flex: 1, justifyContent: "flex-end" },
  center: { justifyContent: "center", paddingHorizontal: space.lg },
  scrim: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: th.c.scrim },
  // Bottom sheet on `surfaceOverlay`: dark = tone step (no border), light = shadow.
  sheet: {
    backgroundColor: th.c.surfaceOverlay,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    maxHeight: "85%",
  },
  grabber: { alignSelf: "center", width: space.xl, height: size.progressBar, borderRadius: radius.pill, backgroundColor: th.c.borderStrong, marginTop: space.xs },
  sheetHead: { flexDirection: "row", alignItems: "center", paddingLeft: space.lg, paddingRight: space.xxs, paddingTop: space.xxs },
  sheetBody: { flexGrow: 0 },
  sheetBodyContent: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.md },
  footer: { paddingHorizontal: space.lg, gap: space.xs },
  dialog: {
    backgroundColor: th.c.surfaceOverlay,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.sm,
  },
  dialogActions: { gap: space.xs, marginTop: space.sm },
  sosSheet: {
    backgroundColor: th.c.surfaceOverlay,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: size.hairline,
    borderColor: th.c.border,
    paddingHorizontal: space.gutter,
    paddingTop: space.xs,
    gap: space.sm,
  },
  toastWrap: { position: "absolute", left: space.gutter, right: space.gutter },
  toast: {
    minHeight: size.touchMin,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: th.c.surfaceOverlay,
  },
}));
