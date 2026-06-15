/**
 * Language Preferences Screen
 *
 * Allows users to change their preferred app language.
 * Shown when tapping "App language" in Preferences.
 */
import { useRouter } from "expo-router";
import React from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { Appbar, useTheme } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppBar } from "../../../components/app_bars";
import { List } from "../../../components/lists";
import { layout, spacing, typography } from "../../../constants/design";
import {
    LanguageCode,
    SUPPORTED_LANGUAGES,
    useLanguage,
} from "../../../contexts/LanguageContext";
import { useTheme as useAppTheme } from "../../../contexts/ThemeContext";
import { useTranslation } from "../../../hooks/useTranslation";

export default function PreferencesLanguageScreen() {
  const theme = useTheme();
  const { themeColors } = useAppTheme();
  const router = useRouter();
  const { translations } = useTranslation();
  const { preferredLanguage, setPreferredLanguage } = useLanguage();
  const t = translations.settings;

  const handleBack = () => {
    router.back();
  };

  const handleLanguageSelect = async (langCode: LanguageCode) => {
    await setPreferredLanguage(langCode);
  };

  return (
    <SafeAreaView
      edges={["left", "right"]}
      style={[styles.container, { backgroundColor: theme.colors.background }]}
    >
      <AppBar mode="small" style={styles.appbarHeader}>
        <Appbar.BackAction
          onPress={handleBack}
          color={theme.colors.onSurface}
          accessibilityLabel={translations.common.back}
        />
        <Appbar.Content title={translations.settings.appLanguage} />
      </AppBar>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingLeft: layout.contentHorizontalPaddingMin,
            paddingRight: layout.contentHorizontalPaddingMin,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <Text
          style={[
            styles.screenDescription,
            { color: theme.colors.onSurfaceVariant },
          ]}
        >
          {t.appLanguageScreenDescription}
        </Text>
        <List.Card
          variant="segmented"
          style={[
            styles.listCard,
            { backgroundColor: theme.colors.background },
          ]}
        >
          <List.Group
            itemBackgroundColor={themeColors.surfaceContainerLow}
            getItemSelected={(i) =>
              SUPPORTED_LANGUAGES[i].code === preferredLanguage
            }
          >
            {SUPPORTED_LANGUAGES.map((lang) => {
              const isSelected = preferredLanguage === lang.code;
              return (
                <List.Item
                  key={lang.code}
                  lines={1}
                  title={lang.nativeName}
                  onPress={() => handleLanguageSelect(lang.code)}
                  selected={isSelected}
                  titleStyle={[
                    styles.listItemTitle,
                    { color: theme.colors.onSurface },
                  ]}
                  right={
                    isSelected
                      ? (props) => <List.Icon {...props} icon="check" />
                      : undefined
                  }
                />
              );
            })}
          </List.Group>
        </List.Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  appbarHeader: {},
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: layout.contentTopSpacing,
    paddingBottom: layout.contentBottomSpacing,
  },
  screenDescription: {
    ...typography.bodyMedium,
    marginBottom: spacing.md,
  },
  listCard: {},
  listItemTitle: {
    ...typography.bodyLarge,
  },
});
