/**
 * Tabs – M3-style horizontal tabs with animated underline indicator.
 *
 * Shared between SavedScreen and MyGuidesScreen. Reusable for any list of
 * tab labels with a single selected value. Props can be extended later to
 * support Primary vs Secondary styling (e.g. variant).
 */
import React, { useEffect } from "react";
import {
    LayoutChangeEvent,
    StyleProp,
    StyleSheet,
    View,
    ViewStyle,
} from "react-native";
import { Text, TouchableRipple, useTheme } from "react-native-paper";
import Animated, {
    Easing,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";
import {
    borderRadius,
    duration,
    easing,
    layout,
    spacing,
} from "../../constants/design";

/** Single tab definition: value (id), label text, and optional disabled state. */
export interface TabItem<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

/** Props for the Tabs component. Generic T allows type-safe tab values. */
export interface TabsProps<T extends string> {
  /** List of tab items to render. */
  tabs: TabItem<T>[];
  /** Currently selected tab value. */
  value: T;
  /** Called when the user selects a different tab. */
  onValueChange: (value: T) => void;
  /** Extra top padding for the tab row. */
  paddingTop?: number;
  /** Optional container style override. */
  style?: StyleProp<ViewStyle>;
}

/**
 * Renders a row of tabs with an animated underline under the selected tab.
 * Uses Reanimated for smooth indicator transitions when the selection changes.
 */
export function Tabs<T extends string>({
  tabs,
  value,
  onValueChange,
  paddingTop = 0,
  style,
}: TabsProps<T>) {
  const theme = useTheme();
  const tabRowWidth = useSharedValue(0);
  const activeIndex = tabs.findIndex((t) => t.value === value);
  const indicatorIndex = useSharedValue(activeIndex >= 0 ? activeIndex : 0);

  // Animate indicator to the new tab when `value` changes (M3 motion tokens).
  useEffect(() => {
    const idx = tabs.findIndex((t) => t.value === value);
    indicatorIndex.value = withTiming(idx >= 0 ? idx : 0, {
      duration: duration.short4,
      easing: Easing.bezier(...easing.emphasizedDecelerate),
    });
  }, [value, tabs, indicatorIndex]);

  // Capture tab row width so the indicator can be sized and positioned correctly.
  const onTabRowLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0) tabRowWidth.value = w;
  };

  // Indicator width = row width / tab count; position = index * tab width.
  const indicatorAnimatedStyle = useAnimatedStyle(() => {
    const w = tabRowWidth.value || 1;
    const tabW = w / tabs.length;
    return {
      width: tabW,
      left: indicatorIndex.value * tabW,
    };
  });

  return (
    <View
      style={[styles.container, { paddingTop }, style]}
      onLayout={onTabRowLayout}
    >
      <View style={tabStyles.tabRow}>
        {tabs.map(({ value: tabValue, label, disabled }) => {
          const selected = value === tabValue;
          return (
            <TouchableRipple
              key={tabValue}
              onPress={() => onValueChange(tabValue)}
              disabled={disabled}
              style={tabStyles.tabTouchable}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
            >
              <View style={tabStyles.tabInner}>
                <Text
                  variant="labelLarge"
                  style={[
                    tabStyles.tabLabel,
                    {
                      color: selected
                        ? theme.colors.primary
                        : theme.colors.onSurfaceVariant,
                    },
                    disabled && { opacity: 0.5 },
                  ]}
                >
                  {label}
                </Text>
              </View>
            </TouchableRipple>
          );
        })}
      </View>
      <View style={[tabStyles.indicatorTrack, { pointerEvents: "none" }]}>
        <Animated.View
          style={[
            tabStyles.indicator,
            { backgroundColor: theme.colors.primary },
            indicatorAnimatedStyle,
          ]}
        />
      </View>
      <View
        style={[
          tabStyles.divider,
          { backgroundColor: theme.colors.outlineVariant },
        ]}
      />
    </View>
  );
}

const tabStyles = StyleSheet.create({
  tabRow: {
    flexDirection: "row",
    minHeight: layout.touchTargetMinSize,
  },
  tabTouchable: {
    flex: 1,
  },
  tabInner: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  tabLabel: {},
  /** Wrapper for the animated underline so it sits under the tab row. */
  indicatorTrack: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: spacing.xs,
    flexDirection: "row",
  },
  indicator: {
    position: "absolute",
    bottom: 0,
    height: spacing.xs,
    borderRadius: borderRadius.none,
  },
  /** Thin line below the indicator (M3-style). */
  divider: {
    height: layout.hairlineWidth,
    marginTop: spacing.none,
  },
});

const styles = StyleSheet.create({
  container: {},
});
