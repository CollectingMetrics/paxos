import { Pressable, View } from "react-native";
import { formatTime, initials, maskPhone, t, tn } from "../i18n";
import { makeStyles, radius, size, space, useTheme } from "../theme";
import { Beacon } from "./Beacon";
import { Button, TonalButton } from "./Button";
import { Avatar, StatusLabel } from "./Chips";
import { Icon } from "./Icon";
import { Text } from "./Text";

const useStyles = makeStyles((th) => ({
  flex: { flex: 1 },
  // Rows sit inside one sectioned panel on Home (ListGroup), separated by hairlines, not in identical cards.
  row: {
    minHeight: size.touchMin + space.xl,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  rowText: { flex: 1, gap: space.hairline },
  tile: { width: space.xl2, height: space.xl2, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  avatars: { flexDirection: "row", minWidth: space.xl2 },
  overlap: { marginLeft: -space.sm },
  gRow: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md, paddingHorizontal: space.md, minHeight: size.touchMin + space.xl },
  gBody: { flex: 1, gap: space.xxs },
  hint: { paddingHorizontal: space.md, paddingBottom: space.sm, marginTop: -space.xs },
  avatarRing: { borderRadius: radius.pill, borderWidth: 2, borderColor: th.c.surface },
}));

// ───────────────────────────────── ShareCard ─────────────────────────────────

export type ShareCardProps = {
  /** Active share, or null/undefined for the idle row. */
  share?: { expiresAt: Date | number | string; lastUpdateAt?: Date | number | string | null } | null;
  onStart: () => void;
  onManage: () => void;
  /** Unused on Home: "Stop" lives on the Share screen behind a confirm. Kept for API compatibility. */
  onStop?: () => void;
  /** Start disabled (offline). Shows `startDisabledReason` as helper. */
  startDisabled?: boolean;
  startDisabledReason?: string;
  starting?: boolean;
  /** An SOS is open: show the SOS note. */
  sosActive?: boolean;
  /** Pass a formatted "8 s ago" (screen ticks it). */
  updatedAgo?: string;
};

/** Home row: teal "Share live location" with a Start control / active "Sharing · until 22:30" with a teal beacon dot. */
export function ShareCard({ share, onStart, onManage, startDisabled, startDisabledReason, starting, sosActive, updatedAgo }: ShareCardProps) {
  const th = useTheme();
  const s = useStyles();
  if (!share) {
    return (
      <View>
        <Pressable
          onPress={startDisabled ? undefined : onStart}
          accessibilityRole="button"
          accessibilityLabel={`${t("home.share.title")}. ${t("home.share.body")}`}
          style={({ pressed }) => [s.row, pressed && !startDisabled && { backgroundColor: th.c.pressed }]}
        >
          <View style={[s.tile, { backgroundColor: th.c.success.soft }]}>
            <Icon name="map-marker-radius" size={size.iconSm} color={th.c.success.base} />
          </View>
          <View style={s.rowText}>
            <Text variant="headline">{t("home.share.title")}</Text>
            <Text variant="subhead" tone="secondary">
              {t("home.share.body")}
            </Text>
          </View>
          <TonalButton size="sm" label={t("home.share.startShort")} onPress={onStart} disabled={startDisabled} loading={starting} />
        </Pressable>
        {startDisabled && startDisabledReason ? (
          <Text variant="footnote" tone="tertiary" style={s.hint}>
            {startDisabledReason}
          </Text>
        ) : null}
      </View>
    );
  }
  const title = t("home.share.activeTitle", { time: formatTime(share.expiresAt) });
  const sub = sosActive ? t("home.share.sosActive") : updatedAgo ? t("home.share.updated", { ago: updatedAgo }) : t("home.share.noUpdateYet");
  return (
    <Pressable
      onPress={onManage}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${sub}`}
      accessibilityHint={t("home.share.manage")}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: th.c.pressed }]}
    >
      <Beacon core={size.dot * 2} tone="success" rings={2} box={space.xl2}>
        <View style={{ width: size.dot * 2, height: size.dot * 2, borderRadius: radius.pill, backgroundColor: th.c.success.base }} />
      </Beacon>
      <View style={s.rowText}>
        <Text variant="headline" tabular numberOfLines={2}>
          {title}
        </Text>
        <Text variant="subhead" tone="secondary" tabular>
          {sub}
        </Text>
      </View>
      <Icon name="chevron-right" size={size.iconSm} color={th.c.text.tertiary} />
    </Pressable>
  );
}

// ───────────────────────────────── GuardiansSummary ─────────────────────────────────

export type GuardiansSummaryProps = {
  linked: number;
  total: number;
  /** Names for the avatar stack (first 3 shown). */
  names?: readonly string[];
  onPress: () => void;
  onAdd: () => void;
  addDisabled?: boolean;
};

/** Home row: avatar stack + "Guardians" + "2 of 3 linked on Telegram", or the empty prompt with "Add". */
export function GuardiansSummary({ linked, total, names = [], onPress, onAdd, addDisabled }: GuardiansSummaryProps) {
  const th = useTheme();
  const s = useStyles();
  if (total === 0) {
    return (
      <View style={s.row}>
        <View style={[s.tile, { backgroundColor: th.c.accentSoft }]}>
          <Icon name="account-group" size={size.iconSm} color={th.c.accent} />
        </View>
        <View style={s.rowText}>
          <Text variant="headline">{t("home.guardiansCard.title")}</Text>
          <Text variant="subhead" tone="secondary">
            {t("home.guardiansCard.empty")}
          </Text>
        </View>
        <TonalButton size="sm" icon="account-plus" label={t("home.guardiansCard.addShort")} onPress={onAdd} disabled={addDisabled} />
      </View>
    );
  }
  const summary = tn("home.guardiansCard.summary", total, { linked, total });
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${t("home.guardiansCard.title")}. ${summary}`}
      accessibilityHint={t("home.guardiansCard.view")}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: th.c.pressed }]}
    >
      <View style={s.avatars}>
        {names.slice(0, 3).map((n, i) => (
          <View key={`${n}-${i}`} style={[s.avatarRing, i > 0 && s.overlap]}>
            <Avatar initials={initials(n)} size={size.avatarSm + space.xxs} />
          </View>
        ))}
      </View>
      <View style={s.rowText}>
        <Text variant="headline">{t("home.guardiansCard.title")}</Text>
        <Text variant="subhead" tone={linked === 0 ? "warning" : "secondary"} tabular>
          {summary}
        </Text>
      </View>
      <Icon name="chevron-right" size={size.iconSm} color={th.c.text.tertiary} />
    </Pressable>
  );
}

