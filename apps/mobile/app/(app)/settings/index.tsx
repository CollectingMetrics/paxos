// Settings. Profile header (avatar + Bricolage name + masked phone), grouped lists with
// sentence-case section headers, a neutral outline Log out (red stays reserved for danger) and a version footer.
// logout refuses while an SOS is open (returns false): then we stay here and explain why.
import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { logout } from "../../../src/auth/actions";
import { initials, maskPhone, t } from "../../../src/i18n";
import { isTerminalPhase, useIncident } from "../../../src/store/incident";
import { useSession } from "../../../src/store/session";
import { makeStyles, size, space } from "../../../src/theme";
import {
  AppBar,
  Avatar,
  ConfirmDialog,
  Divider,
  ListGroup,
  ListRow,
  OutlineButton,
  ROW_DIVIDER_INSET,
  Screen,
  SectionHeader,
  Text,
} from "../../../src/ui";

export default function SettingsScreen() {
  const router = useRouter();
  const s = useStyles();
  const user = useSession((st) => st.user);
  const currentIncident = useIncident((st) => st.current);

  const [showLogoutDialog, setShowLogoutDialog] = useState(false);
  const [showBlocked, setShowBlocked] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const isSosOpen = Boolean(currentIncident && !isTerminalPhase(currentIncident.phase));
  const version = Constants.expoConfig?.version ?? "";

  const handleLogoutPress = () => {
    if (isSosOpen) setShowBlocked(true);
    else setShowLogoutDialog(true);
  };

  const handleConfirmLogout = async () => {
    setLoggingOut(true);
    const done = await logout();
    setLoggingOut(false);
    setShowLogoutDialog(false);
    if (done) router.replace("/(auth)/welcome");
    else setShowBlocked(true); // an SOS opened meanwhile: logout refused
  };

  const name = user?.name ?? t("settings.profileFallback");

  return (
    <Screen header={<AppBar title={t("settings.title")} onBack={() => router.back()} />}>
      <View style={s.profile} accessible accessibilityLabel={`${name}, ${user?.phone ? maskPhone(user.phone) : t("settings.noPhone")}`}>
        <Avatar initials={initials(name)} size={size.avatarLg} />
        <View style={s.profileText}>
          <Text variant="title2" numberOfLines={1}>
            {name}
          </Text>
          <Text variant="subhead" tone="secondary" tabular numberOfLines={1}>
            {user?.phone ? maskPhone(user.phone) : t("settings.noPhone")}
          </Text>
        </View>
      </View>

      <View>
        <SectionHeader title={t("settings.sections.safety")} />
        <ListGroup>
          <ListRow
            icon="shield-check"
            iconTone="success"
            title={t("settings.safetyCheck")}
            subtitle={t("settings.safetyCheckRow")}
            onPress={() => router.push("/settings/health")}
          />
          <Divider inset={ROW_DIVIDER_INSET} />
          <ListRow
            icon="account-group"
            iconTone="accent"
            title={t("settings.guardians")}
            subtitle={t("settings.guardiansRow")}
            onPress={() => router.push("/guardians")}
          />
          <Divider inset={ROW_DIVIDER_INSET} />
          <ListRow icon="lock" title={t("privacy.title")} subtitle={t("settings.privacyRow")} onPress={() => router.push("/settings/privacy")} />
        </ListGroup>
      </View>

      <OutlineButton icon="logout" label={t("settings.logOut")} onPress={handleLogoutPress} fullWidth style={s.logout} />

      <Text variant="footnote" tone="tertiary" align="center" tabular style={s.footer}>
        {t("settings.footer", { version })}
      </Text>

      <ConfirmDialog
        visible={showLogoutDialog}
        title={t("settings.logOutDialog.title")}
        body={t("settings.logOutDialog.body")}
        confirmLabel={t("settings.logOutDialog.confirm")}
        cancelLabel={t("settings.logOutDialog.cancel")}
        confirmLoading={loggingOut}
        onConfirm={handleConfirmLogout}
        onCancel={() => setShowLogoutDialog(false)}
      />
      <ConfirmDialog
        visible={showBlocked}
        title={t("settings.logOut")}
        body={t("settings.logOutBlocked")}
        cancelLabel={t("common.ok")}
        onCancel={() => setShowBlocked(false)}
      />
    </Screen>
  );
}

const useStyles = makeStyles(() => ({
  profile: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.xs },
  profileText: { flex: 1, gap: space.hairline },
  logout: { marginTop: space.lg },
  footer: { paddingTop: space.xs },
}));
