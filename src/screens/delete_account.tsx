/**
 * Delete Account Screen
 *
 * Dedicated screen that explains permanent data deletion and provides a
 * "Confirm to delete account" button. Reached from Preferences → Delete account.
 * Tapping the button shows a final native Alert; confirming there calls the
 * delete-account Edge Function and signs the user out.
 */
import React, { useState } from "react";
import { Alert, ScrollView, StyleSheet } from "react-native";
import { impactMedium } from "../lib/haptics";
import { Appbar, Text, useTheme } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppBar } from "../components/app_bars";
import { Button } from "../components/buttons";
import { layout, typography } from "../constants/design";
import { useAuth } from "../contexts/AuthContext";
import { useNavigationBarVisibility } from "../contexts/NavigationBarVisibilityContext";
import { useFadeNavigation } from "../hooks/useFadeNavigation";
import { useTranslation } from "../hooks/useTranslation";

interface DeleteAccountScreenProps {
  onBack: () => void;
}

export function DeleteAccountScreen({ onBack }: DeleteAccountScreenProps) {
  const { deleteAccount } = useAuth();
  const theme = useTheme();
  const router = useFadeNavigation();
  const { translations } = useTranslation();
  const { setHidden: setNavigationBarHidden } = useNavigationBarVisibility();
  const [isDeleting, setIsDeleting] = useState(false);

  React.useEffect(() => {
    setNavigationBarHidden(true);
    return () => setNavigationBarHidden(false);
  }, [setNavigationBarHidden]);

  /** Shows native confirmation dialog, then calls deleteAccount and navigates on success. */
  const handleConfirmPress = () => {
    Alert.alert(
      translations.accountScreen.deleteAccountConfirmTitle,
      translations.accountScreen.deleteAccountConfirmMessage,
      [
        { text: translations.common.cancel, style: "cancel" },
        {
          text: translations.accountScreen.deleteAccount,
          style: "destructive",
          onPress: async () => {
            impactMedium();
            setIsDeleting(true);
            const result = await deleteAccount();
            setIsDeleting(false);
            if (result.success) {
              router.replace("/(tabs)/profile");
            } else if (result.error) {
              Alert.alert(translations.common.error, result.error, [
                { text: translations.common.confirm },
              ]);
            }
          },
        },
      ],
    );
  };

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
          onPress={onBack}
          color={theme.colors.onSurface}
          accessibilityLabel={translations.common.back}
        />
        <Appbar.Content
          title={translations.accountScreen.deleteAccount}
          color={theme.colors.onSurface}
        />
      </AppBar>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: layout.contentBottomSpacing },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <Text
          variant="titleLarge"
          style={[styles.sectionTitle, { color: theme.colors.onSurface }]}
        >
          {translations.accountScreen.deleteAccountConfirmTitle}
        </Text>
        <Text
          variant="bodyLarge"
          style={[styles.bodyText, { color: theme.colors.onSurfaceVariant }]}
        >
          {translations.accountScreen.deleteAccountConfirmMessage}
        </Text>
        <Button
          onPress={handleConfirmPress}
          loading={isDeleting}
          disabled={isDeleting}
          buttonColor={theme.colors.error}
          textColor={theme.colors.onError}
          style={styles.button}
        >
          {translations.accountScreen.deleteAccountConfirmButton}
        </Button>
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
    paddingHorizontal: layout.contentHorizontalPaddingMin,
  },
  sectionTitle: {
    ...typography.titleLarge,
    marginBottom: layout.detailSectionTitleMarginBottom,
  },
  bodyText: {
    ...typography.bodyLarge,
    marginBottom: layout.sectionSpacing,
  },
  button: {
    marginTop: 0,
  },
});
