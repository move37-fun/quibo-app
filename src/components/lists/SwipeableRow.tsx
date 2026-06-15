/**
 * SwipeableRow — Swipe-to-reveal delete (and optional edit) action for list rows.
 *
 * Two appearances: "full" (default) shows a full-width red panel with delete icon; "iconButton"
 * shows a transparent panel with a red circular trash button (Apple Mail style). When onEdit
 * is provided with iconButton, a second Edit button (same size as delete) is shown. Swipe left
 * to reveal; tap an action to run it. Uses ReanimatedSwipeable. Single-open-row behavior
 * via ref and onSwipeableOpen/onSwipeableClose.
 */

import { MaterialCommunityIcons } from "@expo/vector-icons";
import React, { forwardRef, useCallback, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { useTheme } from "react-native-paper";
import Swipeable, {
  type SwipeableMethods,
  SwipeDirection,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import { borderRadius, iconSize, layout, spacing } from "../../constants/design";
import { useTranslation } from "../../hooks/useTranslation";
import { impactLight, impactMedium } from "../../lib/haptics";

/** Ref type for the underlying Swipeable (call close() for single-open-row). */
export type SwipeableRowRef = SwipeableMethods | null;

/** Border radii so the delete panel matches the list item when revealed (full-width red row). */
export interface SwipeableRowContentBorderRadius {
  topLeft?: number;
  topRight?: number;
  bottomLeft?: number;
  bottomRight?: number;
}

/** "full" = full-width red panel; "iconButton" = transparent panel with red circular trash button (list items). */
export type SwipeableRowAppearance = "full" | "iconButton";

export interface SwipeableRowProps {
  /** Main row content (e.g. ListItem). */
  children: React.ReactNode;
  /** Called when the user taps the delete action. */
  onDelete: () => void;
  /** Label for the delete action; used for a11y only (icon is shown, no visible text). */
  deleteLabel: string;
  /** "full" (default) = full red panel; "iconButton" = transparent panel + red trash icon button (and optional edit). */
  appearance?: SwipeableRowAppearance;
  /** Optional edit action (iconButton only). When set, a second button (same size as delete) is shown; label for a11y. */
  onEdit?: () => void;
  /** Label for the edit action; used for a11y only (icon is shown). */
  editLabel?: string;
  /** Border radii to match the list item so the delete strip has consistent rounding (used when appearance is "full"). */
  contentBorderRadius?: SwipeableRowContentBorderRadius;
  /** When true, swipe gesture is disabled (e.g. while the row is being dragged for reorder). */
  disabled?: boolean;
  /** Called when the row is opened (swipe revealed). Use to close other rows (ref.current?.close()). */
  onSwipeableOpen?: (
    direction: "left" | "right",
    swipeable: SwipeableMethods | null
  ) => void;
  /** Called when the row is closed. Use to clear the "current open" ref. */
  onSwipeableClose?: (
    direction: "left" | "right",
    swipeable: SwipeableMethods | null
  ) => void;
}

/** Map SwipeDirection enum to our public "left" | "right" type. */
function toDirection(
  d: SwipeDirection.LEFT | SwipeDirection.RIGHT
): "left" | "right" {
  return d === SwipeDirection.LEFT ? "left" : "right";
}

/**
 * Row wrapper that reveals a delete action on swipe-left. Ref is forwarded to the
 * underlying ReanimatedSwipeable so the parent can call close() for single-open-row behavior.
 */

/** Width of the right (delete) panel when only delete is shown. */
const RIGHT_ACTION_WIDTH = 88;
/** Width when both edit and delete are shown (two icon buttons + gap). */
const RIGHT_ACTION_WIDTH_TWO = 112;

/** Vertical extension so the red panel fills the gap left by the list item's rounded corners when revealed. */
const RIGHT_PANEL_VERTICAL_EXTENSION = borderRadius.lg;

/** Touch target for the red trash button and optional edit button (same size). */
const ACTION_BUTTON_SIZE = 48;

export const SwipeableRow = forwardRef<SwipeableMethods, SwipeableRowProps>(
  function SwipeableRow(
    {
      children,
      onDelete,
      deleteLabel,
      appearance = "full",
      onEdit,
      editLabel,
      contentBorderRadius,
      disabled = false,
      onSwipeableOpen,
      onSwipeableClose,
    },
    ref
  ) {
    const theme = useTheme();
    const { translations } = useTranslation();
    /** Internal ref passed to ReanimatedSwipeable (it only accepts RefObject). Synced to forwarded ref in callbacks. */
    const internalRef = useRef<SwipeableMethods | null>(null);
    const hasEdit = appearance === "iconButton" && onEdit != null;
    const rightPanelWidth = hasEdit ? RIGHT_ACTION_WIDTH_TWO : RIGHT_ACTION_WIDTH;

    const renderRightActions = useCallback(
      (
        _progress: SharedValue<number>,
        _translation: SharedValue<number>
      ) => {
        if (appearance === "iconButton") {
          return (
            <View
              style={[
                styles.rightActionTransparent,
                { width: rightPanelWidth },
              ]}
            >
              {hasEdit && (
                <Pressable
                  style={[
                    styles.actionIconButton,
                    {
                      backgroundColor: theme.colors.primary,
                      width: ACTION_BUTTON_SIZE,
                      height: ACTION_BUTTON_SIZE,
                      borderRadius: borderRadius.full,
                    },
                  ]}
                  onPress={() => {
                    impactLight();
                    onEdit?.();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={editLabel ?? translations.common.edit}
                  accessibilityHint={
                    translations.saved.swipeLeftToRevealEditAction
                  }
                >
                  <MaterialCommunityIcons
                    name="pencil-outline"
                    size={iconSize.md}
                    color={theme.colors.onPrimary}
                  />
                </Pressable>
              )}
              <Pressable
                style={[
                  styles.actionIconButton,
                  {
                    backgroundColor: theme.colors.error,
                    width: ACTION_BUTTON_SIZE,
                    height: ACTION_BUTTON_SIZE,
                    borderRadius: borderRadius.full,
                  },
                ]}
                onPress={() => {
                  impactMedium();
                  onDelete();
                }}
                accessibilityRole="button"
                accessibilityLabel={deleteLabel}
                accessibilityHint={
                  translations.saved.swipeLeftToRevealDeleteAction
                }
              >
                <MaterialCommunityIcons
                  name="delete-outline"
                  size={iconSize.md}
                  color={theme.colors.onError}
                />
              </Pressable>
            </View>
          );
        }
        return (
          <View
            style={[
              styles.rightAction,
              {
                backgroundColor: theme.colors.error,
                borderTopLeftRadius: contentBorderRadius?.topLeft ?? 0,
                borderTopRightRadius: contentBorderRadius?.topRight ?? 0,
                borderBottomLeftRadius: contentBorderRadius?.bottomLeft ?? 0,
                borderBottomRightRadius: contentBorderRadius?.bottomRight ?? 0,
              },
            ]}
          >
            <Pressable
              style={styles.actionButton}
              onPress={() => {
                impactMedium();
                onDelete();
              }}
              accessibilityRole="button"
              accessibilityLabel={deleteLabel}
              accessibilityHint={
                translations.saved.swipeLeftToRevealDeleteAction
              }
            >
              <MaterialCommunityIcons
                name="delete-outline"
                size={iconSize.md}
                color={theme.colors.onError}
              />
            </Pressable>
          </View>
        );
      },
      [
        appearance,
        hasEdit,
        rightPanelWidth,
        theme.colors.error,
        theme.colors.onError,
        theme.colors.primary,
        theme.colors.onPrimary,
        onDelete,
        onEdit,
        deleteLabel,
        editLabel,
        contentBorderRadius?.topLeft,
        contentBorderRadius?.topRight,
        contentBorderRadius?.bottomLeft,
        contentBorderRadius?.bottomRight,
        translations.common.edit,
        translations.saved.swipeLeftToRevealDeleteAction,
        translations.saved.swipeLeftToRevealEditAction,
      ]
    );

    const handleOpen = useCallback(
      (direction: SwipeDirection.LEFT | SwipeDirection.RIGHT) => {
        const methods = internalRef.current;
        if (ref && typeof ref === "object" && "current" in ref) {
          ref.current = methods;
        }
        onSwipeableOpen?.(toDirection(direction), methods);
      },
      [onSwipeableOpen, ref]
    );

    const handleClose = useCallback(
      (direction: SwipeDirection.LEFT | SwipeDirection.RIGHT) => {
        const methods = internalRef.current;
        onSwipeableClose?.(toDirection(direction), methods);
      },
      [onSwipeableClose]
    );

    return (
      <Swipeable
        ref={internalRef}
        enabled={!disabled}
        renderRightActions={renderRightActions}
        onSwipeableOpen={handleOpen}
        onSwipeableClose={handleClose}
      >
        <View style={styles.rowMeasure}>
          {children}
        </View>
      </Swipeable>
    );
  }
);

const styles = StyleSheet.create({
  /** Fixed-width red panel; extends vertically so it fills list item rounded corners when revealed. */
  rightAction: {
    width: RIGHT_ACTION_WIDTH,
    justifyContent: "center",
    alignItems: "center",
    marginVertical: -RIGHT_PANEL_VERTICAL_EXTENSION,
    overflow: "visible",
  },
  /** Transparent panel for iconButton appearance; width set dynamically when edit+delete. */
  rightActionTransparent: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    marginVertical: -RIGHT_PANEL_VERTICAL_EXTENSION,
    overflow: "visible",
    backgroundColor: "transparent",
    gap: spacing.sm,
  },
  rowMeasure: {
    flex: 1,
  },
  /** Full-width delete row: M3 touch target so the tap area is accessible. */
  actionButton: {
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: spacing.lg,
    minHeight: layout.touchTargetMinSize,
  },
  /** Red circular trash button and edit button (iconButton appearance; same size). */
  actionIconButton: {
    justifyContent: "center",
    alignItems: "center",
  },
});
