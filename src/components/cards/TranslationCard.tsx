/**
 * Translation Card
 *
 * Shared card for listing a single translation (guide or place). Shows language
 * label, title, optional body/summary, and an overflow menu (Edit / Delete).
 * Used by GuideTranslationsScreen and PlaceTranslationsScreen.
 */

import React, { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Card, Menu, Text, useTheme } from "react-native-paper";
import {
    getCardBodyBackground,
    layout,
    spacing,
} from "../../constants/design";
import { md } from "../../constants/tokens";
import { IconButton } from "../buttons/IconButton";
import { useTranslation } from "../../hooks/useTranslation";

/** Props for the overflow menu (Edit / Delete) shown on each translation card. */
interface TranslationCardMenuProps {
  visible: boolean;
  onOpen: () => void;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

/** Overflow menu with Edit and Delete actions. Memoized to avoid unnecessary re-renders. */
const TranslationCardMenu = React.memo(function TranslationCardMenu({
  visible,
  onOpen,
  onClose,
  onEdit,
  onDelete,
}: TranslationCardMenuProps) {
  const theme = useTheme();
  const { translations: t } = useTranslation();
  return (
    <View style={[styles.menuButtonWrap, { pointerEvents: "box-none" }]}>
      <Menu
        visible={visible}
        onDismiss={onClose}
        anchor={
          <IconButton
            icon="dots-vertical"
            iconColor={theme.colors.onSurface}
            size="sm"
            onPress={onOpen}
            accessibilityLabel={t.translations.translations}
            style={styles.menuButton}
          />
        }
      >
        <Menu.Item
          onPress={() => {
            onEdit();
            onClose();
          }}
          title={t.common.edit}
          leadingIcon="pencil"
        />
        <Menu.Item
          onPress={() => {
            onDelete();
            onClose();
          }}
          title={t.common.delete}
          leadingIcon="delete"
          titleStyle={{ color: theme.colors.error }}
        />
      </Menu>
    </View>
  );
});

export interface TranslationCardProps {
  /** Language display name (e.g. "English", "Français") */
  languageLabel: string;
  /** Primary line (e.g. guide title or POI display name) */
  title: string;
  /** Optional secondary text (e.g. guide summary or POI body) */
  body?: string | null;
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * Renders a single translation as a card: language label, title, optional body,
 * and an overflow menu for Edit/Delete. Used in guide and POI translation lists.
 */
export function TranslationCard({
  languageLabel,
  title,
  body,
  onEdit,
  onDelete,
}: TranslationCardProps) {
  const theme = useTheme();
  const { translations: t } = useTranslation();
  const [menuVisible, setMenuVisible] = useState(false);
  const cardBackground = getCardBodyBackground(theme.colors);
  return (
    <Card
      style={[
        styles.card,
        {
          borderRadius: md.comp.card.filled.container.shape,
          overflow: "hidden",
          backgroundColor: cardBackground,
        },
      ]}
      mode="contained"
    >
      <Card.Content>
        <View style={styles.header}>
          <View style={styles.info}>
            <Text variant="labelMedium" style={styles.languageLabel}>
              {languageLabel}
            </Text>
            <Text variant="titleMedium" style={styles.title} numberOfLines={1}>
              {title}
            </Text>
            {body?.trim() ? (
              <Text variant="bodyMedium" style={styles.body} numberOfLines={2}>
                {body}
              </Text>
            ) : (
              <Text
                variant="bodyMedium"
                style={styles.bodyEmpty}
                numberOfLines={2}
              >
                {t.translations.noDescription}
              </Text>
            )}
          </View>
          <TranslationCardMenu
            key={Platform.OS === "android" ? "translation-menu" : `translation-menu-${menuVisible ? "open" : "closed"}`}
            visible={menuVisible}
            onOpen={() => setMenuVisible(true)}
            onClose={() => setMenuVisible(false)}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        </View>
      </Card.Content>
    </Card>
  );
}

// --- Styles ---

const styles = StyleSheet.create({
  card: {
    height: layout.translationCardHeight,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  info: {
    flex: 1,
    gap: spacing.xs,
    minWidth: spacing.none,
  },
  title: {
    marginBottom: spacing.xs,
  },
  body: {
    opacity: 0.7,
  },
  bodyEmpty: {
    opacity: 0.6,
    fontStyle: "italic",
  },
  languageLabel: {
    marginBottom: spacing.xs,
    opacity: 0.8,
  },
  menuButtonWrap: {
    margin: -spacing.sm,
  },
  menuButton: {
    margin: spacing.none,
  },
});
