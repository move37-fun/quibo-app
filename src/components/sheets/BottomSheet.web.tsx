/**
 * BottomSheet (Web)
 *
 * Web implementation using Modal so we never import @lodev09/react-native-true-sheet
 * (which would pull in @gorhom/bottom-sheet and break the web bundle).
 * Same visible/onRequestClose API and optional title/subtitle/headerRight as native.
 */
import React from "react";
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  ViewStyle,
} from "react-native";
import { Text, useTheme } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { borderRadius, getCardBodyBackground, spacing } from "../../constants/design";
import { useFocusModalOnOpen } from "../../hooks/useFocusModalOnOpen";
import { useTranslation } from "../../hooks/useTranslation";
import { withOpacity } from "../../constants/theme";
import type { BottomSheetProps } from "./BottomSheet.types";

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
  const { translations } = useTranslation();
  const backgroundColor = getCardBodyBackground(theme.colors);
  const paddingHorizontal = spacing.md;

  const handleClose = () => {
    onDidDismiss?.();
    onRequestClose();
  };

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

  const contentStyle: ViewStyle = {
    paddingHorizontal,
    paddingTop: contentPaddingTop ?? spacing.sm,
    paddingBottom: Math.max(insets.bottom, spacing.sm),
  };
  const focusTargetId = useFocusModalOnOpen(visible);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={dismissible ? handleClose : () => {}}
    >
      <View
        nativeID={focusTargetId}
        {...(Platform.OS === "web" && { tabIndex: -1 })}
        style={StyleSheet.absoluteFill}
        pointerEvents="box-none"
      >
        <Pressable
          style={[
            styles.backdrop,
            { backgroundColor: withOpacity(theme.colors.scrim, 0.5) },
          ]}
          onPress={dismissible ? handleClose : undefined}
          accessibilityRole={dismissible ? "button" : undefined}
          accessibilityLabel={dismissible ? translations.common.close : undefined}
        >
        <Pressable
          style={[
            styles.panel,
            {
              backgroundColor,
              paddingBottom: Math.max(insets.bottom, spacing.sm),
              borderTopLeftRadius: borderRadius.lg,
              borderTopRightRadius: borderRadius.lg,
            },
          ]}
          onPress={(e) => e.stopPropagation()}
        >
          {showDragHandle ? (
            <View
              style={[
                styles.dragHandle,
                { backgroundColor: withOpacity(theme.colors.scrim, 0.2) },
              ]}
            />
          ) : null}
          {header}
          <View style={[styles.content, contentStyle]}>
            {visible ? children : null}
          </View>
        </Pressable>
      </Pressable>
      </View>
    </Modal>
  );
}

// Backdrop and drag handle colors set inline so theme.colors.scrim is used (respects dark mode).
const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
  },
  panel: {
    maxHeight: "90%",
  },
  dragHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginTop: spacing.sm,
  },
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
