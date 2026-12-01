import { StyleSheet, View } from "react-native";
import { radius, size, space, useTheme, type Tone } from "../theme";
import { TonalButton } from "./Button";
import { Icon, type IconName } from "./Icon";
import { Skeleton } from "./Skeleton";
import { Text } from "./Text";

export type HealthState = "ok" | "warning" | "error" | "info" | "loading";

const stateTone: Record<Exclude<HealthState, "loading" | "info">, Tone> = {
  ok: "success",
  warning: "warning",
  error: "sos",
};

const stateGlyph: Record<Exclude<HealthState, "loading" | "info">, IconName> = {
  ok: "check-circle",
  warning: "alert",
  error: "alert-circle",
};

export type HealthRowProps = {
  icon: IconName;
  label: string;
  /** Value text, e.g. "Reachable · 120 ms". Ignored while loading. */
  value?: string;
  /** ok / warning / error / info, or "loading" (skeleton value). Also accepts the UX `ok` boolean via `ok`. */
  state?: HealthState;
  ok?: boolean;
  /** "Fix" compact tonal pill, shown only when the row is not OK. */
  fix?: { label: string; onPress: () => void; loading?: boolean };
};

/** One Safety-check row: icon · title + neutral value · single trailing status glyph · "Fix" mini pill. */
export function HealthRow({ icon, label, value, state, ok, fix }: HealthRowProps) {
  const th = useTheme();
  const st: HealthState = state ?? (ok === undefined ? "info" : ok ? "ok" : "warning");
  const showFix = !!fix && st !== "ok" && st !== "loading" && st !== "info";
  return (
    <View style={s.row}>
      <View style={[s.tile, { backgroundColor: st === "warning" || st === "error" ? th.tone(stateTone[st]).bg : th.c.surfaceRaised }]}>
        <Icon name={icon} size={size.iconSm} color={st === "warning" || st === "error" ? th.tone(stateTone[st]).fg : th.c.text.secondary} />
      </View>
      <View style={s.body} accessible accessibilityLabel={`${label}, ${st === "loading" ? "" : (value ?? "")}`}>
        <Text variant="headline">{label}</Text>
        {st === "loading" ? (
          <Skeleton variant="line" width="60%" />
        ) : value ? (
          <Text variant="subhead" tone="secondary" tabular>
            {value}
          </Text>
        ) : null}
      </View>
      {st !== "loading" && st !== "info" ? <Icon name={stateGlyph[st]} size={size.iconSm} color={th.tone(stateTone[st]).fg} /> : null}
      {showFix ? <TonalButton size="sm" label={fix.label} onPress={fix.onPress} loading={fix.loading} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  row: {
    minHeight: size.touchMin + space.md,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
  },
  body: { flex: 1, gap: space.hairline },
  tile: { width: space.xl2, height: space.xl2, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
});
