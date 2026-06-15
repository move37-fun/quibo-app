/**
 * Help Screen
 *
 * In-app help desk / support center. Reached from Account → Help Desk.
 * Uses List (Card, Item) and Text for section titles; layout matches account screen.
 * Search bar filters articles by title or content. List rows show title plus a preview line;
 * while searching, the preview becomes a snippet around the match with query highlighting.
 * Content can be replaced or moved to a dedicated website later.
 */
import React, { useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Appbar, Text, useTheme } from "react-native-paper";
import Animated, { Easing, FadeInDown } from "react-native-reanimated";
import {
    SafeAreaView,
    useSafeAreaInsets,
} from "react-native-safe-area-context";
import { AppBar } from "../components/app_bars";
import { EmptyState } from "../components/EmptyState";
import { HelpSearchHighlightText } from "../components/help/HelpSearchHighlightText";
import { List } from "../components/lists";
import { SearchBar } from "../components/search/SearchBar";
import {
    duration,
    easing,
    layout,
    spacing,
    typography,
} from "../constants/design";
import { useNavigationBarVisibility } from "../contexts/NavigationBarVisibilityContext";
import { useTheme as useAppTheme } from "../contexts/ThemeContext";
import { useTranslation } from "../hooks/useTranslation";
import { buildHelpArticlePreviewText } from "../lib/help-list-preview";

/** Section shape from help translations: title + items (title, description, optional steps). */
type HelpSectionData = {
  title: string;
  items: { title: string; description: string; steps?: string[] }[];
};

/** One visible row; `originalIndex` indexes into the full section `items` for navigation. */
type HelpSectionRow = {
  item: HelpSectionData["items"][number];
  originalIndex: number;
};

/**
 * Returns sections with rows to render. Each row keeps `originalIndex` into the full translation
 * section so article navigation matches after search filtering (filtered position ≠ full index).
 * Empty query: all items; with query: only matching items (same rules as before).
 */
function filterSectionsByQuery(
  sections: { key: string; data: HelpSectionData }[],
  query: string,
): { key: string; data: HelpSectionData; rows: HelpSectionRow[] }[] {
  const normalized = query.trim().toLowerCase();
  return sections
    .map(({ key, data }) => {
      const rows = data.items
        .map((item, originalIndex) => ({ item, originalIndex }))
        .filter(({ item }) => {
          if (normalized === "") return true;
          const inSectionTitle = data.title.toLowerCase().includes(normalized);
          const inItemTitle = item.title.toLowerCase().includes(normalized);
          const inDescription = (item.description ?? "")
            .toLowerCase()
            .includes(normalized);
          const inSteps = (item.steps ?? []).some((s) =>
            s.toLowerCase().includes(normalized),
          );
          return inSectionTitle || inItemTitle || inDescription || inSteps;
        });
      return { key, data, rows };
    })
    .filter(({ rows }) => rows.length > 0);
}

interface HelpScreenProps {
  /** Called when the user taps back/close. */
  onBack: () => void;
  /** Called when the user taps a help article; `itemIndex` is the index in the full section items array. */
  onArticlePress?: (sectionKey: string, itemIndex: number) => void;
}

