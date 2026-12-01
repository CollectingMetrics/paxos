// Guardians list. One panel of rows (avatar · Bricolage name · masked phone · status label),
// hairline dividers, periwinkle Add guardian in the footer, a Beacon-motif empty state.
import { useCallback, useState } from "react";
import { RefreshControl, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { fetchGuardians } from "../../../src/guardians/service";
import { t } from "../../../src/i18n";
import { useGuardians } from "../../../src/store/guardians";
import { makeStyles, size, space, useTheme } from "../../../src/theme";
import { AppBar, Divider, EmptyState, ErrorBanner, ErrorState, GuardianRow, ListGroup, PrimaryButton, Screen, Skeleton, Text } from "../../../src/ui";

const MAX_GUARDIANS = 5;

export default function GuardiansListScreen() {
  const router = useRouter();
  const th = useTheme();
  const s = useStyles();
  const { guardians, loading, error } = useGuardians();
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async (silent = false) => {
    await fetchGuardians({ silent });
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadData(false);
      // Poll silently every 5 s while any guardian is still waiting for Telegram.
      const timer = setInterval(() => {
        if (useGuardians.getState().guardians.some((g) => !g.linked)) void loadData(true);
      }, 5_000);
      return () => clearInterval(timer);
    }, [loadData]),
  );

  async function handleRefresh() {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }

  const isAtLimit = guardians.length >= MAX_GUARDIANS;
  const add = () => router.push("/(app)/guardians/new");
  const empty = !loading && guardians.length === 0;

  return (
    <Screen
      header={<AppBar title={t("guardians.list.title")} onBack={() => router.back()} />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={th.c.text.secondary} colors={[th.c.text.secondary]} />}
      footer={
        guardians.length > 0 ? (
          <>
            <PrimaryButton icon="account-plus" label={t("guardians.list.addGuardian")} disabled={isAtLimit} onPress={add} fullWidth />
            {isAtLimit ? (
              <Text variant="footnote" tone="tertiary" align="center">
                {t("guardians.list.limitHelper")}
              </Text>
            ) : null}
          </>
        ) : undefined
      }
    >
      {error && guardians.length > 0 ? (
        <ErrorBanner message={t("guardians.list.cachedError")} action={{ label: t("common.retry"), onPress: () => void loadData() }} />
      ) : null}

      {error && guardians.length === 0 && !loading ? (
        <View style={s.empty}>
          <ErrorState message={t("guardians.list.loadError")} onRetry={() => void loadData()} />
        </View>
      ) : loading && guardians.length === 0 ? (
        <Skeleton variant="row" count={3} />
      ) : empty ? (
        <View style={s.empty}>
          <EmptyState
            icon="account-heart"
            title={t("guardians.list.emptyTitle")}
            body={t("guardians.list.emptyBody")}
            action={{ label: t("guardians.list.addGuardian"), onPress: add }}
          />
        </View>
      ) : (
        <>
          {guardians.length < 2 ? (
            <Text variant="subhead" tone="secondary">
              {t("guardians.list.intro")}
            </Text>
          ) : null}
          <ListGroup>
            {guardians.map((g, i) => (
              <View key={g.id}>
                {i > 0 ? <Divider inset={space.md + size.touchMin + space.md} /> : null}
                <GuardianRow guardian={g} onPress={() => router.push(`/(app)/guardians/${g.id}`)} />
              </View>
            ))}
          </ListGroup>
        </>
      )}
    </Screen>
  );
}

const useStyles = makeStyles(() => ({
  empty: { flex: 1, justifyContent: "center" },
}));
