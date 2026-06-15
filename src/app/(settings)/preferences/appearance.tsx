/**
 * Appearance (theme) Preferences Screen
 *
 * Lets users choose Light, Dark, or System for the app theme.
 * Same list pattern as Language preferences; selection is persisted via ThemeContext.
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
    ColorSchemePreference,
    useTheme as useAppTheme,
} from "../../../contexts/ThemeContext";
import { useTranslation } from "../../../hooks/useTranslation";

const APPEARANCE_OPTIONS: {
  value: ColorSchemePreference;
  labelKey: "appearanceLight" | "appearanceDark" | "appearanceSystem";
}[] = [
  { value: "light", labelKey: "appearanceLight" },
  { value: "dark", labelKey: "appearanceDark" },
  { value: "system", labelKey: "appearanceSystem" },
];

export default function PreferencesAppearanceScreen() {
  const theme = useTheme();
  const { themeColors } = useAppTheme();
  const router = useRouter();
  const { translations } = useTranslation();
  const { colorSchemePreference, setColorScheme } = useAppTheme();

  const handleBack = () => {
    router.back();
  };

  const handleSelect = async (value: ColorSchemePreference) => {
    await setColorScheme(value);
  };

  const t = translations.settings;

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
        <Appbar.Content title={t.appearance} />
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
          {t.appearanceScreenDescription}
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
              APPEARANCE_OPTIONS[i].value === colorSchemePreference
            }
          >
            {APPEARANCE_OPTIONS.map((opt) => {
              const isSelected = colorSchemePreference === opt.value;
              const label = t[opt.labelKey];
              return (
                <List.Item
                  key={opt.value}
                  lines={1}
                  title={label}
                  onPress={() => handleSelect(opt.value)}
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
