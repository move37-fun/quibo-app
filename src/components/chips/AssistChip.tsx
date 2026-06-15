/**
 * M3 assist chip: flat chip for actions (e.g. "Add to calendar", "Share").
 * Single action; not selectable. Uses surface container background and on-surface-variant label.
 * @see https://m3.material.io/components/chips/specs
 */
import React from "react";
import { Chip, useTheme } from "react-native-paper";
import { getAssistChipStyles } from "../../constants/tokens";

type PaperChipProps = React.ComponentProps<typeof Chip>;

export interface AssistChipProps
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
 * M3 assist chip: flat, action-only. Uses getAssistChipStyles for consistent styling.
 */
export function AssistChip({
  onPress,
  children,
  compact,
  icon,
  ...rest
}: AssistChipProps) {
  const theme = useTheme();
  const chipStyles = getAssistChipStyles(theme as unknown as Parameters<typeof getAssistChipStyles>[0]);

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
