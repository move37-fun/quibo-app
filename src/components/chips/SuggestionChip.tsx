/**
 * M3 suggestion chip: flat chip that suggests an action or content (e.g. in search, autocomplete).
 * Same visual as assist chip (surface container, on-surface-variant). Not selectable.
 * @see https://m3.material.io/components/chips/specs
 */
import React from "react";
import { Chip, useTheme } from "react-native-paper";
import { getSuggestionChipStyles } from "../../constants/tokens";

type PaperChipProps = React.ComponentProps<typeof Chip>;

export interface SuggestionChipProps
  extends Omit<
    PaperChipProps,
    "mode" | "showSelectedOverlay" | "style" | "textStyle" | "selected"
  > {
  /** Called when the chip is pressed. */
  onPress: () => void;
  /** Chip label (or use children for custom content). */
  children: React.ReactNode;
  /** Use compact height. */
  compact?: boolean;
}

/**
 * M3 suggestion chip: flat, suggestion-only. Uses getSuggestionChipStyles for consistent styling.
 */
export function SuggestionChip({
  onPress,
  children,
  compact,
  icon,
  ...rest
}: SuggestionChipProps) {
  const theme = useTheme();
  const chipStyles = getSuggestionChipStyles(theme as unknown as Parameters<typeof getSuggestionChipStyles>[0]);

  return (
    <Chip
      accessibilityRole="button"
      accessibilityLabel={typeof children === "string" ? children : undefined}
      mode="flat"
      showSelectedOverlay={false}
      selected={false}
      onPress={onPress}
      style={chipStyles.containerStyle}
      textStyle={chipStyles.textStyle}
      compact={compact}
      icon={icon}
      {...rest}
    >
      {children}
    </Chip>
  );
}
