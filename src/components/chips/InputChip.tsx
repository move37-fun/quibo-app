/**
 * M3 input chip: represents a selected input (e.g. contact, tag) with optional trailing remove.
 * Flat or outlined; use onClose to show the close icon and make the chip removable.
 * @see https://m3.material.io/components/chips/specs
 */
import React from "react";
import { Chip, useTheme } from "react-native-paper";
import { getInputChipStyles } from "../../constants/tokens";

type PaperChipProps = React.ComponentProps<typeof Chip>;

export interface InputChipProps
  extends Omit<
    PaperChipProps,
    "mode" | "showSelectedOverlay" | "style" | "textStyle" | "selected"
  > {
  /** Called when the chip is pressed. */
  onPress?: () => void;
  /** Called when the trailing close icon is pressed; when set, close icon is shown. */
  onClose?: () => void;
  /** Chip label (or use children for custom content). */
  children: React.ReactNode;
  /** Use compact height. */
  compact?: boolean;
  /** Use outlined variant instead of flat. */
  outlined?: boolean;
}

/**
 * M3 input chip: flat or outlined, optional onClose for removable chips.
 */
export function InputChip({
  onPress,
  onClose,
  children,
  compact,
  outlined,
  icon,
  avatar,
  closeIcon,
  ...rest
}: InputChipProps) {
  const theme = useTheme();
  const chipStyles = getInputChipStyles(theme as unknown as Parameters<typeof getInputChipStyles>[0], { outlined });

  return (
    <Chip
      accessibilityRole="button"
      accessibilityLabel={typeof children === "string" ? children : undefined}
      mode={outlined ? "outlined" : "flat"}
      showSelectedOverlay={false}
      selected={false}
      onPress={onPress}
      onClose={onClose}
      style={chipStyles.containerStyle}
      textStyle={chipStyles.textStyle}
      compact={compact}
      icon={icon}
      avatar={avatar}
      closeIcon={closeIcon}
      {...rest}
    >
      {children}
    </Chip>
  );
}
