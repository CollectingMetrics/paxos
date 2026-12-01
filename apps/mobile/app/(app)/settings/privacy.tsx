// Privacy: a three-row "When / Who / How long" summary with icons, then short sections with
// Bricolage headings. No cards around prose.
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { t, type StringKey } from "../../../src/i18n";
import { size, space } from "../../../src/theme";
import { AppBar, Divider, ListGroup, ListRow, ROW_DIVIDER_INSET, Screen, Text, type IconName } from "../../../src/ui";

const SUMMARY: readonly [IconName, StringKey, StringKey][] = [
  ["clock-outline", "privacy.whenTitle", "privacy.summary.when"],
  ["account-eye", "privacy.whoTitle", "privacy.summary.who"],
  ["calendar-clock", "privacy.retentionTitle", "privacy.summary.howLong"],
];

const BLOCKS: readonly [StringKey, StringKey][] = [
  ["privacy.whenTitle", "privacy.whenBody"],
  ["privacy.whoTitle", "privacy.whoBody"],
  ["privacy.expireTitle", "privacy.expireBody"],
  ["privacy.retentionTitle", "privacy.retentionBody"],
  ["privacy.dataTitle", "privacy.dataBody"],
];

export default function PrivacyScreen() {
  const router = useRouter();
  return (
    <Screen header={<AppBar title={t("privacy.title")} onBack={() => router.back()} />} contentStyle={s.content}>
      <ListGroup>
        {SUMMARY.map(([icon, title, body], i) => (
          <View key={title}>
            {i > 0 ? <Divider inset={ROW_DIVIDER_INSET} /> : null}
            <ListRow icon={icon} iconTone="accent" title={t(body)} subtitle={t(title)} />
          </View>
        ))}
      </ListGroup>
      {BLOCKS.map(([title, body]) => (
        <View key={title} style={s.block}>
          <Text variant="title2" accessibilityRole="header">
            {t(title)}
          </Text>
          <Text variant="body" tone="secondary">
            {t(body)}
          </Text>
        </View>
      ))}
    </Screen>
  );
}

const s = StyleSheet.create({
  content: { gap: space.xl, paddingTop: space.sm, paddingBottom: space.xl },
  block: { gap: space.xs, maxWidth: size.proseMax },
});
