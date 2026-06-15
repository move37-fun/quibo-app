/**
 * Preferences screen — appearance and language for the app starter template.
 */
import { useRouter } from "expo-router";
import React, { useEffect } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { Appbar, useTheme } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppBar } from "../../../components/app_bars";
import { List } from "../../../components/lists";
import { layout } from "../../../constants/design";
import { useAuth } from "../../../contexts/AuthContext";
import { useLanguage } from "../../../contexts/LanguageContext";
import { useNavigationBarVisibility } from "../../../contexts/NavigationBarVisibilityContext";
import type { ColorSchemePreference } from "../../../contexts/ThemeContext";
import { useTheme as useAppTheme } from "../../../contexts/ThemeContext";
import { useFadeNavigation } from "../../../hooks/useFadeNavigation";
import { useTranslation } from "../../../hooks/useTranslation";

function getAppearanceLabel(
  preference: ColorSchemePreference,
  t: {
    appearanceLight: string;
    appearanceDark: string;
    appearanceSystem: string;
  },
): string {
  switch (preference) {
    case "light":
      return t.appearanceLight;
    case "dark":
      return t.appearanceDark;
    case "system":
    default:
      return t.appearanceSystem;
  }
}

export default function PreferencesIndexScreen() {
  const { themeColors, colorSchemePreference } = useAppTheme();
  const theme = useTheme();
  const router = useFadeNavigation();
  const expoRouter = useRouter();
  const { setHidden: setNavigationBarHidden } = useNavigationBarVisibility();
  const { translations } = useTranslation();
  const { preferredLanguage, getLanguageDisplayName } = useLanguage();
  const { user } = useAuth();

  useEffect(() => {
    setNavigationBarHidden(true);
    return () => setNavigationBarHidden(false);
  }, [setNavigationBarHidden]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)/profile");
    }
  };

  const handleLanguagePress = () => {
    expoRouter.push("/preferences/language");
  };

  const handleAppearancePress = () => {
    expoRouter.push("/preferences/appearance");
  };

  const handleSecurityPress = () => {
    expoRouter.push("/account/security");
  };

  const handleDeleteAccountPress = () => {
    expoRouter.push("/account/delete-account");
  };

  const t = translations.settings;

  return (
    <SafeAreaView
      edges={{
        left: "maximum",
        right: "maximum",
        bottom: "additive",
        top: "off",
      }}
      style={[styles.container, { backgroundColor: theme.colors.background }]}
    >
      <AppBar mode="small" style={styles.appbarHeader}>
        <Appbar.BackAction
          onPress={handleBack}
          color={theme.colors.onSurface}
          accessibilityLabel={translations.common.back}
        />
        <Appbar.Content
          title={translations.accountScreen.preferences}
          color={theme.colors.onSurface}
        />
      </AppBar>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingBottom: layout.contentBottomSpacing,
            paddingLeft: layout.contentHorizontalPaddingMin,
            paddingRight: layout.contentHorizontalPaddingMin,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <List.Card variant="segmented" style={styles.sectionCard}>
          <List.Group itemBackgroundColor={themeColors.surfaceContainerLow}>
            <List.Item
              lines={2}
              title={t.appLanguage}
              description={getLanguageDisplayName(preferredLanguage)}
              left={(props) => (
                <List.Icon
                  {...props}
                  icon="translate"
                  color={theme.colors.onSurface}
                />
              )}
              right={(props) => (
                <List.Icon
                  {...props}
                  icon="chevron-right"
                  color={theme.colors.onSurfaceVariant}
                />
              )}
              onPress={handleLanguagePress}
              titleStyle={{ color: theme.colors.onSurface }}
              descriptionStyle={{ color: theme.colors.onSurfaceVariant }}
            />
            <List.Item
              lines={2}
              title={t.appearance}
              description={getAppearanceLabel(colorSchemePreference, t)}
              left={(props) => (
                <List.Icon
                  {...props}
                  icon="theme-light-dark"
                  color={theme.colors.onSurface}
                />
              )}
              right={(props) => (
                <List.Icon
                  {...props}
                  icon="chevron-right"
                  color={theme.colors.onSurfaceVariant}
                />
              )}
              onPress={handleAppearancePress}
              titleStyle={{ color: theme.colors.onSurface }}
              descriptionStyle={{ color: theme.colors.onSurfaceVariant }}
            />
            {user != null && (
              <List.Item
                title={translations.accountScreen.security}
                left={(props) => (
                  <List.Icon
                    {...props}
                    icon="shield-account-outline"
                    color={theme.colors.onSurface}
                  />
                )}
                right={(props) => (
                  <List.Icon
                    {...props}
                    icon="chevron-right"
                    color={theme.colors.onSurfaceVariant}
                  />
                )}
                onPress={handleSecurityPress}
                titleStyle={{ color: theme.colors.onSurface }}
                descriptionStyle={{ color: theme.colors.onSurfaceVariant }}
              />
            )}
          </List.Group>
        </List.Card>

        {user != null && (
          <List.Card
            variant="segmented"
            style={[
              styles.sectionCard,
              { marginTop: layout.detailSectionSpacing },
            ]}
          >
            <List.Group itemBackgroundColor={themeColors.surfaceContainerLow}>
              <List.Item
                title={translations.accountScreen.deleteAccount}
                left={(props) => (
                  <List.Icon
                    {...props}
                    icon="account-remove-outline"
                    color={theme.colors.error}
                  />
                )}
                right={(props) => (
                  <List.Icon
                    {...props}
                    icon="chevron-right"
                    color={theme.colors.onSurfaceVariant}
                  />
                )}
                onPress={handleDeleteAccountPress}
                titleStyle={{ color: theme.colors.error }}
              />
            </List.Group>
          </List.Card>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: layout.contentTopSpacing,
  },
  sectionCard: {},
  appbarHeader: {},
});
