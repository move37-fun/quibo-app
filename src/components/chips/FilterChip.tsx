/**
 * Filter chip component: M3-styled selectable chip for filters, language pickers, etc.
 * Wraps React Native Paper Chip with getFilterChipStyles so callers don't repeat theme/style boilerplate.
 */
import React from "react";
import { Chip, useTheme } from "react-native-paper";
import { getFilterChipStyles } from "../../constants/tokens";

type PaperChipProps = React.ComponentProps<typeof Chip>;

export interface FilterChipProps
  extends Omit<
    PaperChipProps,
    "mode" | "showSelectedOverlay" | "style" | "textStyle" | "selectedColor"
  > {
  /** Whether the chip is in the selected state. */
  selected: boolean;
  /** Called when the chip is pressed. */
  onPress: () => void;
  /** Chip label (or use children for custom content). */
  children: React.ReactNode;
  /** Use compact height; useful in dense forms. */
  compact?: boolean;
}

/**
 * M3 filter chip: outlined, selectable. Uses theme and getFilterChipStyles for consistent styling.
 */
export function FilterChip({
  selected,
  onPress,
  children,
  compact,
  icon,
  ...rest
}: FilterChipProps) {
  const theme = useTheme();
  const chipStyles = getFilterChipStyles(theme, selected);

  return (
    <Chip
      selected={selected}
      showSelectedOverlay={false}
      onPress={onPress}
      mode="outlined"
      style={chipStyles.containerStyle}
      textStyle={chipStyles.textStyle}
      selectedColor={chipStyles.selectedColor}
      compact={compact}
      icon={icon}
      accessibilityRole="button"
      accessibilityState={{ checked: selected }}
      {...rest}
    >
      {children}
    </Chip>
  );
}
