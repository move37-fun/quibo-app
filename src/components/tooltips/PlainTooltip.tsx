/**
 * Plain tooltips default to the **side** (`right`) first; rich tooltips default **below + trailing**
 * (`bottomEnd` in LTR). See {@link computeAnchoredTooltipPosition}.
 */

import React, { type RefObject } from "react";
import { StyleSheet, View, type View as RNView } from "react-native";
import { Text, useTheme } from "react-native-paper";

import { spacing } from "../../constants/design";
import { AnchoredTooltipPortal } from "./AnchoredTooltipPortal";
import type { TooltipPlacement } from "./anchoredTooltipGeometry";

export interface PlainTooltipProps {
  visible: boolean;
  onRequestClose: () => void;
  anchorRef: RefObject<RNView | null>;
  title: string;
  preferredPlacement?: TooltipPlacement;
  maxWidth?: number;
  overlayAccessibilityLabel: string;
  testID?: string;
}

export function PlainTooltip({
  visible,
  onRequestClose,
  anchorRef,
  title,
  preferredPlacement = "right",
  maxWidth,
  overlayAccessibilityLabel,
  testID = "plain-tooltip",
}: PlainTooltipProps) {
  const theme = useTheme();

  return (
    <AnchoredTooltipPortal
      visible={visible}
      onRequestClose={onRequestClose}
      anchorRef={anchorRef}
      preferredPlacement={preferredPlacement}
      maxWidth={maxWidth}
      testID={testID}
      overlayAccessibilityLabel={overlayAccessibilityLabel}
    >
      <View style={styles.pad}>
        <Text
          variant="labelLarge"
          style={{ color: theme.colors.inverseOnSurface }}
          numberOfLines={2}
        >
          {title}
        </Text>
      </View>
    </AnchoredTooltipPortal>
  );
}

const styles = StyleSheet.create({
  pad: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
});
