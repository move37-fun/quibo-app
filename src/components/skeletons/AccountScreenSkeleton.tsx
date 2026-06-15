/**
 * Skeleton placeholder for the account/profile screen loading state.
 * Reused by AccountScreen (profile data loading) and Profile tab (auth resolving).
 */

import React from "react";
import {
  ScrollView,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from "react-native";
import { SkeletonCircle, SkeletonLine } from "../Skeleton";
import { iconSize, layout, spacing } from "../../constants/design";

export interface AccountScreenSkeletonProps {
  /** Optional style for the ScrollView content container (e.g. paddingBottom for tab vs modal). */
  contentContainerStyle?: StyleProp<ViewStyle>;
}

/** Account/profile loading skeleton: avatar, name lines, and settings list placeholders. */
export function AccountScreenSkeleton({
  contentContainerStyle,
}: AccountScreenSkeletonProps) {
  return (
    <ScrollView
      style={styles.scrollView}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={[
        styles.skeletonContent,
        {
          paddingTop: layout.contentTopSpacing,
          paddingLeft: layout.contentHorizontalPaddingMin,
          paddingRight: layout.contentHorizontalPaddingMin,
        },
        contentContainerStyle,
      ]}
    >
      <View style={styles.identityBlock}>
        <View style={styles.identityRow}>
          <View style={styles.identityAvatar}>
            <SkeletonCircle size={iconSize.xl} />
          </View>
          <View style={styles.identityText}>
            <SkeletonLine
              height={22}
              width="50%"
              style={styles.skeletonLineMargin}
            />
            <SkeletonLine height={16} width="35%" />
          </View>
        </View>
      </View>
      <SkeletonLine
        height={16}
        width="85%"
        style={[styles.skeletonLineBlock, { marginTop: spacing.md, marginBottom: spacing.sm }]}
      />
      <SkeletonLine
        height={14}
        width="60%"
        style={[styles.skeletonLineBlock, { marginBottom: spacing.md }]}
      />
      <View style={styles.listSkeleton}>
        <SkeletonLine height={48} width="100%" />
        <SkeletonLine height={48} width="100%" style={{ marginTop: spacing.sm }} />
        <SkeletonLine height={48} width="100%" style={{ marginTop: spacing.sm }} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollView: {
    flex: 1,
  },
  skeletonContent: {
    paddingBottom: spacing.xl,
  },
  identityBlock: {
    paddingTop: spacing.md,
  },
  identityRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  identityAvatar: {
    marginRight: spacing.md,
  },
  identityText: {
    flex: 1,
  },
  skeletonLineMargin: {
    marginBottom: spacing.xs,
  },
  skeletonLineBlock: {},
  listSkeleton: {
    marginTop: spacing.md,
  },
});
