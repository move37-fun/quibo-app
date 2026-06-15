/**
 * Landing Help page (web).
 * Single-page FAQ: all help articles in an accordion, grouped by category (section).
 * Reuses the same help content as the mobile app (translations.help). Optional search filters.
 * Layout from (landing)/_layout provides LandingLayout on web.
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import React, { useCallback, useMemo, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SearchBar } from "../../../components/search/SearchBar";
import { Link } from "../../../components/links";
import {
  containerWidth,
  iconSize,
  spacing,
  typography,
} from "../../../constants/design";
import { useTheme } from "../../../contexts/ThemeContext";
import { useTranslation } from "../../../hooks/useTranslation";
import { HELP_SECTION_KEYS } from "../../../hooks/useHelpArticle";

type HelpSectionData = {
  title: string;
  items: { title: string; description: string; steps?: string[] }[];
};

/**
 * Filters help sections by search query. Matches against section title, item title,
 * description, and step text; returns sections with at least one matching item.
 */
function filterSectionsByQuery(
  sections: { key: string; data: HelpSectionData }[],
  query: string
): { key: string; data: HelpSectionData }[] {
  const normalized = query.trim().toLowerCase();
  if (normalized === "") return sections;
  return sections
    .map(({ key, data }) => {
      const filteredItems = data.items.filter((item) => {
        const inSectionTitle = data.title.toLowerCase().includes(normalized);
        const inItemTitle = item.title.toLowerCase().includes(normalized);
        const inDescription = (item.description ?? "")
          .toLowerCase()
          .includes(normalized);
        const inSteps = (item.steps ?? []).some((s) =>
          s.toLowerCase().includes(normalized)
        );
        return inSectionTitle || inItemTitle || inDescription || inSteps;
      });
      return { key, data: { ...data, items: filteredItems } };
    })
    .filter(({ data }) => data.items.length > 0);
}

/** Unique id for an accordion item (section key + item index). */
function accordionItemId(sectionKey: string, itemIndex: number): string {
  return `${sectionKey}-${itemIndex}`;
}

export default function HelpPage() {
  const { themeColors } = useTheme();
  const { translations } = useTranslation();
  const t = translations.help;
  const [searchQuery, setSearchQuery] = useState("");
  /** Set of open accordion item ids (sectionKey-itemIndex); multiple can be open at once. */
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());

  const allSections = useMemo(() => {
    return HELP_SECTION_KEYS.map((key) => ({
      key,
      data: t[key] as HelpSectionData,
    }));
  }, [t]);

  const sections = useMemo(
    () => filterSectionsByQuery([...allSections], searchQuery),
    [allSections, searchQuery]
  );

  const toggleItem = useCallback((id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  return (
    <View style={[styles.section, { backgroundColor: themeColors.surface }]}>
      <View style={styles.container}>
        <Text
          style={[styles.faqTitle, { color: themeColors.onBackground }]}
        >
          {t.faqTitle}
        </Text>
        <View style={styles.searchRow}>
          <SearchBar
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t.searchPlaceholder}
            icon="magnify"
            style={styles.helpSearchBar}
            clearIconVisible={true}
          />
        </View>

        {sections.length === 0 && searchQuery.trim() !== "" && (
          <Text
            style={[
              styles.noResults,
              { color: themeColors.onSurfaceVariant },
            ]}
          >
            {t.noResults}
          </Text>
        )}

        {sections.length > 0 && (
          <View style={styles.accordion}>
            {sections.map(({ key: sectionKey, data }) => (
              <View key={sectionKey} style={styles.sectionBlock}>
                <Text
                  style={[
                    styles.sectionTitle,
                    { color: themeColors.onBackground },
                  ]}
                >
                  {data.title}
                </Text>
                <View style={styles.accordionList}>
                  {data.items.map((item, itemIndex) => {
                    const id = accordionItemId(sectionKey, itemIndex);
                    const isOpen = openIds.has(id);
                    return (
                      <View key={id} style={styles.accordionItem}>
                        <Pressable
                          style={[
                            styles.accordionButton,
                            {
                              backgroundColor: themeColors.surface,
                              borderBottomColor:
                                themeColors.outlineVariant,
                            },
                          ]}
                          onPress={() => toggleItem(id)}
                          accessibilityRole="button"
                          accessibilityState={{ expanded: isOpen }}
                          accessibilityLabel={item.title}
                        >
                          <Text
                            style={[
                              styles.accordionButtonText,
                              {
                                color: isOpen
                                  ? themeColors.onBackground
                                  : themeColors.onSurfaceVariant,
                              },
                            ]}
                            numberOfLines={3}
                          >
                            {item.title}
                          </Text>
                          <MaterialCommunityIcons
                            name="chevron-down"
                            size={iconSize.lg}
                            color={themeColors.onSurfaceVariant}
                            style={[
                              styles.chevron,
                              isOpen && styles.chevronOpen,
                            ]}
                          />
                        </Pressable>
                        {isOpen && (
                          <View
                            style={[
                              styles.accordionBody,
                              {
                                borderBottomColor:
                                  themeColors.outlineVariant,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.accordionDescription,
                                { color: themeColors.onSurfaceVariant },
                              ]}
                            >
                              {item.description}
                            </Text>
                            <Link
                              href={`/help/article?sectionKey=${encodeURIComponent(sectionKey)}&itemIndex=${itemIndex}`}
                              variant="primary"
                              style={styles.readMoreLink}
                            >
                              {t.readFullArticle}
                            </Link>
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    width: "100%",
    paddingVertical: spacing.xxl,
    paddingBottom: spacing.xxxl,
  },
  container: {
    maxWidth: containerWidth.lg,
    width: "100%",
    alignSelf: "center",
    paddingHorizontal: spacing.md,
  },
  /** Page title: uses landing CTA title (36px) for website consistency. */
  faqTitle: {
    ...typography[typography.landing.ctaTitle],
    marginBottom: spacing.lg,
    textAlign: "center",
  },
  searchRow: {
    marginBottom: spacing.xl,
    maxWidth: containerWidth.md,
    alignSelf: "center",
    width: "100%",
  },
  helpSearchBar: {
    width: "100%",
  },
  noResults: {
    ...typography.bodyLarge,
    textAlign: "center",
    marginVertical: spacing.xl,
  },
  accordion: {
    maxWidth: containerWidth.md,
    alignSelf: "center",
    width: "100%",
  },
  sectionBlock: {
    marginBottom: spacing.xxxl,
    paddingTop: spacing.lg,
  },
  /** Section heading (accordion group): same as feature/trust block title. */
  sectionTitle: {
    ...typography[typography.landing.featureTitle],
    marginBottom: spacing.md,
    paddingBottom: spacing.xs,
  },
  accordionList: {},
  accordionItem: {},
  accordionButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: spacing.lg,
    paddingHorizontal: 0,
    width: "100%",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  accordionButtonText: {
    ...typography.titleMedium,
    flex: 1,
    marginRight: spacing.sm,
  },
  chevron: {},
  chevronOpen: {
    transform: [{ rotate: "180deg" }],
  },
  accordionBody: {
    paddingVertical: spacing.lg,
    paddingBottom: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  accordionDescription: {
    ...typography.bodyMedium,
    marginBottom: spacing.md,
  },
  readMoreLink: {},
});
