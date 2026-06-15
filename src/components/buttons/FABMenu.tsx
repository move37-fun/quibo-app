/**
 * FAB Menu
 *
 * Reusable FAB menu: main FAB toggles open/closed; when open, shows a stack of
 * extended FABs (icon + label) above it with backdrop. Use for 1–N secondary actions
 * (e.g. Add, Reorder). Rendered in a Portal; positioning matches app FAB placement
 * (e.g. 16dp from right + safe area).
 *
 * @see https://m3.material.io/components/extended-fab/specs
 */

import React, { useCallback, useEffect, useState } from "react";
import { Animated, Pressable, StyleSheet, View } from "react-native";
import { FAB, Portal, useTheme } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  duration,
  getMotionEasing,
  FAB_BORDER_RADIUS,
  layout,
  spacing,
} from "../../constants/design";
import { useTheme as useAppTheme } from "../../contexts/ThemeContext";
import { useAnimatedValue } from "../../hooks/useAnimatedValue";
import { useTranslation } from "../../hooks/useTranslation";

/** Vertical gap between extended FABs. */
const ACTION_GAP = spacing.sm;
/** Opacity of the scrim when menu is open. */
const BACKDROP_OPACITY = 0.32;

/** Single action in the FAB menu (extended FAB with icon + label). */
export interface FABMenuAction {
  /** Material icon name (e.g. "plus", "reorder-horizontal"). */
  icon: string;
  /** Label shown next to the icon. */
  label: string;
  /** Called when the action is pressed; menu closes automatically. */
  onPress: () => void;
  /** When true, action is disabled and dimmed. */
  disabled?: boolean;
  /** Override for screen readers; defaults to `label`. */
  accessibilityLabel?: string;
}

export interface FABMenuProps {
  /** Distance from bottom (e.g. bottom bar height + spacing). */
  bottom: number;
  /** Extra distance from right before safe area (default: spacing.md). */
  right?: number;
  /** Actions from bottom to top: index 0 is closest to the main FAB. */
  actions: FABMenuAction[];
  /** Main FAB accessibility label. */
  accessibilityLabel?: string;
}

export function FABMenu({
  bottom,
  right = spacing.md,
  actions,
  accessibilityLabel,
}: FABMenuProps) {
  const theme = useTheme();
  const { themeColors } = useAppTheme();
  const { translations } = useTranslation();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const resolvedAccessibilityLabel =
    accessibilityLabel ?? translations.common.actions;

  /** 0 = hidden, 1 = visible; drives backdrop opacity. */
  const backdropAnim = useAnimatedValue(0);
  /** 0 = closed, 1 = open; drives extended FAB translateY and opacity. */
  const openAnim = useAnimatedValue(0);

  /** Animate backdrop and extended FABs in/out when open state changes (M3 motion tokens). */
  const motionEasing = getMotionEasing("emphasizedDecelerate");
  useEffect(() => {
    if (open) {
      Animated.parallel([
        Animated.timing(backdropAnim, {
          toValue: 1,
          duration: duration.medium2,
          easing: motionEasing,
          useNativeDriver: true,
        }),
        Animated.timing(openAnim, {
          toValue: 1,
          duration: duration.medium2,
          easing: motionEasing,
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(backdropAnim, {
          toValue: 0,
          duration: duration.medium2,
          easing: getMotionEasing("emphasizedAccelerate"),
          useNativeDriver: true,
        }),
        Animated.timing(openAnim, {
          toValue: 0,
          duration: duration.medium2,
          easing: getMotionEasing("emphasizedAccelerate"),
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [open, backdropAnim, openAnim, motionEasing]);

  const toggle = useCallback(() => setOpen((o) => !o), []);
  const close = useCallback(() => setOpen(false), []);

  /** Shared style for all extended FABs (surface container, rounded). */
  const extendedStyle = {
    backgroundColor: themeColors.surfaceContainerHigh,
    borderRadius: FAB_BORDER_RADIUS,
  };

  const paddingRight = (right ?? spacing.md) + insets.right;

  return (
    <Portal>
      {/* Full-screen container; FABs anchored bottom-right with bottom/right padding. */}
      <View
        style={[
          StyleSheet.absoluteFill,
          {
            justifyContent: "flex-end",
            alignItems: "flex-end",
            paddingBottom: bottom,
            paddingRight,
            pointerEvents: "box-none",
          },
        ]}
      >
        {/* Scrim behind menu; tap to close. */}
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: theme.colors.scrim ?? "#000",
              opacity: backdropAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, BACKDROP_OPACITY],
              }),
              pointerEvents: open ? "auto" : "none",
            },
          ]}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={close} />
        </Animated.View>

        {/* Stack of extended FABs (above) + main FAB (bottom). */}
        <View style={[styles.stack, { pointerEvents: "box-none" }]}>
          {/* Reverse so action[0] is visually closest to main FAB; each animates from closedOffset → 0. */}
          {[...actions].reverse().map((action, reversedIndex) => {
            const index = actions.length - 1 - reversedIndex;
            /** Y offset when closed (stacked below main FAB). */
            const closedOffset =
              layout.fabMenuGapAboveMain +
              (index + 1) * layout.extendedFabHeight +
              index * ACTION_GAP;
            const translateY = openAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [closedOffset, 0],
            });
            const handlePress = () => {
              setOpen(false); // Close before invoking so UI updates immediately.
              action.onPress();
            };
            return (
              <Animated.View
                key={`${action.icon}-${action.label}-${index}`}
                style={[
                  styles.actionWrap,
                  {
                    bottom:
                      layout.extendedFabHeight +
                      layout.fabMenuGapAboveMain +
                      index * (layout.extendedFabHeight + ACTION_GAP),
                  },
                  {
                    opacity: openAnim,
                    transform: [{ translateY }],
                  },
                  { pointerEvents: open ? "auto" : "none" },
                ]}
              >
                <View style={styles.extendedWrap}>
                  <FAB
                    icon={action.icon as any}
                    label={action.label}
                    onPress={handlePress}
                    disabled={action.disabled}
                    style={[extendedStyle, action.disabled && { opacity: 0.5 }]}
                    color={theme.colors.onSurfaceVariant}
                    accessibilityLabel={
                      action.accessibilityLabel ?? action.label
                    }
                  />
                </View>
              </Animated.View>
            );
          })}

          {/* Main FAB: toggles open/closed; shows plus when closed, close when open. */}
          <FAB
            icon={open ? "close" : "plus"}
            onPress={toggle}
            style={[
              styles.mainFab,
              {
                backgroundColor: theme.colors.primary,
                borderRadius: FAB_BORDER_RADIUS,
              },
            ]}
            color={theme.colors.onPrimary}
            accessibilityLabel={resolvedAccessibilityLabel}
            accessibilityState={{ expanded: open }}
          />
        </View>
      </View>
    </Portal>
  );
}

const styles = StyleSheet.create({
  /** Column of FABs aligned to the right. */
  stack: {
    alignItems: "flex-end",
  },
  /** Each extended FAB positioned absolutely above the main FAB. */
  actionWrap: {
    position: "absolute",
    right: 0,
  },
  extendedWrap: {
    alignSelf: "flex-end",
  },
  mainFab: {
    marginTop: spacing.none,
  },
});
