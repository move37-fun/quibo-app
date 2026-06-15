/**
 * Portal overlay: full-screen dismiss scrim + absolutely positioned tooltip anchored to a ref.
 * Used by PlainTooltip and RichTooltip; measures anchor with measureInWindow and positions via
 * {@link computeAnchoredTooltipPosition}.
 *
 * M3 tooltips: https://m3.material.io/components/tooltips/specs — default **4dp** gap from anchor to
 * bubble (`spacing.xs`); rich tooltips prefer **below + trailing**; position is snapped to an **8dp**
 * grid then clamped to safe area.
 *
 * **Layout gate:** The bubble stays `opacity: 0` at a fixed off-screen corner until the first real
 * `onLayout` size is known, then we compute `left`/`top` with that size. Showing placeholder-sized
 * positions first caused a visible jump (e.g. rich copy in the Navigate stops modal).
 */

import React, { useCallback, useEffect, useState } from "react";
import {
  Dimensions,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { Portal, useTheme } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { spacing } from "../../constants/design";
import {
  type AnchorRect,
  type TooltipPlacement,
  type TooltipSize,
  computeAnchoredTooltipPosition,
} from "./anchoredTooltipGeometry";

export interface AnchoredTooltipPortalProps {
  visible: boolean;
  onRequestClose: () => void;
  anchorRef: React.RefObject<View | null>;
  preferredPlacement?: TooltipPlacement;
  /** Gap between anchor and tooltip (M3: 4dp); defaults to `spacing.xs`. */
  anchorGap?: number;
  /** Max width of the tooltip bubble (rich tooltips use ~312 per M3). */
  maxWidth?: number;
  children: React.ReactNode;
  /** Container test id (e.g. rich-tooltip / plain-tooltip). */
  testID?: string;
  /** Screen reader label for the transparent dismiss layer (e.g. "Close"). */
  overlayAccessibilityLabel: string;
}

const DEFAULT_MAX_WIDTH = 312;
const EDGE_MARGIN = spacing.sm;
/** M3: spacing from anchor to tooltip surface (4dp). */
const TOOLTIP_ANCHOR_GAP_DEFAULT = spacing.xs;

export function AnchoredTooltipPortal({
  visible,
  onRequestClose,
  anchorRef,
  preferredPlacement = "right",
  anchorGap = TOOLTIP_ANCHOR_GAP_DEFAULT,
  maxWidth = DEFAULT_MAX_WIDTH,
  children,
  testID,
  overlayAccessibilityLabel,
}: AnchoredTooltipPortalProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [anchorRect, setAnchorRect] = useState<AnchorRect | null>(null);
  const [tooltipSize, setTooltipSize] = useState<TooltipSize>({
    width: 0,
    height: 0,
  });

  const measureAnchor = useCallback(() => {
    const node = anchorRef.current;
    if (!node) return;
    node.measureInWindow((x, y, width, height) => {
      setAnchorRect({ x, y, width, height });
    });
  }, [anchorRef]);

  useEffect(() => {
    if (!visible) {
      setAnchorRect(null);
      setTooltipSize({ width: 0, height: 0 });
      return;
    }
    measureAnchor();
  }, [visible, measureAnchor]);

  useEffect(() => {
    if (!visible) return;
    const sub = Dimensions.addEventListener("change", () => {
      measureAnchor();
    });
    return () => sub.remove();
  }, [visible, measureAnchor]);

  const handleTooltipLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setTooltipSize((prev) => {
      if (prev.width === width && prev.height === height) return prev;
      return { width, height };
    });
  }, []);

  const hasMeasuredTooltip =
    tooltipSize.width > 0 && tooltipSize.height > 0;

  const { width: windowWidth, height: windowHeight } = Dimensions.get("window");

  const computedPosition =
    visible && anchorRect && hasMeasuredTooltip
      ? computeAnchoredTooltipPosition({
          anchor: anchorRect,
          tooltip: {
            width: tooltipSize.width,
            height: tooltipSize.height,
          },
          windowWidth,
          windowHeight,
          safeArea: {
            top: insets.top,
            bottom: insets.bottom,
            left: insets.left,
            right: insets.right,
          },
          preferredPlacement,
          gap: anchorGap,
          edgeMargin: EDGE_MARGIN,
        })
      : null;

  if (!visible) return null;

  return (
    <Portal>
      <Pressable
        accessibilityLabel={overlayAccessibilityLabel}
        accessibilityRole="button"
        style={[StyleSheet.absoluteFillObject, { zIndex: 0 }]}
        onPress={onRequestClose}
      />
      {anchorRect != null && (
        <View
          pointerEvents={hasMeasuredTooltip ? "box-none" : "none"}
          style={[
            styles.layer,
            {
              // Measure pass: same maxWidth as final so line breaks match; invisible and non-hit.
              left:
                hasMeasuredTooltip && computedPosition != null
                  ? computedPosition.left
                  : 0,
              top:
                hasMeasuredTooltip && computedPosition != null
                  ? computedPosition.top
                  : insets.top,
              maxWidth,
              zIndex: 1,
              opacity: hasMeasuredTooltip ? 1 : 0,
            },
          ]}
          testID={testID}
        >
          <View
            style={[
              styles.elevation,
              {
                maxWidth,
                backgroundColor: theme.colors.inverseSurface,
                borderRadius: theme.roundness,
              },
            ]}
            onLayout={handleTooltipLayout}
          >
            {children}
          </View>
        </View>
      )}
    </Portal>
  );
}

const styles = StyleSheet.create({
  layer: {
    position: "absolute",
  },
  elevation: {
    elevation: 6,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
});
