/**
 * Profile tab — account screen or embedded auth when signed out.
 */
import { useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Appbar } from "react-native-paper";
import Animated, { Easing, SlideOutRight } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppBar } from "../../components/app_bars";
import { AccountScreenSkeleton } from "../../components/skeletons/AccountScreenSkeleton";
import { duration, easing, layout } from "../../constants/design";
import { useAuth } from "../../contexts/AuthContext";
import { useTheme } from "../../contexts/ThemeContext";
import { useFadeNavigation } from "../../hooks/useFadeNavigation";
import { useNavigationBarHeight } from "../../hooks/useNavigationBarHeight";
import { useTranslation } from "../../hooks/useTranslation";
import { AccountScreen } from "../../screens/account";
import { AuthScreen, type AuthMode } from "../../screens/auth";

export default function ProfileTab() {
  const router = useFadeNavigation();
  const { user, isLoading, isEmailVerified, signOut } = useAuth();
  const { themeColors } = useTheme();
  const { translations } = useTranslation();
  const bottomNavHeight = useNavigationBarHeight();
  const { auth: authParam } = useLocalSearchParams<{ auth?: string }>();
  const guestAuthMode: AuthMode =
    authParam === "signup" ? "signup" : "signin";

  /** When true (unsigned only), show settings overlay instead of auth form. */
  const [showGuestSettings, setShowGuestSettings] = useState(false);

  const handlePreferencesPress = () => {
    router.push("/preferences");
  };

  const handleHelpDeskPress = () => {
    router.push("/account/help");
  };

  const handlePrivacyPress = () => {
    router.push("/account/privacy");
  };

  const handleTermsPress = () => {
    router.push("/account/terms");
  };

  if (isLoading && !user) {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: themeColors.background }]}
        edges={["left", "right", "bottom"]}
      >
        <AppBar mode="small" style={styles.appbarHeader}>
          <Appbar.Content title={translations.settings.account} />
        </AppBar>
        <AccountScreenSkeleton
          contentContainerStyle={{
            paddingBottom: bottomNavHeight + layout.contentBottomSpacing,
          }}
        />
      </SafeAreaView>
    );
  }

  if (!user) {
    if (showGuestSettings) {
      return (
        <Animated.View
          style={[styles.container, { backgroundColor: themeColors.background }]}
          exiting={SlideOutRight.duration(duration.medium2).easing(
            Easing.bezier(...easing.emphasizedAccelerate),
          )}
        >
          <SafeAreaView style={styles.container} edges={["left", "right", "bottom"]}>
            <AppBar mode="small" style={styles.appbarHeader}>
              <Appbar.Content title={translations.settings.account} />
              <Appbar.Action
                icon="close"
                onPress={() => setShowGuestSettings(false)}
                accessibilityLabel={translations.common.close}
              />
            </AppBar>
            <AccountScreen
              userId={null}
              onBack={() => setShowGuestSettings(false)}
              onPreferencesPress={handlePreferencesPress}
              onHelpDeskPress={handleHelpDeskPress}
              onPrivacyPress={handlePrivacyPress}
              onTermsPress={handleTermsPress}
            />
          </SafeAreaView>
        </Animated.View>
      );
    }

    return (
      <SafeAreaView style={styles.container} edges={["left", "right", "bottom"]}>
        <AppBar mode="small" style={styles.appbarHeader}>
          <Appbar.Content title={translations.settings.account} />
          <Appbar.Action
            icon="cog"
            onPress={() => setShowGuestSettings(true)}
            accessibilityLabel={translations.accountScreen.preferences}
          />
        </AppBar>
        <View style={styles.authContent}>
          <AuthScreen
            key="guest"
            embedded
            initialMode={guestAuthMode}
            contentPadding={layout.contentHorizontalPaddingMin}
          />
        </View>
      </SafeAreaView>
    );
  }

  if (user && !isEmailVerified) {
    if (showGuestSettings) {
      return (
        <Animated.View
          style={[styles.container, { backgroundColor: themeColors.background }]}
          exiting={SlideOutRight.duration(duration.medium2).easing(
            Easing.bezier(...easing.emphasizedAccelerate),
          )}
        >
          <SafeAreaView style={styles.container} edges={["left", "right", "bottom"]}>
            <AppBar mode="small" style={styles.appbarHeader}>
              <Appbar.Content title={translations.settings.account} />
              <Appbar.Action
                icon="close"
                onPress={() => setShowGuestSettings(false)}
                accessibilityLabel={translations.common.close}
              />
            </AppBar>
            <AccountScreen
              userId={null}
              onBack={() => setShowGuestSettings(false)}
              onPreferencesPress={handlePreferencesPress}
              onHelpDeskPress={handleHelpDeskPress}
              onPrivacyPress={handlePrivacyPress}
              onTermsPress={handleTermsPress}
            />
          </SafeAreaView>
        </Animated.View>
      );
    }

    return (
      <SafeAreaView style={styles.container} edges={["left", "right", "bottom"]}>
        <AppBar mode="small" style={styles.appbarHeader}>
          <Appbar.Content title={translations.settings.account} />
          <Appbar.Action
            icon="cog"
            onPress={() => setShowGuestSettings(true)}
            accessibilityLabel={translations.accountScreen.preferences}
          />
        </AppBar>
        <View style={styles.authContent}>
          <AuthScreen
            key="verify-email"
            embedded
            initialMode="verify-email"
            contentPadding={layout.contentHorizontalPaddingMin}
            onClose={async () => {
              await signOut();
              router.replace("/(tabs)/profile");
            }}
          />
        </View>
      </SafeAreaView>
    );
  }

  const handleEditPress = () => {
    router.push("/account/edit");
  };

  const handleSecurityPress = () => {
    router.push("/account/security");
  };

  return (
    <AccountScreen
      userId={user.id}
      onEditPress={handleEditPress}
      onPreferencesPress={handlePreferencesPress}
      onSecurityPress={handleSecurityPress}
      onHelpDeskPress={handleHelpDeskPress}
      onPrivacyPress={handlePrivacyPress}
      onTermsPress={handleTermsPress}
    />
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  authContent: {
    flex: 1,
  },
  appbarHeader: {},
});
