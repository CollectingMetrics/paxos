import { StyleSheet, View } from "react-native";
import { t } from "../i18n";
import { size, space, type Tone } from "../theme";
import { TonalButton } from "./Button";
import { StatusLabel } from "./Chips";
import { Text } from "./Text";

export type DeliveryState = "delivered" | "failed" | "notLinked" | "sending";

export type DeliveryItem = {
  id: string;
  guardianName: string;
  channel?: "TELEGRAM";
  state: DeliveryState;
};

const META: Record<DeliveryState, { tone: Tone; label: () => string }> = {
  delivered: { tone: "success", label: () => t("sos.delivery.delivered") },
  failed: { tone: "sos", label: () => t("sos.delivery.failed") },
  notLinked: { tone: "neutral", label: () => t("sos.delivery.notLinked") },
  sending: { tone: "neutral", label: () => t("sos.delivery.sending") },
};

/** One guardian's alert delivery: name left, one trailing status pattern (dot + word) right, centred. */
export function DeliveryStatusRow({ item }: { item: DeliveryItem }) {
  const m = META[item.state];
  const label = m.label();
  return (
    <View style={s.row} accessible accessibilityLabel={t("a11y.deliveryRow", { name: item.guardianName, status: label })}>
      <Text variant="headline" style={s.name} numberOfLines={1}>
        {item.guardianName}
      </Text>
      <StatusLabel tone={m.tone} label={label} />
    </View>
  );
}

export type DeliveryListProps = {
  items: readonly DeliveryItem[];
  /** "Text guardians by SMS" tonal pill. Hidden when omitted. */
  onSms?: () => void;
};

/** SOS Phase B: per-guardian delivery (never claims delivery the server hasn't confirmed). */
export function DeliveryList({ items, onSms }: DeliveryListProps) {
  return (
    <View style={s.list}>
      <Text variant="footnoteStrong" tone="secondary" accessibilityRole="header">
        {t("sos.delivery.title")}
      </Text>
      {items.length === 0 ? (
        <Text variant="subhead" tone="secondary">
          {t("sos.delivery.empty")}
        </Text>
      ) : (
        <View>
          {items.map((it) => (
            <DeliveryStatusRow key={it.id} item={it} />
          ))}
        </View>
      )}
      {onSms ? <TonalButton icon="message-text" label={t("sos.delivery.sms")} onPress={onSms} fullWidth style={s.sms} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  list: { gap: space.xxs },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: size.touchMin },
  name: { flex: 1 },
  sms: { marginTop: space.xs },
});
