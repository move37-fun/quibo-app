/**
 * Floating Toolbar Component (M3)
 *
 * Renders a centered bottom bar (md.sys.color.secondary-container, pill shape,
 * md.comp.toolbar.floating tokens) and lays out children with the standard
 * between-space. Optionally shows a FAB next to the bar (e.g. for the primary action).
 *
 * @see https://m3.material.io/components/toolbars/specs
 */
import React, { type ReactNode } from "react";
import {
  type LayoutChangeEvent,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import { FAB, Surface, useTheme } from "react-native-paper";
import { elevation, elevationLevel, layout, spacing } from "../../constants/design";
import { getMdTokens } from "../../constants/tokens";

/** Optional FAB rendered next to the toolbar (trailing); uses vibrant variant (tertiary container) per M3. */
export interface FloatingToolbarFabProps {
  icon: string;
  onPress: () => void;
  accessibilityLabel: string;
  /** If set, renders an extended FAB with this label. */
  label?: string;
}

export interface FloatingToolbarProps {
  /** Icon buttons or other content; spaced with md.comp.toolbar.floating.container.betweenSpace. */
  children: ReactNode;
  /** Distance from bottom of screen in px (e.g. bottomNavHeight + spacing.md, or insets.bottom + spacing.md). */
  bottomOffset: number;
  /** Optional FAB next to the bar (e.g. start navigation); rendered trailing with gap from bar. */
  fab?: FloatingToolbarFabProps;
  /** Optional ref and onLayout for spotlight overlay to measure the FAB (e.g. onboarding step). */
  fabSpotlightRef?: React.RefObject<View | null>;
  fabSpotlightOnLayout?: (event: LayoutChangeEvent) => void;
  /** Optional style for the wrapper View (positioning only; bar style is fixed by M3 tokens). */
  style?: ViewStyle;
}

/**
 * M3 floating toolbar: centered bar (secondary-container), with gap between children.
 * When fab is provided, the FAB uses the vibrant variant (tertiary); row layout: bar + gap + FAB, centered.
 */
export function FloatingToolbar({
  children,
  bottomOffset,
  fab,
  fabSpotlightRef,
  fabSpotlightOnLayout,
  style,
}: FloatingToolbarProps) {
  const theme = useTheme();
  const md = getMdTokens(theme.dark ? "dark" : "light");
  const betweenSpace = md.comp.toolbar.floating.container.betweenSpace;

  const bar = (
    <Surface
      style={[
        styles.toolbar,
        {
          backgroundColor: md.comp.toolbar.floating.container.color,
          paddingHorizontal: spacing.sm,
          borderRadius: md.comp.toolbar.floating.container.shape,
          gap: betweenSpace,
        },
      ]}
      elevation={elevationLevel.level1}
    >
      {children}
    </Surface>
  );

  return (
    <View
      style={[
        styles.wrapper,
        { bottom: bottomOffset, pointerEvents: "box-none" },
        style,
      ]}
    >
      <View style={[styles.row, { gap: betweenSpace }]}>
        {bar}
        {fab != null && (() => {
          const fabNode = (
            <FAB
              icon={fab.icon}
              label={fab.label}
              onPress={fab.onPress}
              accessibilityLabel={fab.accessibilityLabel}
              style={[
                styles.fab,
                {
                  borderRadius: md.comp.fab.small.containerShape,
                  backgroundColor: md.comp.toolbar.floating.fab.vibrant.container.color,
                },
              ]}
              color={md.comp.toolbar.floating.fab.vibrant.icon.color}
            />
          );
          if (fabSpotlightRef != null && fabSpotlightOnLayout != null) {
            return (
              <View
                ref={fabSpotlightRef}
                onLayout={fabSpotlightOnLayout}
                collapsable={false}
              >
                {fabNode}
              </View>
            );
          }
          return fabNode;
        })()}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  /** Absolute bottom bar + FAB; zIndex so it stays above scrollable content (e.g. in modals). */
  wrapper: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 10,
  },
  /** Row of bar + optional FAB; gap between them from md.comp.toolbar.floating.container.betweenSpace. */
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  /** M3 floating bar: width fits content; rounded shape per tokens; elevation from design. */
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    height: layout.appBarHeight,
    ...elevation.level1,
  },
  /** FAB next to toolbar: elevation per app FAB guidelines. */
  fab: {
    ...elevation.level3,
  },
});
