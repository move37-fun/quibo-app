/**
 * Docked Toolbar Component (M3)
 *
 * Material Design 3 Docked Toolbar: full-width bar docked above the bottom
 * navigation for primary actions. Aligns with M3 toolbar specs and md.comp.toolbar
 * tokens (container color, spacing, safe area).
 *
 * Specs (m3.material.io/components/toolbars):
 * - Full width, docked to bottom (above bottom nav)
 * - Container: surface container color; supports system window insets
 * - Horizontal and vertical padding from layout tokens
 * - Single or multiple actions in a row with consistent gap
 *
 * @example
 * <DockedToolbar>
 *   <Button mode="contained" onPress={handleSave}>Save</Button>
 *   <Button mode="contained-tonal" onPress={handleCancel}>Cancel</Button>
 * </DockedToolbar>
 */
import React from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Surface } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { layout, spacing } from "../../constants/design";
import { getMdTokens } from "../../constants/tokens";
import { useTheme as useAppTheme } from "../../contexts/ThemeContext";
import { useNavigationBarHeight } from "../../hooks/useNavigationBarHeight";

export interface DockedToolbarProps {
  /**
   * Children (typically Button components).
   */
  children: React.ReactNode;

  /**
   * Optional custom horizontal padding (defaults to max of content min and safe area insets).
   */
  horizontalPadding?: number;

  /**
   * Optional custom bottom offset (defaults to bottomNavHeight + layout.actionBarOffset).
   */
  bottomOffset?: number;

  /**
   * Optional custom top padding (defaults to md.sys.spacing).
   */
  paddingTop?: number;

  /**
   * Optional custom bottom padding (defaults to md.sys.spacing).
   */
  paddingBottom?: number;
}

/**
 * Renders an M3 Docked Toolbar above the bottom navigation.
 * Uses md.comp.toolbar.standard (surface-container) for the bar and respects
 * safe area + navigation bar height for placement.
 */
export function DockedToolbar({
  children,
  horizontalPadding: customHorizontalPadding,
  bottomOffset: customBottomOffset,
  paddingTop: customPaddingTop,
  paddingBottom: customPaddingBottom,
}: DockedToolbarProps) {
  const { colorScheme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const bottomNavHeight = useNavigationBarHeight();
  const md = getMdTokens(colorScheme);

  // M3: horizontal padding = max(content min, safe area)
  const horizontalPadding =
    customHorizontalPadding ??
    Math.max(layout.contentHorizontalPaddingMin, insets.left, insets.right);

  // Vertical padding from M3 spacing (8dp typical for toolbar content)
  const spacingY = md.sys.spacing.sm;
  const paddingTop = customPaddingTop ?? spacingY;
  // Android: add enough bottom padding so toolbar content sits above the system nav bar; iOS uses default or custom.
  const paddingBottom =
    Platform.OS === "android"
      ? Math.max(customPaddingBottom ?? spacingY, (insets.bottom ?? 0) + spacing.md)
      : (customPaddingBottom ?? spacingY);

  // Docked above bottom nav: nav height + optional gap (layout.actionBarOffset)
  const bottomOffset =
    customBottomOffset ?? bottomNavHeight + layout.actionBarOffset;

  // Bar background: M3 docked toolbar uses standard variant (md.comp.toolbar.standard.container.color = surface-container).
  const containerColor = md.comp.toolbar.standard.container.color;

  const childrenArray = React.Children.toArray(children);
  // Same between-space as floating toolbar (8dp) for action spacing.
  const betweenSpace = md.comp.toolbar.floating.container.betweenSpace;
  const shouldStretchChildren =
    childrenArray.length === 1 || childrenArray.length >= 2;

  const clonedChildren = shouldStretchChildren
    ? React.Children.map(children, (child) => {
        if (React.isValidElement(child)) {
          const existingStyle = (child.props as any).style;
          const flexStyle = Array.isArray(existingStyle)
            ? [{ flex: 1 }, ...existingStyle]
            : [{ flex: 1 }, existingStyle];
          return React.cloneElement(child as React.ReactElement<any>, {
            style: flexStyle,
          });
        }
        return child;
      })
    : children;

  return (
    <Surface
      style={[
        styles.container,
        {
          backgroundColor: containerColor,
          bottom: bottomOffset,
          paddingHorizontal: horizontalPadding,
          paddingTop,
          paddingBottom,
        },
      ]}
      elevation={0}
    >
      <View
        style={[
          styles.content,
          { gap: betweenSpace },
          childrenArray.length === 1 && styles.contentSingleButton,
        ]}
      >
        {clonedChildren}
      </View>
    </Surface>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    left: 0,
    right: 0,
  },
  content: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
  },
  contentSingleButton: {
    flexDirection: "row",
    alignItems: "stretch",
  },
});
