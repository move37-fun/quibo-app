/**
 * Account screen — platform-only profile and settings for the app starter template.
 */
import Constants from "expo-constants";
import { useFocusEffect } from "expo-router";
import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Appbar, Avatar, Text, useTheme } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppBar } from "../components/app_bars";
import { AvatarImage } from "../components/AvatarImage";
import { Button } from "../components/buttons";
import { EmptyState } from "../components/EmptyState";
import { List } from "../components/lists";
import { AccountScreenSkeleton } from "../components/skeletons/AccountScreenSkeleton";
import { layout, spacing, typography } from "../constants/design";
import { useAuth } from "../contexts/AuthContext";
import { useTheme as useAppTheme } from "../contexts/ThemeContext";
import { useNavigationBarHeight } from "../hooks/useNavigationBarHeight";
import { useTranslation } from "../hooks/useTranslation";
import { resolveProfilePictureDisplayUri } from "../lib/storage";
import { Profile, supabase } from "../lib/supabase";

interface AccountScreenProps {
  /** Profile to display; omit for guest (unsigned) mode. */
  userId?: string | null;
  /** Guest settings overlay: show close instead of tab chrome. */
  onBack?: () => void;
  onEditPress?: () => void;
  onPreferencesPress?: () => void;
  onSecurityPress?: () => void;
  onHelpDeskPress?: () => void;
  onPrivacyPress?: () => void;
  onTermsPress?: () => void;
}

