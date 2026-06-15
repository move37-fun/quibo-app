/**
 * Alert
 *
 * Reusable alert/inline notice with optional icon. Supports variants: info (brand),
 * danger, success, warning, and neutral. Uses app theme colors for consistency.
 * Exposes `accessibilityRole="alert"` for screen readers.
 */

import { MaterialCommunityIcons } from "@expo/vector-icons";
import React, { ReactNode } from "react";
import { StyleSheet, View, ViewStyle } from "react-native";
import { Text } from "react-native-paper";
import {
    borderRadius,
    iconSize,
    spacing,
    typography,
} from "../../constants/design";
import { withOpacity } from "../../constants/theme";
import { useTheme as useAppTheme } from "../../contexts/ThemeContext";

/** Visual variants; each maps to theme colors (e.g. error, success, alert). */
export type AlertVariant =
  | "info"
  | "danger"
  | "success"
  | "warning"
  | "neutral";

export interface AlertProps {
  /** Visual style: info (brand), danger, success, warning, or neutral */
  variant: AlertVariant;
  /** Short heading (e.g. "Info alert!") */
  title: string;
  /** Body content (description) */
  children: ReactNode;
  /**
   * Icon to show. Omit or pass a glyph name / ReactNode to show an icon.
   * Pass false to hide the icon. Default is the info-circle outline.
   */
  icon?: keyof typeof MaterialCommunityIcons.glyphMap | ReactNode | false;
  /** Optional style for the root container */
  style?: ViewStyle;
}

/** Default icon when none is provided and icon is not explicitly disabled. */
const DEFAULT_ICON: keyof typeof MaterialCommunityIcons.glyphMap =
  "information-outline";

export function Alert({
  variant,
  title,
  children,
  icon = DEFAULT_ICON,
  style,
}: AlertProps) {
  const { themeColors } = useAppTheme();

  const showIcon = icon !== false;

  /** Resolve background and text colors from variant and theme. */
  const { backgroundColor, textColor } = (() => {
    switch (variant) {
      case "info":
        return {
          backgroundColor: withOpacity(themeColors.primary, 0.12),
          textColor: themeColors.primary,
        };
      case "danger":
        return {
          backgroundColor: themeColors.errorContainer,
          textColor: themeColors.error,
        };
      case "success":
        return {
          backgroundColor: themeColors.successContainer,
          textColor: themeColors.success,
        };
      case "warning":
        return {
          backgroundColor: themeColors.alertContainer,
          textColor: themeColors.alert,
        };
      case "neutral":
        return {
          backgroundColor: themeColors.surfaceContainerHigh,
          textColor: themeColors.onSurface,
        };
    }
  })();

  const iconColor = textColor;

  return (
    <View
      style={[styles.root, { backgroundColor }, style]}
      accessibilityRole="alert"
    >
      {showIcon && (
        <View style={styles.iconWrap}>
          {/* Custom ReactNode icon, or MaterialCommunityIcons glyph by name */}
          {typeof icon === "object" && icon !== null ? (
            icon
          ) : (
            <MaterialCommunityIcons
              name={
                (typeof icon === "string"
                  ? icon
                  : DEFAULT_ICON) as keyof typeof MaterialCommunityIcons.glyphMap
              }
              size={iconSize.sm}
              color={iconColor}
            />
          )}
        </View>
      )}
      <View style={styles.textContainer}>
        <Text variant="bodyMedium" style={[styles.title, { color: textColor }]}>
          <Text variant="bodyMedium" style={styles.titleBold}>
            {title}
          </Text>{" "}
          {children}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  /** Row layout: icon + text, with padding and rounded corners. */
  root: {
    flexDirection: "row",
    alignItems: "flex-start",
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderRadius: borderRadius.sm,
  },
  /** Aligns icon with first line of text; small top offset for visual balance. */
  iconWrap: {
    marginRight: spacing.sm,
    marginTop: spacing.xs / 2,
  },
  /** Takes remaining space so title + body wrap correctly. */
  textContainer: {
    flex: 1,
  },
  /** Inline title + body in one Text with wrapping. */
  title: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  /** Medium weight for the title segment (M3 label/title scale; we use 500 as closest to semi-bold). */
  titleBold: {
    fontWeight: typography.titleMedium.fontWeight,
  },
});
