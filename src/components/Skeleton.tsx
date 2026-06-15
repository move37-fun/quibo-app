/**
 * Skeleton loading placeholders with shimmer animation.
 * Provides block, line, and circle variants for content loading states.
 */

import React, { useEffect, useMemo } from "react";
import {
  DimensionValue,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from "react-native";
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useTheme } from "react-native-paper";
import {
  borderRadius,
  duration,
  easing,
  spacing,
} from "../constants/design";

/** Props for the base skeleton block (rectangular placeholder with shimmer). */
interface SkeletonBlockProps {
  width?: DimensionValue;
  height?: DimensionValue;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Base skeleton block: a rectangular placeholder with an animated shimmer
 * that sweeps left-to-right. Used as the building block for line and circle variants.
 */
export function SkeletonBlock({
  width = "100%",
  height = spacing.md,
  borderRadius: borderRadiusProp = borderRadius.sm,
  style,
}: SkeletonBlockProps) {
  const theme = useTheme();
  const progress = useSharedValue(0);

  useEffect(() => {
    // Loop: animate 0→1 (M3 duration.extraLong4), then restart from 0 (no reverse).
    // M3 standardDecelerate softens the sweep so it doesn't feel linear.
    progress.value = withRepeat(
      withTiming(1, {
        duration: duration.extraLong4,
        easing: Easing.bezier(...easing.standardDecelerate),
      }),
      -1,
      false,
    );
  }, [progress]);

  // Shimmer travel distance: scale with block width when numeric, else fixed
  const shimmerRange = useMemo(() => {
    if (typeof width === "number") {
      return Math.max(160, width * 1.5);
    }
    return 320;
  }, [width]);

  // Shimmer band width: proportional to block width when numeric
  const shimmerWidth = useMemo(() => {
    if (typeof width === "number") {
      return Math.max(120, Math.floor(width * 0.4));
    }
    return 160;
  }, [width]);

  const shimmerBandColor = `${theme.colors.surface}E6`;

  const shimmerAnimatedStyle = useAnimatedStyle(() => ({
    width: shimmerWidth,
    borderRadius: borderRadiusProp,
    backgroundColor: shimmerBandColor,
    opacity: interpolate(progress.value, [0, 0.5, 1], [0, 0.6, 0]),
    transform: [
      {
        translateX: interpolate(progress.value, [0, 1], [-shimmerRange, shimmerRange]),
      },
    ],
  }));

  return (
    <View
      style={[
        styles.container,
        {
          width,
          height,
          borderRadius: borderRadiusProp,
          backgroundColor: theme.colors.surfaceVariant,
        },
        style,
      ]}
    >
      <Animated.View
        style={[styles.shimmer, shimmerAnimatedStyle, { pointerEvents: "none" }]}
      />
    </View>
  );
}

/** Props for a thin line-style skeleton (e.g. text lines). */
interface SkeletonLineProps {
  width?: DimensionValue;
  height?: DimensionValue;
  style?: StyleProp<ViewStyle>;
}

/**
 * Line-style skeleton: thin block with small border radius.
 * Good for simulating text lines or list rows.
 */
export function SkeletonLine({
  width = "100%",
  height = borderRadius.md,
  style,
}: SkeletonLineProps) {
  // Cap radius so short lines stay pill-shaped, not circular (max 6dp).
  const radius =
    typeof height === "number" ? Math.min(6, Math.floor(height / 2)) : 6;
  return (
    <SkeletonBlock
      width={width}
      height={height}
      borderRadius={radius}
      style={style}
    />
  );
}

/** Props for a circular skeleton (e.g. avatars). */
interface SkeletonCircleProps {
  size?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Circle skeleton: square block with 50% border radius.
 * Typically used for avatars or icon placeholders.
 */
export function SkeletonCircle({ size = spacing.xl, style }: SkeletonCircleProps) {
  return (
    <SkeletonBlock
      width={size}
      height={size}
      borderRadius={Math.floor(size / 2)}
      style={style}
    />
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: "hidden", // Clip shimmer to block bounds
  },
  shimmer: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
  },
});