// ───────────────────────────────── GuardianRow ─────────────────────────────────

export type GuardianRowProps = {
  guardian: { name: string; phone: string | null; linked: boolean };
  onPress: () => void;
};

/**
 * Guardians list row: 48 dp avatar · name (Bricolage `title2`) · masked phone on one line · status label beneath
 * (the label never squeezes the number) · chevron.
 */
export function GuardianRow({ guardian, onPress }: GuardianRowProps) {
  const th = useTheme();
  const s = useStyles();
  const status = guardian.linked ? t("guardians.status.linked") : t("guardians.status.waiting");
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t("a11y.guardianRow", { name: guardian.name, status })}
      style={({ pressed }) => [s.gRow, pressed && { backgroundColor: th.c.pressed }]}
    >
      <Avatar initials={initials(guardian.name)} size={size.touchMin} />
      <View style={s.gBody}>
        <Text variant="title2" numberOfLines={1}>
          {guardian.name}
        </Text>
        {guardian.phone ? (
          <Text variant="subhead" tone="secondary" tabular numberOfLines={1}>
            {maskPhone(guardian.phone)}
          </Text>
        ) : null}
        <StatusLabel tone={guardian.linked ? "success" : "warning"} label={status} />
      </View>
      <Icon name="chevron-right" size={size.iconSm} color={th.c.text.tertiary} />
    </Pressable>
  );
}

// ───────────────────────────────── Call112Button ─────────────────────────────────

/** Home "Call 112": full-width soft red control under the Beacon (subordinate to the solid SOS core). Never auto-calls. */
export function Call112Button({ onPress }: { onPress: () => void }) {
  return <Button variant="sosSoft" icon="phone" label={t("home.call112")} accessibilityLabel={t("a11y.call112")} onPress={onPress} fullWidth />;
}
