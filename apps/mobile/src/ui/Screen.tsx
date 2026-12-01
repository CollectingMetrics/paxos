import { StatusBar } from "expo-status-bar";
import type { ReactElement, ReactNode } from "react";
import {
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  View,
  type RefreshControlProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";
import { space, ThemeScope, useTheme } from "../theme";

export type ScreenProps = {
  children: ReactNode;
  /** Render content in a ScrollView (default true). */
  scroll?: boolean;
  /** Wrap in KeyboardAvoidingView (forms). Default false. */
  keyboard?: boolean;
  /** Safe-area edges to pad. Default all four. */
  edges?: readonly Edge[];
  /** Fixed header above the content (usually <AppBar/>). */
  header?: ReactNode;
  /** Sticky footer, stays above the keyboard (primary actions in the thumb zone). */
  footer?: ReactNode;
  /** Side gutters of 20 dp on the content (default true). */
  padded?: boolean;
  /**
 * The SOS place: full-bleed `sos.surface`, always dark, light status bar, and every child component switches to the
 * SOS palette (white primary pill, white outline, white text). Gutters stay on.
 */
  sos?: boolean;
  /** Pull-to-refresh (scroll only). */
  refreshControl?: ReactElement<RefreshControlProps>;
  /** Background colour override (theme token). Defaults to the theme `bg`. */
  background?: string;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
};

/** Root of every screen: safe area, themed background + status bar, gutters, optional scroll + keyboard avoidance. */
export function Screen(props: ScreenProps) {
  if (props.sos) {
    return (
      <ThemeScope scheme="sos">
        <ScreenBody {...props} />
      </ThemeScope>
    );
  }
  return <ScreenBody {...props} />;
}

function ScreenBody({
  children,
  scroll = true,
  keyboard = false,
  edges = ["top", "bottom", "left", "right"],
  header,
  footer,
  padded = true,
  refreshControl,
  background,
  contentStyle,
  testID,
}: ScreenProps) {
  const th = useTheme();
  const pad = padded ? s.padded : undefined;
  const body = scroll ? (
    <ScrollView
      style={s.flex}
      contentContainerStyle={[s.scrollContent, pad, contentStyle]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={refreshControl}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[s.flex, pad, contentStyle]}>{children}</View>
  );

  const inner = (
    <>
      {header}
      {body}
      {footer ? <View style={s.footer}>{footer}</View> : null}
    </>
  );

  return (
    <SafeAreaView style={[s.flex, { backgroundColor: background ?? th.c.bg }]} edges={edges} testID={testID}>
      <StatusBar style={th.statusBar} />
      {keyboard ? (
        <KeyboardAvoidingView style={s.flex} behavior="height">
          {inner}
        </KeyboardAvoidingView>
      ) : (
        inner
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  padded: { paddingHorizontal: space.gutter },
  scrollContent: { flexGrow: 1, paddingVertical: space.md, gap: space.md },
  footer: { paddingHorizontal: space.gutter, paddingTop: space.sm, paddingBottom: space.md, gap: space.xs },
});
