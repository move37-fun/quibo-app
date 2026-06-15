/**
 * Email confirmation success page (route: /verify-email).
 *
 * Shown when the user opens the email confirmation link (sign-up or email change).
 * When the URL had tokens, AuthContext has already set the session. When the URL had no hash
 * (e.g. opened via Universal Link on iOS), openedVerifyEmailWithoutHash or opened=1 is set and we
 * still show "Email confirmed" so the user sees a clear outcome and can sign in from (tabs).
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import React, { useEffect } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Text } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../../components/buttons";
import { iconSize, layout, spacing } from "../../constants/design";
import { useAuth } from "../../contexts/AuthContext";
import { useTheme } from "../../contexts/ThemeContext";
import { useFadeNavigation } from "../../hooks/useFadeNavigation";
import { useNavigationBarHeight } from "../../hooks/useNavigationBarHeight";
import { useTranslation } from "../../hooks/useTranslation";

export default function AuthVerifyEmailSuccessPage() {
  const { themeColors } = useTheme();
  const { translations } = useTranslation();
  const router = useFadeNavigation();
  const bottomNavHeight = useNavigationBarHeight();
  const { openedVerifyEmailWithoutHash, clearOpenedVerifyEmailWithoutHash } =
    useAuth();
  const { context, opened } = useLocalSearchParams<{
    context?: string;
    opened?: string;
  }>();
  const isConfirm =
    context === "confirm" || openedVerifyEmailWithoutHash || opened === "1";

  useEffect(() => {
    if (openedVerifyEmailWithoutHash) clearOpenedVerifyEmailWithoutHash();
  }, [openedVerifyEmailWithoutHash, clearOpenedVerifyEmailWithoutHash]);

  const handleOk = () => {
    // Web: return to marketing landing; native: go to tabbed app.
    if (Platform.OS === "web") {
      router.replace("/");
    } else {
      router.replace("/(tabs)");
    }
  };

  const title = isConfirm
    ? translations.accountScreen.emailConfirmedSuccessTitle
    : translations.accountScreen.emailUpdatedSuccessTitle;
  const message = isConfirm
    ? translations.accountScreen.emailConfirmedSuccessMessage
    : translations.accountScreen.emailUpdatedSuccessMessage;

  return (
    <SafeAreaView
      edges={["left", "right", "top", "bottom"]}
      style={[styles.container, { backgroundColor: themeColors.background }]}
    >
      <View
        style={[
          styles.content,
          {
            paddingHorizontal: layout.contentHorizontalPaddingMin,
            paddingBottom: bottomNavHeight + layout.contentBottomSpacing,
          },
        ]}
      >
        <MaterialCommunityIcons
          name="email-check-outline"
          size={iconSize.xl}
          color={themeColors.primary}
        />
        <Text
          variant="headlineSmall"
          style={[styles.title, { color: themeColors.onSurface }]}
        >
          {title}
        </Text>
        <Text
          variant="bodyMedium"
          style={[styles.message, { color: themeColors.onSurfaceVariant }]}
        >
          {message}
        </Text>
        <Button onPress={handleOk} style={styles.button}>
          {translations.alerts.ok}
        </Button>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
    maxWidth: layout.contentMaxWidthNarrow,
    width: "100%",
    alignSelf: "center",
    justifyContent: "center",
    alignItems: "center",
  },
  title: {
    marginTop: spacing.md,
    textAlign: "center",
  },
  message: {
    marginTop: spacing.sm,
    textAlign: "center",
  },
  button: {
    marginTop: layout.sectionSpacing,
  },
});
