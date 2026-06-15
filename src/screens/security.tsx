/**
 * Security Screen
 *
 * Account security settings: change password (current + new + confirm), or set new password
 * when in recovery mode (e.g. after opening reset-password link from email; new + confirm only).
 * Reached from Account → Security or via /account/security?recovery=1. Hides bottom tab bar while mounted.
 */
import React, { useState } from "react";
import {
    Alert,
    Keyboard,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
} from "react-native";
import { Appbar, Text, TextInput, useTheme } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppBar } from "../components/app_bars";
import { Button } from "../components/buttons";
import { layout, spacing, typography } from "../constants/design";
import { useAuth } from "../contexts/AuthContext";
import { useNavigationBarVisibility } from "../contexts/NavigationBarVisibilityContext";
import { useFadeNavigation } from "../hooks/useFadeNavigation";
import { useTranslation } from "../hooks/useTranslation";

/** Minimum length for new passwords (enforced by backend). */
const MIN_PASSWORD_LENGTH = 10;

/** Props for the security screen; onBack is called after a successful password change/set. */
interface SecurityScreenProps {
  onBack: () => void;
  /** When true, show only new password + confirm (recovery from reset-password link); uses updatePassword. */
  recoveryMode?: boolean;
}

export function SecurityScreen({ onBack, recoveryMode = false }: SecurityScreenProps) {
  const { changePassword, updatePassword } = useAuth();
  const theme = useTheme();
  const router = useFadeNavigation();
  const { translations } = useTranslation();
  const { setHidden: setNavigationBarHidden } = useNavigationBarVisibility();

  // Form state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [currentPasswordVisible, setCurrentPasswordVisible] = useState(false);
  const [newPasswordVisible, setNewPasswordVisible] = useState(false);
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  /** Inline error for recovery flow (set new password); visible on web where Alert.alert is unreliable. */
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  // Validation (inline feedback; server also validates)
  const newPasswordTooShort =
    newPassword.length > 0 && newPassword.length < MIN_PASSWORD_LENGTH;
  const passwordsMismatch =
    confirmPassword.length > 0 && newPassword !== confirmPassword;
  const canSubmit = recoveryMode
    ? newPassword.length >= MIN_PASSWORD_LENGTH && newPassword === confirmPassword
    : currentPassword.trim().length > 0 &&
      newPassword.length >= MIN_PASSWORD_LENGTH &&
      newPassword === confirmPassword;

  // Hide bottom tab bar while this screen is mounted
  React.useEffect(() => {
    setNavigationBarHidden(true);
    return () => setNavigationBarHidden(false);
  }, [setNavigationBarHidden]);

  /** Navigate back or to profile if no history; dismiss keyboard. */
  const handleBack = () => {
    Keyboard.dismiss();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)/profile");
    }
  };

  /** Recovery flow: set new password (no current password). */
  const handleSetNewPassword = async () => {
    Keyboard.dismiss();
    setRecoveryError(null);
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.passwordTooShort,
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.passwordMismatch,
      );
      return;
    }
    setIsLoading(true);
    const result = await updatePassword(newPassword);
    setIsLoading(false);
    if (result.success) {
      setNewPassword("");
      setConfirmPassword("");
      onBack();
      setTimeout(() => {
        Alert.alert(
          translations.common.success,
          translations.accountScreen.changePasswordSuccess,
        );
      }, 500);
    } else {
      const errorMsg =
        result.error || translations.accountScreen.changePasswordFailed;
      setRecoveryError(errorMsg);
      Alert.alert(translations.common.error, errorMsg);
    }
  };

  /** In-app change password (current + new + confirm). */
  const handleChangePassword = async () => {
    Keyboard.dismiss();

    if (!currentPassword.trim()) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.currentPasswordRequired,
      );
      return;
    }

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.passwordTooShort,
      );
      return;
    }

    if (newPassword !== confirmPassword) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.passwordMismatch,
      );
      return;
    }

    setIsLoading(true);
    const result = await changePassword(currentPassword, newPassword);
    setIsLoading(false);

    if (result.success) {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      onBack();
      setTimeout(() => {
        Alert.alert(
          translations.common.success,
          translations.accountScreen.changePasswordSuccess,
        );
      }, 500);
    } else {
      const errorMessage =
        result.error === "CURRENT_PASSWORD_INVALID"
          ? translations.accountScreen.currentPasswordIncorrect
          : result.error || translations.accountScreen.changePasswordFailed;
      Alert.alert(translations.common.error, errorMessage);
    }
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
      {/* App bar: back, title */}
      <AppBar mode="small" style={styles.appbarHeader}>
        <Appbar.BackAction
          onPress={handleBack}
          color={theme.colors.onSurface}
          accessibilityLabel={translations.common.back}
        />
        <Appbar.Content
          title={
            recoveryMode
              ? translations.accountScreen.setNewPassword
              : translations.accountScreen.security
          }
          color={theme.colors.onSurface}
        />
      </AppBar>

      <KeyboardAvoidingView
        style={styles.keyboardView}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: layout.contentBottomSpacing },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Form title: set new password (recovery) or change password (in-app) */}
          <Text
            variant="titleLarge"
            style={[styles.sectionTitle, { color: theme.colors.onSurface }]}
          >
            {recoveryMode
              ? translations.accountScreen.setNewPassword
              : translations.accountScreen.changePassword}
          </Text>

          {/* Current password only when changing password in-app, not in recovery */}
          {!recoveryMode && (
            <TextInput
              label={translations.accountScreen.currentPassword}
              value={currentPassword}
              onChangeText={setCurrentPassword}
              mode="outlined"
              secureTextEntry={!currentPasswordVisible}
              textContentType="password"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="password"
              right={
                <TextInput.Icon
                  icon={
                    currentPasswordVisible ? "eye-off-outline" : "eye-outline"
                  }
                  onPress={() => setCurrentPasswordVisible((v) => !v)}
                />
              }
              style={styles.input}
              outlineColor={theme.colors.outline}
              activeOutlineColor={theme.colors.primary}
            />
          )}

          <TextInput
            label={translations.accountScreen.newPassword}
            value={newPassword}
            onChangeText={(t) => {
              setNewPassword(t);
              setRecoveryError(null);
            }}
            mode="outlined"
            secureTextEntry={!newPasswordVisible}
            textContentType="newPassword"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            error={newPasswordTooShort}
            right={
              <TextInput.Icon
                icon={newPasswordVisible ? "eye-off-outline" : "eye-outline"}
                onPress={() => setNewPasswordVisible((v) => !v)}
              />
            }
            style={[
              styles.input,
              newPasswordTooShort && styles.inputWithHelperAbove,
            ]}
            outlineColor={
              newPasswordTooShort ? theme.colors.error : theme.colors.outline
            }
            activeOutlineColor={
              newPasswordTooShort ? theme.colors.error : theme.colors.primary
            }
          />
          {/* Show min-length message only when user has typed and password is too short; hide when empty or >= 10 chars. */}
          {newPasswordTooShort && (
            <Text
              variant="bodySmall"
              style={[
                styles.helperHint,
                { color: theme.colors.error },
                styles.helperHintAboveError,
              ]}
            >
              {translations.accountScreen.newPasswordMinLengthHint}
            </Text>
          )}

          <TextInput
            label={translations.accountScreen.confirmNewPassword}
            value={confirmPassword}
            onChangeText={(t) => {
              setConfirmPassword(t);
              setRecoveryError(null);
            }}
            mode="outlined"
            secureTextEntry={!confirmPasswordVisible}
            textContentType="newPassword"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            error={passwordsMismatch}
            right={
              <TextInput.Icon
                icon={
                  confirmPasswordVisible ? "eye-off-outline" : "eye-outline"
                }
                onPress={() => setConfirmPasswordVisible((v) => !v)}
              />
            }
            style={[
              styles.input,
              passwordsMismatch && styles.inputWithHelperAbove,
            ]}
            outlineColor={
              passwordsMismatch ? theme.colors.error : theme.colors.outline
            }
            activeOutlineColor={
              passwordsMismatch ? theme.colors.error : theme.colors.primary
            }
          />
          {passwordsMismatch && (
            <Text
              variant="bodySmall"
              style={[styles.helperError, { color: theme.colors.error }]}
            >
              {translations.accountScreen.passwordMismatch}
            </Text>
          )}

          {recoveryMode && recoveryError && (
            <Text
              variant="bodyMedium"
              style={[styles.recoveryError, { color: theme.colors.error }]}
            >
              {recoveryError}
            </Text>
          )}

          <Button
            onPress={recoveryMode ? handleSetNewPassword : handleChangePassword}
            loading={isLoading}
            disabled={isLoading || !canSubmit}
            style={styles.button}
          >
            {recoveryMode
              ? translations.accountScreen.setNewPassword
              : translations.accountScreen.changePassword}
          </Button>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  appbarHeader: {},
  keyboardView: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: layout.contentTopSpacing,
    paddingHorizontal: layout.contentHorizontalPaddingMin,
  },
  /** Section heading above form; matches account/help/profile (titleLarge + margin). */
  sectionTitle: {
    ...typography.titleLarge,
    marginBottom: layout.detailSectionTitleMarginBottom,
  },
  input: {
    marginBottom: layout.sectionSpacing,
  },
  /** Smaller gap when helper text sits below the input; section spacing goes below the helper. */
  inputWithHelperAbove: {
    marginBottom: spacing.xs,
  },
  /** Persistent hint below new password field (min length). */
  helperHint: {
    marginTop: spacing.none,
    marginBottom: layout.sectionSpacing,
  },
  /** Tighter gap when error message is shown below the hint. */
  helperHintAboveError: {
    marginBottom: spacing.xs,
  },
  helperError: {
    marginTop: spacing.none,
    marginBottom: layout.sectionSpacing,
  },
  /** Inline error above submit in recovery mode (visible on web). */
  recoveryError: {
    marginTop: spacing.none,
    marginBottom: layout.sectionSpacing,
  },
  button: {
    marginTop: spacing.none,
  },
});
