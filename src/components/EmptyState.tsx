/**
 * EmptyState
 *
 * Reusable empty-state layout for lists/screens with no content. Matches the review empty
 * state used in GuideScreen (CommentsList). No card or background – content sits on the
 * parent's background. No enter animation so empty states don't blink while pages load.
 *
 * Layout: centered icon (64px), title (titleMedium), optional message (bodyMedium, centered),
 * optional actions (e.g. Button) below. Spacing: paddingVertical 48, paddingHorizontal 24,
 * title marginTop 16, message marginTop 8. Icon and text use theme onSurfaceVariant.
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, StyleProp, View, ViewStyle } from "react-native";
import { Text, useTheme } from "react-native-paper";
import { iconSize, spacing } from "../constants/design";

export interface EmptyStateProps {
  /** MaterialCommunityIcons icon name (e.g. "comment-outline", "map-marker-off") */
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  /** Short heading shown below the icon */
  title: string;
  /** Optional body text; centered below title */
  message?: string;
  /** Optional action(s) rendered below message (e.g. Button) */
  children?: React.ReactNode;
  /** Style applied to the outer wrapper View */
  style?: StyleProp<ViewStyle>;
  /** Style applied to the inner content container (icon + title + message + actions) */
  contentContainerStyle?: ViewStyle;
}

/**
 * Renders a centered empty state with icon, title, optional message, and optional actions.
 */
export function EmptyState({
  icon,
  title,
  message,
  children,
  style,
  contentContainerStyle,
}: EmptyStateProps) {
  const theme = useTheme();
  return (
    <View style={[styles.wrapper, style]}>
      <View style={[styles.container, contentContainerStyle]}>
        <MaterialCommunityIcons
        name={icon}
        size={iconSize.xl}
        color={theme.colors.onSurfaceVariant}
      />
        <Text
          variant="titleMedium"
          style={[styles.title, { color: theme.colors.onSurfaceVariant }]}
        >
          {title}
        </Text>
        {message ? (
          <Text
            variant="bodyMedium"
            style={[styles.message, { color: theme.colors.onSurfaceVariant }]}
          >
            {message}
          </Text>
        ) : null}
        {children ? <View style={styles.actions}>{children}</View> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {},
  container: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: spacing.xxxl, // 48
    paddingHorizontal: spacing.lg, // 24
  },
  /** Full width so multi-line title wraps and stays centered. */
  title: {
    marginTop: spacing.md, // 16
    textAlign: "center",
    alignSelf: "stretch",
  },
  message: {
    marginTop: spacing.sm, // 8
    textAlign: "center",
    alignSelf: "stretch",
  },
  /** Wraps optional action(s); full width, centered */
  actions: {
    marginTop: spacing.md,
    alignSelf: "stretch",
    alignItems: "center",
  },
});
