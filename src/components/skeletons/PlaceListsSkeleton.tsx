/**
 * Skeleton placeholder for the Saved screen Places tab (place lists + uncategorized).
 * Matches List.Card + List.Group layout and list row structure so the transition to real content does not shift layout.
 */

import React from "react";
import { StyleProp, StyleSheet, View, ViewStyle } from "react-native";
import { useTheme } from "react-native-paper";
import { components, iconSize, spacing } from "../../constants/design";
import { List } from "../lists";
import { SkeletonCircle, SkeletonLine } from "../Skeleton";

const PLACE_LIST_ROW_COUNT = 4;
const TOTAL_ROWS = 1 + PLACE_LIST_ROW_COUNT; // Uncategorized + place lists

export interface PlaceListsSkeletonProps {
  /** Optional style for the List.Card (e.g. sectionCard margin from parent). */
  cardStyle?: StyleProp<ViewStyle>;
}

/**
 * Place lists loading skeleton: one Uncategorized row + N place list rows (icon circle + title + description line).
 * Uses same List.Card and List.Group wrapper as the real list so segment styling and spacing match.
 */
export function PlaceListsSkeleton({ cardStyle }: PlaceListsSkeletonProps) {
  const theme = useTheme();
  const segmentBg =
    (theme.colors as { surfaceContainerLow?: string }).surfaceContainerLow ??
    theme.colors.surfaceVariant;

  const skeletonRow = (
    <View style={[components.listItem.twoLines, styles.rowContent]}>
      <SkeletonCircle size={iconSize.md} style={styles.icon} />
      <View style={styles.textBlock}>
        <SkeletonLine height={16} width="50%" style={styles.titleLine} />
        <SkeletonLine height={12} width="35%" />
      </View>
    </View>
  );

  return (
    <List.Card variant="segmented" style={[styles.card, cardStyle]}>
      <List.Group itemBackgroundColor={segmentBg}>
        {Array.from({ length: TOTAL_ROWS }, (_, i) => (
          <View key={i}>{skeletonRow}</View>
        ))}
      </List.Group>
    </List.Card>
  );
}

const styles = StyleSheet.create({
  card: {},
  rowContent: {},
  icon: {
    marginRight: spacing.sm,
  },
  textBlock: {
    flex: 1,
    justifyContent: "center",
  },
  titleLine: {
    marginBottom: spacing.xs,
  },
});
