/**
 * IconButton — Reusable icon-only button with design tokens and a11y.
 *
 * Wraps react-native-paper IconButton with app defaults: size from design (iconSize),
 * default icon color from theme, and required accessibilityLabel for screen readers.
 * Use for toolbar actions, card actions, dialogs, and map controls.
 *
 * When disabled, Paper always overrides iconColor with theme.colors.onSurfaceDisabled,
 * which can be invisible on non-surface backgrounds (e.g. floating toolbar in dark mode).
 * So when disabled and a custom iconColor is passed, we pass disabled={false} to Paper
 * (so it uses our color) and wrap the button with pointerEvents="none" and a11y state.
 *
 * M3 variants (https://m3.material.io/components/icon-buttons/specs): all supported
 * via the `mode` prop — standard (default), filled (`contained`), filled tonal
 * (`contained-tonal`), outlined (`outlined`). Container/outline colors come from theme.
 */

import React from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import {
  IconButton as PaperIconButton,
  useTheme,
} from "react-native-paper";
import type { IconButtonProps as PaperIconButtonProps } from "react-native-paper";
import { iconSize } from "../../constants/design";

/** M3 icon button variants: standard (no mode), filled, filled tonal, outlined. */
export type IconButtonMode = "outlined" | "contained" | "contained-tonal";

export type IconButtonProps = Omit<
  PaperIconButtonProps,
  "size" | "iconColor" | "accessibilityLabel"
> & {
  /** Material icon name (e.g. "close", "layers"). */
  icon: PaperIconButtonProps["icon"];
  /** Called when the button is pressed. */
  onPress?: PaperIconButtonProps["onPress"];
  /** Size from design tokens (xs/sm/md/lg/xl). Default: md. */
  size?: keyof typeof iconSize | number;
  /** Icon color. Default: theme.colors.onSurface. */
  iconColor?: string;
  /** Required for screen readers (icon-only buttons have no visible label). */
  accessibilityLabel: string;
  /** M3 variant: standard (default), filled (contained), filled tonal (contained-tonal), outlined. */
  mode?: IconButtonMode;
  /** Optional style overrides. */
  style?: StyleProp<ViewStyle>;
};

const SIZE_MAP = iconSize;

/**
 * Icon-only button with design token defaults and required a11y label.
 * Forwards all other Paper IconButton props (containerColor, disabled, etc.).
 *
 * Icon color: when mode is "contained" or "contained-tonal", we do not default
 * iconColor so that Paper's M3 logic applies (e.g. primary icon on surfaceVariant
 * for contained; onSurfaceVariant for contained-tonal). Otherwise default to onSurface.
 */
export function IconButton({
  icon,
  onPress,
  size = "md",
  iconColor: iconColorProp,
  accessibilityLabel,
  style,
  mode,
  disabled,
  ...rest
}: IconButtonProps) {
  const theme = useTheme();
  const resolvedSize =
    typeof size === "string" ? SIZE_MAP[size] ?? iconSize.md : size;
  const usePaperDefaultIconColor =
    mode === "contained" || mode === "contained-tonal";
  const iconColor =
    iconColorProp ??
    (usePaperDefaultIconColor ? undefined : theme.colors.onSurface);

  // Paper overrides iconColor with onSurfaceDisabled when disabled, which can be
  // invisible on e.g. floating toolbar (secondary-container) in dark mode. When we
  // have a custom iconColor (e.g. token disabledColor), pass disabled={false} to
  // Paper so it uses our color, and enforce non-interaction + a11y via wrapper.
  const preserveDisabledColor = Boolean(disabled && iconColor != null);
  const paperDisabled = disabled && !preserveDisabledColor;

  const button = (
    <PaperIconButton
      icon={icon}
      size={resolvedSize}
      onPress={preserveDisabledColor ? undefined : onPress}
      iconColor={iconColor}
      accessibilityLabel={accessibilityLabel}
      style={style}
      mode={mode}
      disabled={paperDisabled}
      accessibilityState={{ disabled }}
      {...rest}
    />
  );

  if (preserveDisabledColor) {
    return <View pointerEvents="none">{button}</View>;
  }

  return button;
}