export function HelpScreen({ onBack, onArticlePress }: HelpScreenProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { themeColors } = useAppTheme();
  const { translations } = useTranslation();
  const { setHidden: setNavigationBarHidden } = useNavigationBarVisibility();

  useEffect(() => {
    setNavigationBarHidden(true);
    return () => setNavigationBarHidden(false);
  }, [setNavigationBarHidden]);

  const { help: t } = translations;

  const [searchQuery, setSearchQuery] = useState("");

  const allSections = useMemo(
    () =>
      [
        { key: "gettingStarted", data: t.gettingStarted },
        { key: "accountAndPreferences", data: t.accountAndPreferences },
        { key: "troubleshooting", data: t.troubleshooting },
      ] as const,
    [t],
  );

  const sections = useMemo(
    () => filterSectionsByQuery([...allSections], searchQuery),
    [allSections, searchQuery],
  );

  return (
    <SafeAreaView
      edges={{
        left: "maximum",
        right: "maximum",
        bottom: "off",
        top: "off",
      }}
      style={[styles.container, { backgroundColor: theme.colors.background }]}
    >
      {/* Full-screen container; scroll content gets bottom inset so last items sit above safe area. */}
      <AppBar mode="small" style={styles.appbarHeader}>
        <Appbar.BackAction
          onPress={onBack}
          color={theme.colors.onSurface}
          accessibilityLabel={translations.common.back}
        />
        <Appbar.Content
          title={translations.settings.helpDesk}
          color={theme.colors.onSurface}
        />
      </AppBar>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingBottom: insets.bottom,
            paddingLeft: layout.contentHorizontalPaddingMin,
            paddingRight: layout.contentHorizontalPaddingMin,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Search bar is part of scroll content so it scrolls with the page. */}
        <View style={styles.searchBarInContent}>
          <SearchBar
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t.searchPlaceholder}
          />
        </View>

        {sections.length === 0 && searchQuery.trim() !== "" ? (
          <EmptyState
            icon="text-search"
            title={t.noResults}
            style={styles.emptyState}
          />
        ) : (
          sections.map(({ key, data, rows }, sectionIndex) => (
            <Animated.View
              key={key}
              style={styles.detailSection}
              entering={FadeInDown.duration(duration.medium2)
                .easing(Easing.bezier(...easing.emphasizedDecelerate))
                .delay(Math.min(sectionIndex * 50, 350))}
            >
              <Text
                variant="titleLarge"
                style={[styles.sectionTitle, { color: theme.colors.onSurface }]}
              >
                {data.title}
              </Text>
              {/* No background on the card so gaps between segmented items show the screen background and separation is visible. */}
              <List.Card variant="segmented" style={styles.sectionCard}>
                <List.Group
                  itemBackgroundColor={themeColors.surfaceContainerLow}
                >
                  {rows.map(({ item, originalIndex }) => {
                    const previewPlain = buildHelpArticlePreviewText({
                      item,
                      sectionTitle: data.title,
                      query: searchQuery,
                    });
                    const a11yLabel = `${item.title}. ${previewPlain}`;
                    return (
                      <List.Item
                        key={`${key}-${originalIndex}`}
                        lines={2}
                        title={
                          <HelpSearchHighlightText
                            text={item.title}
                            query={searchQuery}
                            style={{ color: theme.colors.onSurface }}
                          />
                        }
                        titleStyle={{ color: theme.colors.onSurface }}
                        titleNumberOfLines={1}
                        description={
                          <HelpSearchHighlightText
                            text={previewPlain}
                            query={searchQuery}
                            style={{
                              color: theme.colors.onSurfaceVariant,
                            }}
                          />
                        }
                        descriptionStyle={{
                          color: theme.colors.onSurfaceVariant,
                        }}
                        accessibilityLabel={a11yLabel}
                        onPress={
                          onArticlePress
                            ? () => onArticlePress(key, originalIndex)
                            : undefined
                        }
                        right={(props) => (
                          <List.Icon {...props} icon="chevron-right" />
                        )}
                      />
                    );
                  })}
                </List.Group>
              </List.Card>
            </Animated.View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  appbarHeader: {},
  // Wraps SearchBar inside scroll content; bottom padding matches gap between sections (md + section paddingTop = 32px total).
  searchBarInContent: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: layout.contentTopSpacing,
  },
  /** Wraps EmptyState when search has no matching articles. */
  emptyState: {
    marginTop: spacing.sm,
  },
  // Same section structure and spacing as account screen: wrapped in detailSection, title uses typescale + token margin.
  detailSection: {
    paddingVertical: spacing.md,
    marginBottom: spacing.md,
  },
  // Same as account: typescale + margin only; no horizontal padding (title aligns with scroll content edge).
  sectionTitle: {
    ...typography.titleLarge,
    marginBottom: layout.detailSectionTitleMarginBottom,
  },
  sectionCard: {
    marginBottom: spacing.none,
  },
});
