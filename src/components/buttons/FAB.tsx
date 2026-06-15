/**
 * FAB — Floating Action Button (M3).
 *
 * Reusable FAB for primary screen actions. Supports M3 variants: surface, primary,
 * secondary, tertiary. Position via `bottom` (e.g. bottomNavHeight + spacing.md).
 *
 * @see https://m3.material.io/components/floating-action-button/specs
 */

import React from "react";
import { StyleSheet, type ViewStyle } from "react-native";
import { FAB as PaperFAB, useTheme } from "react-native-paper";
import { elevation, spacing } from "../../constants/design";
import { getMdTokens } from "../../constants/tokens";

/** M3 FAB color variants. Maps to container + content colors per spec. */
export type FABVariant = "surface" | "primary" | "secondary" | "tertiary";

/** Shape: default uses M3 rounded rectangle; circle is fully rounded. */
export type FABShape = "default" | "circle";

export interface FABProps {
  /** Material icon name (e.g. "plus"). */
  icon: string;
  /** Called when the FAB is pressed. */
  onPress: () => void;
  /** Accessibility label (required for icon-only FAB). */
  accessibilityLabel: string;
  /** Optional label for extended FAB (icon + text). */
  label?: string;
  /** M3 variant: surface, primary, secondary, tertiary. Ignored if backgroundColor/color are set. */
  variant?: FABVariant;
  /** Distance from bottom in px (e.g. bottomNavHeight + spacing.md, or insets.bottom + spacing.md in modals). */
  bottom: number;
  /** Optional style overrides (merged with position and variant styles). */
  style?: ViewStyle;
  /** When "circle", use fully rounded shape. Default: M3 rounded rectangle. */
  shape?: FABShape;
  /** Override background color. */
  backgroundColor?: string;
  /** Override icon/label color. */
  color?: string;
}

/** M3 FAB variant → theme color keys (container background, icon/label content). */
const VARIANT_COLORS: Record<FABVariant, { container: string; content: string }> = {
  surface: { container: "surfaceContainerHighest", content: "onSurface" },
  primary: { container: "primaryContainer", content: "onPrimaryContainer" },
  secondary: { container: "secondaryContainer", content: "onSecondaryContainer" },
  tertiary: { container: "tertiaryContainer", content: "onTertiaryContainer" },
};

/** Half of FAB height for full circle shape (56dp → 28dp radius). */
const CIRCLE_BORDER_RADIUS = 28;

/** FAB with M3 variants and consistent positioning; use for screen-level primary actions. */
export function FAB({
  icon,
  onPress,
  accessibilityLabel,
  label,
  variant = "primary",
  bottom,
  style,
  shape = "default",
  backgroundColor: backgroundColorOverride,
  color: colorOverride,
}: FABProps) {
  const theme = useTheme();
  const md = getMdTokens(theme.dark ? "dark" : "light");
  const colors = theme.colors as unknown as Record<string, string>;
  const { container: containerKey, content: contentKey } = VARIANT_COLORS[variant];
  const backgroundColor = backgroundColorOverride ?? colors[containerKey];
  const color = colorOverride ?? colors[contentKey];
  const borderRadius =
    shape === "circle" ? CIRCLE_BORDER_RADIUS : md.comp.fab.small.containerShape;

  return (
    <PaperFAB
      icon={icon}
      label={label}
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.fab,
        {
          bottom,
          backgroundColor,
          borderRadius,
          ...elevation.level3,
        },
        style,
      ]}
      color={color}
    />
  );
}

const styles = StyleSheet.create({
  /** Base position: absolute, right-aligned; bottom and colors set from props. */
  fab: {
    position: "absolute",
    right: spacing.md,
  },
});