export function AccountScreen({
  userId,
  onBack,
  onEditPress,
  onPreferencesPress,
  onSecurityPress,
  onHelpDeskPress,
  onPrivacyPress,
  onTermsPress,
}: AccountScreenProps) {
  const { user: currentUser, signOut } = useAuth();
  const { translations } = useTranslation();
  const { themeColors } = useAppTheme();
  const theme = useTheme();
  const bottomNavHeight = useNavigationBarHeight();

  const [profile, setProfile] = useState<Profile | null>(null);
  const [isLoading, setIsLoading] = useState(() => userId != null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const lastLoadedUserUpdatedAt = useRef<string | null>(null);

  const isGuest = userId == null;
  const isOwnProfile = !isGuest && currentUser?.id === userId;
  const isAccountTab = !onBack && !!onPreferencesPress;

  const appVersion =
    Constants.expoConfig?.version ?? Constants.nativeAppVersion ?? "—";

  const profileSelect =
    "id, email, username, display_name, first_name, last_name, full_name, profile_picture, description, preferred_language, created_at, updated_at";

  const fetchProfile = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase
      .from("profiles")
      .select(profileSelect)
      .eq("id", userId)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      setProfile(data);
      lastLoadedUserUpdatedAt.current = data.updated_at;
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let cancelled = false;
      (async () => {
        try {
          setIsLoading((prev) => (profile ? prev : true));
          const { data, error } = await supabase
            .from("profiles")
            .select(profileSelect)
            .eq("id", userId)
            .maybeSingle();
          if (cancelled) return;
          if (error) throw error;
          if (
            data &&
            data.updated_at !== lastLoadedUserUpdatedAt.current
          ) {
            setProfile(data);
            lastLoadedUserUpdatedAt.current = data.updated_at;
          }
        } catch {
          if (!cancelled) setProfile(null);
        } finally {
          if (!cancelled) setIsLoading(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [userId, profile]),
  );

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await fetchProfile();
    } finally {
      setIsRefreshing(false);
    }
  }, [fetchProfile]);

  const handleSignOut = useCallback(() => {
    Alert.alert(
      translations.accountScreenSignOut.signOutConfirmTitle,
      translations.accountScreenSignOut.signOutConfirmMessage,
      [
        { text: translations.common.cancel, style: "cancel" },
        {
          text: translations.accountScreen.signOut,
          style: "destructive",
          onPress: () => {
            void signOut();
          },
        },
      ],
    );
  }, [signOut, translations]);

  const displayName = useMemo(() => {
    if (!profile) return "";
    return (
      profile.display_name ||
      profile.full_name ||
      [profile.first_name, profile.last_name].filter(Boolean).join(" ") ||
      profile.username ||
      profile.email ||
      ""
    );
  }, [profile]);

  const avatarUri = useMemo(
    () => resolveProfilePictureDisplayUri(profile?.profile_picture),
    [profile?.profile_picture],
  );

  if (!isGuest && isLoading && !profile) {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: themeColors.background }]}
        edges={["left", "right", "bottom"]}
      >
        {isAccountTab ? (
          <AppBar mode="small">
            <Appbar.Content title={translations.settings.account} />
          </AppBar>
        ) : onBack ? (
          <AppBar mode="small">
            <Appbar.BackAction onPress={onBack} />
            <Appbar.Content title={translations.accountScreen.account} />
          </AppBar>
        ) : null}
        <AccountScreenSkeleton
          contentContainerStyle={{
            paddingBottom: bottomNavHeight + layout.contentBottomSpacing,
          }}
        />
      </SafeAreaView>
    );
  }

  if (!isGuest && !profile) {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: themeColors.background }]}
        edges={["left", "right", "bottom"]}
      >
        <EmptyState
          icon="account-off-outline"
          title={translations.profileScreen.profileNotFound}
        >
          {onBack ? (
            <Button variant="outlined" onPress={onBack}>
              {translations.profileScreen.goBack}
            </Button>
          ) : null}
        </EmptyState>
      </SafeAreaView>
    );
  }

  const contentBottomPadding =
    (isAccountTab ? bottomNavHeight : 0) + layout.contentBottomSpacing;

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: themeColors.background }]}
      edges={["left", "right", "bottom"]}
    >
      {isAccountTab && (
        <AppBar mode="small">
          <Appbar.Content title={translations.settings.account} />
        </AppBar>
      )}
      {onBack && (
        <AppBar mode="small">
          <Appbar.BackAction onPress={onBack} />
          <Appbar.Content title={translations.accountScreen.account} />
        </AppBar>
      )}

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingBottom: contentBottomPadding,
            paddingHorizontal: layout.contentHorizontalPaddingMin,
          },
        ]}
        refreshControl={
          isOwnProfile ? (
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
            />
          ) : undefined
        }
        showsVerticalScrollIndicator={false}
      >
        {isOwnProfile && profile && (
          <View style={styles.profileHeader}>
            {avatarUri ? (
              <AvatarImage size={96} source={{ uri: avatarUri }} />
            ) : (
              <Avatar.Text
                size={96}
                label={(displayName.charAt(0) || "?").toUpperCase()}
              />
            )}
            <Text
              variant="headlineSmall"
              style={[styles.displayName, { color: theme.colors.onSurface }]}
            >
              {displayName}
            </Text>
            {profile.username ? (
              <Text
                variant="bodyMedium"
                style={{ color: theme.colors.onSurfaceVariant }}
              >
                @{profile.username}
              </Text>
            ) : null}
            {onEditPress ? (
              <Button
                variant="outlined"
                onPress={onEditPress}
                style={styles.editButton}
              >
                {translations.accountScreen.editProfile}
              </Button>
            ) : null}
          </View>
        )}

        {(isOwnProfile || isGuest) && onPreferencesPress && (
          <View style={styles.section}>
            <Text
              variant="titleLarge"
              style={[styles.sectionTitle, { color: theme.colors.onSurface }]}
            >
              {translations.accountScreen.general}
            </Text>
            <List.Card variant="segmented">
              <List.Group itemBackgroundColor={themeColors.surfaceContainerLow}>
                <List.Item
                  title={translations.accountScreen.preferences}
                  left={(props) => (
                    <List.Icon
                      {...props}
                      icon="cog-outline"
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
                  onPress={onPreferencesPress}
                  titleStyle={{ color: theme.colors.onSurface }}
                />
                {isOwnProfile && onSecurityPress && (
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
                    onPress={onSecurityPress}
                    titleStyle={{ color: theme.colors.onSurface }}
                  />
                )}
                {onHelpDeskPress && (
                  <List.Item
                    title={translations.settings.helpDesk}
                    left={(props) => (
                      <List.Icon
                        {...props}
                        icon="help-circle-outline"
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
                    onPress={onHelpDeskPress}
                    titleStyle={{ color: theme.colors.onSurface }}
                  />
                )}
              </List.Group>
            </List.Card>
          </View>
        )}

        {(isOwnProfile || isGuest) && (
          <View style={styles.section}>
            <Text
              variant="titleLarge"
              style={[styles.sectionTitle, { color: theme.colors.onSurface }]}
            >
              {translations.settings.legal}
            </Text>
            <List.Card variant="segmented">
              <List.Group itemBackgroundColor={themeColors.surfaceContainerLow}>
                <List.Item
                  title={translations.settings.privacyPolicy}
                  left={(props) => (
                    <List.Icon
                      {...props}
                      icon="shield-account-outline"
                      color={theme.colors.onSurface}
                    />
                  )}
                  onPress={onPrivacyPress ?? (() => {})}
                  titleStyle={{ color: theme.colors.onSurface }}
                />
                <List.Item
                  title={translations.settings.termsOfUse}
                  left={(props) => (
                    <List.Icon
                      {...props}
                      icon="file-document-outline"
                      color={theme.colors.onSurface}
                    />
                  )}
                  onPress={onTermsPress ?? (() => {})}
                  titleStyle={{ color: theme.colors.onSurface }}
                />
              </List.Group>
            </List.Card>
          </View>
        )}

        {(isOwnProfile || isGuest) && (
          <View style={styles.section}>
            <Text
              variant="titleLarge"
              style={[styles.sectionTitle, { color: theme.colors.onSurface }]}
            >
              {translations.settings.appInformation}
            </Text>
            <List.Card variant="segmented">
              <List.Group itemBackgroundColor={themeColors.surfaceContainerLow}>
                <List.Item
                  title={translations.settings.version}
                  right={() => (
                    <Text
                      variant="bodyMedium"
                      style={{ color: theme.colors.onSurfaceVariant }}
                    >
                      {appVersion}
                    </Text>
                  )}
                  left={(props) => (
                    <List.Icon
                      {...props}
                      icon="information-outline"
                      color={theme.colors.onSurface}
                    />
                  )}
                  titleStyle={{ color: theme.colors.onSurface }}
                  disabled
                />
              </List.Group>
            </List.Card>
          </View>
        )}

        {isOwnProfile && (
          <Button
            variant="outlined"
            onPress={handleSignOut}
            style={styles.signOutButton}
          >
            {translations.accountScreen.signOut}
          </Button>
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
  profileHeader: {
    alignItems: "center",
    paddingVertical: spacing.xl,
  },
  displayName: {
    marginTop: spacing.md,
    textAlign: "center",
    ...typography.titleLarge,
  },
  editButton: {
    marginTop: spacing.md,
  },
  section: {
    marginBottom: layout.detailSectionSpacing,
  },
  sectionTitle: {
    marginBottom: spacing.sm,
  },
  signOutButton: {
    marginTop: spacing.md,
    borderColor: "transparent",
  },
});
