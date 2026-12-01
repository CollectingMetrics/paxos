import { useState, type Ref } from "react";
import { Pressable, TextInput, View, type TextInputProps } from "react-native";
import { t } from "../i18n";
import { fontFace, makeStyles, radius, size, space, typography, useTheme } from "../theme";
import { Icon } from "./Icon";
import { Text } from "./Text";

export type TextFieldProps = Omit<TextInputProps, "style" | "secureTextEntry" | "editable"> & {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  /** Error text (shown in red under the field, replaces helper). */
  error?: string | null;
  helper?: string;
  /** Non-editable prefix chip inside the field, e.g. "+91". */
  prefix?: string;
  /** Password-style field with a show/hide eye toggle. */
  secure?: boolean;
  disabled?: boolean;
  ref?: Ref<TextInput>;
};

/**
 * 52 dp field: surface (Day) / `surfaceRaised` (Night) fill, radius 14, 1 dp `borderStrong` boundary; 2 dp accent when focused,
 * 2 dp red when errored. Label 13/600 above, helper / error below.
 */
export function TextField({ label, value, onChangeText, error, helper, prefix, secure, disabled, onFocus, onBlur, ref, ...rest }: TextFieldProps) {
  const th = useTheme();
  const colors = th.c;
  const s = useStyles();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  const borderColor = error ? colors.sos.text : focused ? colors.accent : colors.borderStrong;
  const message = error || helper;

  return (
    <View style={s.wrap}>
      <Text variant="footnoteStrong" tone="secondary">
        {label}
      </Text>
      <View
        style={[
          s.field,
          { borderColor, borderWidth: focused || error ? space.hairline : size.hairline, backgroundColor: th.name === "light" ? colors.surface : colors.surfaceRaised },
          disabled && s.disabled,
        ]}
      >
        {prefix ? (
          <View style={s.prefix}>
            <Text variant="body" tone="secondary" tabular maxFontSizeMultiplier={1.6}>
              {prefix}
            </Text>
          </View>
        ) : null}
        <TextInput
          ref={ref}
          value={value}
          onChangeText={onChangeText}
          editable={!disabled}
          secureTextEntry={secure ? hidden : false}
          placeholderTextColor={colors.text.tertiary}
          selectionColor={colors.accent}
          cursorColor={colors.accent}
          accessibilityLabel={label}
          accessibilityHint={error ?? helper}
          accessibilityState={{ disabled: !!disabled }}
          allowFontScaling
          maxFontSizeMultiplier={typography.body.maxFontSizeMultiplier}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[s.input, fontFace(typography.body.fontFamily, typography.body.fontWeight), { color: colors.text.primary }]}
          {...rest}
        />
        {secure ? (
          <Pressable
            onPress={() => setHidden((h) => !h)}
            accessibilityRole="button"
            accessibilityLabel={hidden ? t("common.showPassword") : t("common.hidePassword")}
            style={s.eye}
            hitSlop={4}
          >
            <Icon name={hidden ? "eye-outline" : "eye-off-outline"} color={colors.text.secondary} />
          </Pressable>
        ) : null}
      </View>
      {message ? (
        <View style={s.msgRow} accessibilityLiveRegion={error ? "polite" : "none"}>
          {error ? <Icon name="alert-circle" size={size.iconXs} color={colors.sos.text} /> : null}
          <Text variant="footnote" tone={error ? "danger" : "secondary"} style={s.msg}>
            {message}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** Password field: secure + show/hide toggle + password autofill. */
export function PasswordField(props: Omit<TextFieldProps, "secure">) {
  return <TextField autoComplete="password" autoCapitalize="none" autoCorrect={false} textContentType="password" {...props} secure />;
}

/** Indian mobile number: "+91" prefix, digits only, max 10, phone keypad. `value` is the 10 local digits. */
export function PhoneField({ onChangeText, ...props }: Omit<TextFieldProps, "prefix" | "keyboardType">) {
  return (
    <TextField
      autoComplete="tel"
      textContentType="telephoneNumber"
      maxLength={10}
      {...props}
      prefix="+91"
      keyboardType="phone-pad"
      onChangeText={(v) => onChangeText(v.replace(/\D/g, "").slice(0, 10))}
    />
  );
}

const useStyles = makeStyles((th) => ({
  wrap: { gap: space.xs },
  field: {
    minHeight: size.inputHeight,
    borderRadius: radius.control,
    flexDirection: "row",
    alignItems: "center",
  },
  disabled: { opacity: 0.4 },
  prefix: {
    paddingLeft: space.md,
    paddingRight: space.sm,
    borderRightWidth: size.hairline,
    borderRightColor: th.c.border,
    alignSelf: "stretch",
    justifyContent: "center",
  },
  input: {
    flex: 1,
    fontSize: typography.body.fontSize,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  eye: { width: size.touchMin, height: size.touchMin, alignItems: "center", justifyContent: "center" },
  msgRow: { flexDirection: "row", alignItems: "center", gap: space.xxs },
  msg: { flex: 1 },
}));
