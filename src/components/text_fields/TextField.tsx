/**
 * TextField
 *
 * Composes TextInput + optional HelperText with minimal, consistent spacing so the
 * supporting text sits close to the input (avoids Paper's default padding and ad-hoc margins).
 * Supporting text uses M3: 4dp top, 16dp horizontal padding, and md.comp.outlined-text-field
 * supporting-text typography (line-height, size, weight, tracking) and color (on-surface-variant).
 */
import React from "react";
import { Platform, StyleSheet, View, type ViewStyle } from "react-native";
import {
    HelperText,
    TextInput,
    type TextInputProps,
    useTheme,
} from "react-native-paper";
import {
    borderRadius,
    layout,
    spacing,
    typography,
} from "../../constants/design";

export type TextFieldProps = TextInputProps & {
  /** Supporting text shown below the input (info or error). */
  helperText?: string;
  /** 'info' for hint, 'error' for validation. */
  helperType?: "info" | "error";
  /** Style for the wrapper (input + helper). */
  containerStyle?: ViewStyle;
};

/**
 * Text input with optional helper text. Helper uses M3 supporting-text spacing and typography.
 */
export function TextField({
  helperText,
  helperType = "info",
  containerStyle,
  style,
  ...textInputProps
}: TextFieldProps) {
  const theme = useTheme();
  const showHelper = !!helperText;

  // M3 supporting text color: on-surface-variant for info; error uses theme error color.
  const helperColor =
    helperType === "info" ? theme.colors.onSurfaceVariant : undefined;

  return (
    <View style={[styles.container, containerStyle]}>
      <TextInput
        mode="outlined"
        {...textInputProps}
        style={[styles.input, style]}
        contentStyle={
          Platform.OS === "ios"
            ? { paddingVertical: spacing.none }
            : textInputProps.contentStyle
        }
      />
      {showHelper && (
        <HelperText
          type={helperType}
          visible
          padding="none"
          style={[
            styles.helper,
            typography.bodySmall,
            helperColor ? { color: helperColor } : undefined,
          ]}
        >
          {helperText}
        </HelperText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: layout.elementSpacing,
  },
  input: {
    marginBottom: 0,
    borderRadius: borderRadius.xs,
  },
  /** M3: 4dp top, 16dp horizontal padding; typography from typography.bodySmall. */
  helper: {
    marginTop: spacing.xs,
    paddingVertical: 0,
    paddingHorizontal: spacing.md,
    width: "100%",
    textAlign: "left",
  },
});
