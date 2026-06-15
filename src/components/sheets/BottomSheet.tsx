/**
 * BottomSheet – Declarative wrapper around TrueSheet (react-native-true-sheet)
 *
 * Exposes a simple visible/onRequestClose API and forwards content to TrueSheet.
 * Uses auto detent, theme-based background, optional title/subtitle/headerRight,
 * and defers present until after interactions + 250ms so the view hierarchy (e.g.
 * after a modal dismiss) is ready.
 *
 * @see https://github.com/lodev09/react-native-true-sheet
 */

import { TrueSheet } from "@lodev09/react-native-true-sheet";
import React, { useCallback, useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { Text, useTheme } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  getCardBodyBackground,
  getOnboardingTimingDelays,
  spacing,
} from "../../constants/design";
import { runAfterInteractions } from "../../lib/runAfterInteractions";
import type { BottomSheetProps } from "./BottomSheet.types";

export type { BottomSheetProps } from "./BottomSheet.types";

const onboardingTimingDelays = getOnboardingTimingDelays();

export function BottomSheet({
  visible,
  onRequestClose,
  onDidDismiss,
  children,
  title,
  subtitle,
  headerRight,
  showDragHandle = true,
  dismissible = true,
  contentPaddingTop,
}: BottomSheetProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  // Refs: sheet instance, present/dismiss state, and deferred present scheduling
  const sheetRef = useRef<TrueSheet>(null);
  const hasPresentedRef = useRef(false);
  const isDismissingRef = useRef(false);
  const presentCancelRef = useRef<{ cancel: () => void } | null>(null);
  const presentTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** True when the [visible] effect called `dismiss()` because the parent set `visible` to false (e.g. close button). */
  const dismissStartedByParentEffectRef = useRef(false);
  /** Parent set `visible` true while a dismiss was still in flight; present after `onDidDismiss`. */
  const pendingPresentAfterDismissRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const backgroundColor = getCardBodyBackground(theme.colors);
  const paddingHorizontal = spacing.md;

  const schedulePresent = useCallback(() => {
    presentCancelRef.current?.cancel();
    presentCancelRef.current = null;
    if (presentTimeoutRef.current) {
      clearTimeout(presentTimeoutRef.current);
      presentTimeoutRef.current = null;
    }

    const doPresent = () => {
      presentCancelRef.current = null;
      presentTimeoutRef.current = null;
      if (isDismissingRef.current) {
        return;
      }
      // Do not set hasPresentedRef until present succeeds; Android TrueSheet can reject
      // (e.g. transient window/activity state) — rethrowing breaks the app before the sheet appears.
      void sheetRef.current?.present(0)?.then(
        () => {
          hasPresentedRef.current = true;
        },
        (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          const code = (err as { code?: string })?.code;
          if (
            msg.includes("No presenting view controller found") ||
            code === "SHEET_NOT_FOUND" ||
            msg.includes("No sheet found")
          ) {
            return;
          }
          if (__DEV__) {
            console.warn("[BottomSheet] present() failed (non-fatal):", msg);
          }
        },
      );
    };

    presentCancelRef.current = runAfterInteractions(() => {
      // Defer present again so the view hierarchy is ready (e.g. after a
      // modal has finished its dismiss animation and the root VC is stable).
      presentTimeoutRef.current = setTimeout(
        doPresent,
        onboardingTimingDelays.sheetPresentDelay,
      );
    });
  }, []);

  // Sync sheet visibility with `visible`: present after interactions + short delay (so VC is ready), dismiss immediately; cleanup on unmount or visibility change
  useEffect(() => {
    if (visible) {
      if (isDismissingRef.current) {
        // Effect only depends on [visible]; if we return without scheduling, present never runs unless we defer to onDidDismiss.
        pendingPresentAfterDismissRef.current = true;
      } else {
        pendingPresentAfterDismissRef.current = false;
        schedulePresent();
      }
    } else {
      presentCancelRef.current?.cancel();
      presentCancelRef.current = null;
      if (presentTimeoutRef.current) {
        clearTimeout(presentTimeoutRef.current);
        presentTimeoutRef.current = null;
      }
      if (hasPresentedRef.current) {
        dismissStartedByParentEffectRef.current = true;
        isDismissingRef.current = true;
        void sheetRef.current?.dismiss()?.catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          const code = (err as { code?: string })?.code;
          if (
            code === "SHEET_NOT_FOUND" ||
            msg.includes("No sheet found") ||
            msg.includes("No presenting view controller found")
          ) {
            return;
          }
          if (__DEV__) {
            console.warn("[BottomSheet] dismiss() failed (non-fatal):", msg);
          }
        });
      }
    }
    return () => {
      presentCancelRef.current?.cancel();
      presentCancelRef.current = null;
      if (presentTimeoutRef.current) {
        clearTimeout(presentTimeoutRef.current);
        presentTimeoutRef.current = null;
      }
    };
  }, [visible, schedulePresent]);

  // Called by TrueSheet when the sheet has fully dismissed; reset state and notify callers
  const handleDidDismiss = () => {
    const parentSyncedClose = dismissStartedByParentEffectRef.current;
    hasPresentedRef.current = false;
    isDismissingRef.current = false;
    onDidDismiss?.();

    dismissStartedByParentEffectRef.current = false;
    // User-driven dismiss (drag/backdrop): parent still has visible=true until we sync. Parent-initiated close already set visible=false before this animation finished — do not call onRequestClose again or a quick re-open can be cleared by a stale callback.
    if (!parentSyncedClose) {
      onRequestClose();
    }

    if (pendingPresentAfterDismissRef.current && visibleRef.current) {
      pendingPresentAfterDismissRef.current = false;
      schedulePresent();
    }
  };

  // Optional header: title (2 lines), subtitle (3 lines), and optional right-side content (e.g. close button)
  const header =
    title != null || subtitle != null || headerRight != null ? (
      <View style={[styles.headerInner, { paddingHorizontal }]}>
        <View style={styles.headerTextBlock}>
          {title != null && title !== "" ? (
            <Text variant="titleLarge" numberOfLines={2} style={styles.title}>
              {title}
            </Text>
          ) : null}
          {subtitle != null && subtitle !== "" ? (
            <Text
              variant="bodyMedium"
              numberOfLines={3}
              style={[
                styles.subtitle,
                { color: theme.colors.onSurfaceVariant },
              ]}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
        {headerRight != null ? (
          <View style={styles.headerRight}>{headerRight}</View>
        ) : null}
      </View>
    ) : undefined;

  return (
    <TrueSheet
      ref={sheetRef}
      detents={["auto"]}
      dismissible={dismissible}
      backgroundColor={backgroundColor}
      header={header}
      onDidDismiss={handleDidDismiss}
      style={[
        styles.content,
        {
          paddingHorizontal,
          paddingTop: contentPaddingTop ?? spacing.sm,
          paddingBottom: Math.max(insets.bottom, spacing.sm),
        },
      ]}
    >
      {/* Only mount children when visible to avoid flashing content before present */}
      {visible ? children : null}
    </TrueSheet>
  );
}

// --- Header layout: title/subtitle left, optional actions right
const styles = StyleSheet.create({
  headerInner: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
  headerTextBlock: {
    flex: 1,
  },
  title: {},
  subtitle: {
    marginTop: spacing.xs,
    maxWidth: "100%",
  },
  headerRight: {
    marginLeft: spacing.sm,
    alignSelf: "flex-start",
  },
  content: {},
});
