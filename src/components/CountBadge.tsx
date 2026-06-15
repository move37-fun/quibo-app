/**
 * CountBadge
 *
 * Small numeric badge for icon buttons (e.g. filter count, route stops count).
 * Renders at top-right of parent; parent must have position: "relative" and overflow: "visible".
 * Matches M3 badge style used on Explore filter button.
 */
import React from "react";
import { StyleSheet, View } from "react-native";
import { Text, useTheme } from "react-native-paper";
import { spacing, typography } from "../constants/design";
import { getMdTokens } from "../constants/tokens";

export interface CountBadgeProps {
  /** Number to display; shows "99+" when greater than maxDisplay. */
  count: number;
  /** Cap for display (default 99). */
  maxDisplay?: number;
  /**
   * Top offset from the parent's top-right anchor.
   * Use context-specific values when icon container geometry differs (e.g. floating toolbar).
   */
  topOffset?: number;
  /** Right offset from the parent's top-right anchor. */
  rightOffset?: number;
}

export function CountBadge({
  count,
  maxDisplay = 99,
  topOffset = -spacing.xs,
  rightOffset = -spacing.xs,
}: CountBadgeProps) {
  const theme = useTheme();
  const md = getMdTokens(theme.dark ? "dark" : "light");

  if (count <= 0) return null;

  const display = count > maxDisplay ? `${maxDisplay}+` : String(count);

  return (
    <View
      style={[
        styles.badge,
        {
          backgroundColor: theme.colors.primary,
          minWidth: md.comp.badge.largeSize,
          height: md.comp.badge.largeSize,
          borderRadius: md.comp.badge.shape,
          paddingHorizontal: md.comp.badge.largeHorizontalPadding,
          top: topOffset,
          right: rightOffset,
        },
      ]}
    >
      <Text
        variant="labelSmall"
        style={[styles.badgeText, { color: theme.colors.onPrimary }]}
      >
        {display}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    ...typography.labelSmall,
  },
});
