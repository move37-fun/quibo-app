/**
 * M3 rich tooltip: optional title, supporting body, optional primary dismiss action.
 * TODO: optional M3 caret/arrow connecting bubble to anchor (v1 omits for simpler layout).
 */

import React, { useEffect, useRef } from "react";
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  View,
  type View as RNView,
} from "react-native";
import { Text, Button, useTheme } from "react-native-paper";

import { spacing } from "../../constants/design";
import { AnchoredTooltipPortal } from "./AnchoredTooltipPortal";
import type { TooltipPlacement } from "./anchoredTooltipGeometry";

export interface RichTooltipProps {
  visible: boolean;
  onRequestClose: () => void;
  anchorRef: React.RefObject<RNView | null>;
  /** Optional headline (M3 subhead / title slot). */
  title?: string;
  /** Supporting copy (multi-line). */
  body: React.ReactNode;
  preferredPlacement?: TooltipPlacement;
  maxWidth?: number;
  /** Screen reader label for the transparent dismiss layer. */
  overlayAccessibilityLabel: string;
  /** When true, shows a text button that calls onRequestClose (e.g. "Got it"). */
  showDismissAction?: boolean;
  dismissActionLabel?: string;
  testID?: string;
}

export function RichTooltip({
  visible,
  onRequestClose,
  anchorRef,
  title,
  body,
  preferredPlacement = "bottomEnd",
  maxWidth,
  overlayAccessibilityLabel,
  showDismissAction = true,
  dismissActionLabel,
  testID = "rich-tooltip",
}: RichTooltipProps) {
  const theme = useTheme();
  const announcedRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      announcedRef.current = false;
      return;
    }
    if (!title || announcedRef.current) return;
    announcedRef.current = true;
    const message = title;
    if (Platform.OS === "android" || Platform.OS === "ios") {
      void AccessibilityInfo.announceForAccessibility(message);
    }
  }, [visible, title]);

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
        {title ? (
          <Text
            variant="titleSmall"
            style={[styles.title, { color: theme.colors.inverseOnSurface }]}
          >
            {title}
          </Text>
        ) : null}
        {typeof body === "string" ? (
          <Text
            variant="bodyMedium"
            style={{ color: theme.colors.inverseOnSurface }}
          >
            {body}
          </Text>
        ) : (
          body
        )}
        {showDismissAction && dismissActionLabel ? (
          <View style={styles.actionRow}>
            <Button
              mode="text"
              onPress={onRequestClose}
              textColor={theme.colors.inversePrimary}
              accessibilityLabel={dismissActionLabel}
            >
              {dismissActionLabel}
            </Button>
          </View>
        ) : null}
      </View>
    </AnchoredTooltipPortal>
  );
}

const styles = StyleSheet.create({
  pad: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  title: {
    marginBottom: spacing.sm,
  },
  actionRow: {
    marginTop: spacing.sm,
    alignSelf: "flex-end",
  },
});
