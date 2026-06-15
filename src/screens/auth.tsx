/**
 * Auth Screen
 *
 * Single screen that handles sign-in, sign-up, reset-password, and verify-email
 * with one shared header (title + optional close). Mode switches in place (no navigation).
 * Verify-email mode shows title only (no close icon). Can be used as a full-screen route or embedded (e.g. in Settings modal).
 */
import React, { useState } from "react";
import {
    Alert,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    View,
} from "react-native";
import {
    Appbar,
    Checkbox,
    Text,
    TextInput,
    useTheme,
} from "react-native-paper";
import {
    SafeAreaView,
    useSafeAreaInsets,
} from "react-native-safe-area-context";
import { AppBar } from "../components/app_bars";
import { Button } from "../components/buttons";
import {
    borderRadius,
    elevation,
    layout,
    spacing,
    typography,
} from "../constants/design";
import { useAuth } from "../contexts/AuthContext";
import { useFadeNavigation } from "../hooks/useFadeNavigation";
import { useNavigationBarHeight } from "../hooks/useNavigationBarHeight";
import { useTranslation } from "../hooks/useTranslation";
import { USERNAME_ALLOWED_REGEX } from "../lib/username-validation";

const { Android: CheckboxAndroid } = Checkbox;

/** Minimum length for sign-up password (matches change-password / backend). */
const MIN_PASSWORD_LENGTH = 10;
/** Keep sign-up email validation in one place for button state and submit guards. */
const EMAIL_ALLOWED_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Debounce interval for username availability checks to reduce query load while typing. */
const USERNAME_AVAILABILITY_DEBOUNCE_MS = 400;
type UsernameAvailabilityState =
  | "idle"
  | "checking"
  | "available"
  | "taken"
  | "error";

/** Supported auth flows: sign-in, sign-up, password reset, or verify-email. */
export type AuthMode = "signin" | "signup" | "reset-password" | "verify-email";

export interface AuthScreenProps {
  /** Initial form to show. */
  initialMode?: AuthMode;
  /** When true, only form content is rendered (no SafeAreaView/header). */
  embedded?: boolean;
  /** Horizontal padding when embedded. */
  contentPadding?: number;
  /** Close/back handler (header button and success callbacks). */
  onClose?: () => void;
  /** Called when sign-in or sign-up succeeds. */
  onSignInSuccess?: () => void;
}

export function AuthScreen({
  initialMode = "signin",
  embedded = false,
  contentPadding,
  onClose,
  onSignInSuccess,
}: AuthScreenProps) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const bottomNavHeight = useNavigationBarHeight();
  const effectiveContentPadding =
    contentPadding ?? Math.max(insets.left, insets.right);

  const [mode, setMode] = useState<AuthMode>(initialMode);

  // --- Sign-in form state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signInPasswordVisible, setSignInPasswordVisible] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [signInLoading, setSignInLoading] = useState(false);

  // --- Sign-up form state
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [username, setUsername] = useState("");
  const [signUpEmail, setSignUpEmail] = useState("");
  const [signUpPassword, setSignUpPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [signUpPasswordVisible, setSignUpPasswordVisible] = useState(false);
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [signUpLoading, setSignUpLoading] = useState(false);
  const [usernameAvailability, setUsernameAvailability] =
    useState<UsernameAvailabilityState>("idle");
  const usernameAvailabilityRequestIdRef = React.useRef(0);
  const usernameAvailabilityCacheRef = React.useRef(new Map<string, boolean>());

  const signUpPasswordTooShort =
    signUpPassword.length > 0 && signUpPassword.length < MIN_PASSWORD_LENGTH;
  const signUpPasswordsMismatch =
    confirmPassword.length > 0 && signUpPassword !== confirmPassword;
  const trimmedFirstName = firstName.trim();
  const trimmedLastName = lastName.trim();
  const trimmedUsername = username.trim();
  const trimmedSignUpEmail = signUpEmail.toLowerCase().trim();
  const signUpUsernameTooShort =
    trimmedUsername.length > 0 && trimmedUsername.length < 3;
  const signUpUsernameInvalidCharacters =
    trimmedUsername.length > 0 && !USERNAME_ALLOWED_REGEX.test(trimmedUsername);
  const signUpEmailInvalid =
    trimmedSignUpEmail.length > 0 && !EMAIL_ALLOWED_REGEX.test(trimmedSignUpEmail);
  const canCheckUsernameAvailability =
    trimmedUsername.length >= 3 && !signUpUsernameInvalidCharacters;
  const isSignUpFormValid =
    trimmedFirstName.length > 0 &&
    trimmedLastName.length > 0 &&
    trimmedUsername.length > 0 &&
    trimmedSignUpEmail.length > 0 &&
    !signUpEmailInvalid &&
    signUpPassword.length >= MIN_PASSWORD_LENGTH &&
    signUpPassword === confirmPassword &&
    !signUpUsernameTooShort &&
    !signUpUsernameInvalidCharacters &&
    usernameAvailability === "available" &&
    acceptTerms;

  // --- Reset-password form state
  const [resetEmail, setResetEmail] = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  const [emailSent, setEmailSent] = useState(false);

  // --- Sign-up with email confirmation: show inline "check your email" instead of redirecting to verify-email screen
  const [signUpEmailSent, setSignUpEmailSent] = useState(false);

  // --- Verify-email form state (when shown as auth route)
  const [verifyEmailAddress, setVerifyEmailAddress] = useState("");
  const [verifyEmailLoading, setVerifyEmailLoading] = useState(false);

  const router = useFadeNavigation();
  const {
    signIn,
    signUp,
    signOut,
    resetPassword,
    user,
    isEmailVerified,
    resendVerificationEmail,
    checkUsernameAvailability,
  } = useAuth();
  const { translations } = useTranslation();

  // Prefill verify-email field when user is present (e.g. after guard redirect).
  React.useEffect(() => {
    if (mode === "verify-email" && user?.email) {
      setVerifyEmailAddress(user.email);
    }
  }, [mode, user?.email]);

  // When email becomes verified, leave verify-email screen (route’s onClose will sign out + replace).
  React.useEffect(() => {
    if (__DEV__ || mode !== "verify-email") return;
    if (isEmailVerified && user) {
      onClose?.();
    }
  }, [mode, isEmailVerified, user, onClose]);

  // Debounced username availability check for signup UX feedback.
  React.useEffect(() => {
    if (mode !== "signup") {
      setUsernameAvailability("idle");
      return;
    }
    if (!trimmedUsername || !canCheckUsernameAvailability) {
      setUsernameAvailability("idle");
      return;
    }

    const cachedAvailability = usernameAvailabilityCacheRef.current.get(trimmedUsername);
    if (typeof cachedAvailability === "boolean") {
      setUsernameAvailability(cachedAvailability ? "available" : "taken");
      return;
    }

    const requestId = ++usernameAvailabilityRequestIdRef.current;
    setUsernameAvailability("checking");
    const timer = setTimeout(async () => {
      const result = await checkUsernameAvailability(trimmedUsername);
      if (requestId !== usernameAvailabilityRequestIdRef.current) return;
      if (result.error) {
        setUsernameAvailability("error");
        return;
      }
      usernameAvailabilityCacheRef.current.set(trimmedUsername, result.available);
      setUsernameAvailability(result.available ? "available" : "taken");
    }, USERNAME_AVAILABILITY_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [mode, trimmedUsername, canCheckUsernameAvailability, checkUsernameAvailability]);

  // Mode switchers: swap visible form in place (no route change)
  const switchToSignIn = () => {
    setSignInError(null);
    setMode("signin");
  };
  const switchToSignUp = () => {
    setSignInError(null);
    setMode("signup");
  };
  const switchToResetPassword = () => {
    setSignInError(null);
    setMode("reset-password");
  };

  /** Sign in with email/password; on success calls onSignInSuccess and onClose. */
  const handleSignIn = async () => {
    setSignInError(null);
    if (!email || !password) {
      setSignInError(translations.auth.fillInAllFields);
      return;
    }
    setSignInLoading(true);
    const result = await signIn(email, password);
    setSignInLoading(false);
    if (!result.success) {
      if (result.emailNotConfirmed) {
        setVerifyEmailAddress(email);
        setMode("verify-email");
      } else {
        setSignInError(
          result.error || translations.auth.invalidEmailOrPassword,
        );
      }
    } else {
      onSignInSuccess?.();
      onClose?.();
    }
  };

  /** Sign up with profile + email/password; validates terms, password match, and min lengths. */
  const handleSignUp = async () => {
    if (
      !firstName ||
      !lastName ||
      !username ||
      !signUpEmail ||
      !signUpPassword
    ) {
      Alert.alert(translations.common.error, translations.auth.fillInAllFields);
      return;
    }
    if (signUpPassword !== confirmPassword) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.passwordMismatch,
      );
      return;
    }
    if (signUpPassword.length < MIN_PASSWORD_LENGTH) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.passwordTooShort,
      );
      return;
    }
    if (username.length < 3) {
      Alert.alert(
        translations.common.error,
        translations.auth.usernameMinLength,
      );
      return;
    }
    if (!USERNAME_ALLOWED_REGEX.test(username.trim())) {
      Alert.alert(
        translations.common.error,
        translations.auth.usernameInvalidCharacters,
      );
      return;
    }
    if (usernameAvailability === "taken") {
      Alert.alert(
        translations.common.error,
        translations.auth.usernameUnavailable,
      );
      return;
    }
    if (usernameAvailability === "error") {
      Alert.alert(
        translations.common.error,
        translations.auth.usernameAvailabilityCheckFailed,
      );
      return;
    }
    if (!acceptTerms) {
      Alert.alert(
        translations.common.error,
        translations.auth.acceptTermsRequired,
      );
      return;
    }
    setSignUpLoading(true);
    const result = await signUp(
      signUpEmail,
      signUpPassword,
      firstName,
      lastName,
      username,
    );
    setSignUpLoading(false);
    if (!result.success) {
      if (result.error === "USERNAME_TAKEN") {
        Alert.alert(
          translations.common.error,
          translations.auth.usernameTaken,
        );
      } else if (
        result.error?.includes("already registered") ||
        result.error?.includes("User already registered") ||
        result.error?.includes("already exists")
      ) {
        Alert.alert(
          translations.auth.accountExists,
          result.error || translations.auth.accountExistsUseDifferentEmail,
          [
            { text: translations.auth.signIn, onPress: switchToSignIn },
            { text: translations.common.cancel, style: "cancel" },
          ],
        );
      } else {
        Alert.alert(
          translations.auth.signUpFailed,
          result.error || translations.auth.failedToCreateAccount,
        );
      }
      return;
    }

    // Email confirmation required: show inline "check your email". Sign out only when we had a session (so guard doesn't redirect); when no session, skip signOut so this screen stays visible with the message.
    if (result.needsEmailConfirmation) {
      setSignUpEmailSent(true);
      if (result.hadSession) {
        await signOut();
      }
      return;
    }

    // No confirmation required: session created, show success and close
    Alert.alert(
      translations.auth.welcome,
      translations.auth.accountCreatedSuccess,
      [
        {
          text: translations.alerts.ok,
          onPress: () => {
            onSignInSuccess?.();
            onClose?.();
          },
        },
      ],
    );
  };

  /** Send password reset email; validates email format, then shows success or error. */
  const handleResetPassword = async () => {
    if (!resetEmail.trim()) {
      Alert.alert(
        translations.common.error,
        translations.auth.pleaseEnterEmailAddress,
      );
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(resetEmail.toLowerCase().trim())) {
      Alert.alert(
        translations.common.error,
        translations.auth.pleaseEnterValidEmail,
      );
      return;
    }
    setResetLoading(true);
    const result = await resetPassword(resetEmail);
    setResetLoading(false);
    if (result.success) {
      setEmailSent(true);
      Alert.alert(
        translations.auth.passwordResetEmailSent,
        translations.auth.passwordResetInstructions,
        [{ text: translations.alerts.ok, onPress: onClose }],
      );
    } else {
      Alert.alert(
        translations.common.error,
        result.error || translations.emailVerification.failedToSendVerification,
      );
    }
  };

  /** Resend verification email (verify-email mode). On success/error shows alert; sign out is via onClose. */
  const handleResendVerification = async () => {
    if (!verifyEmailAddress.trim()) {
      Alert.alert(
        translations.common.error,
        translations.emailVerification.pleaseEnterEmailAddress,
      );
      return;
    }
    setVerifyEmailLoading(true);
    const result = await resendVerificationEmail(verifyEmailAddress);
    setVerifyEmailLoading(false);
    if (result.success) {
      Alert.alert(
        translations.emailVerification.verificationEmailSent,
        translations.auth.accountCreatedVerifyEmail,
        [{ text: translations.alerts.ok }],
      );
    } else {
      Alert.alert(
        translations.common.error,
        result.error || translations.emailVerification.failedToSendVerification,
      );
    }
  };

  // Layout: when embedded use horizontal padding; both modes need bottom padding so the
  // "Already have an account? Sign in" row (and form with inline validation messages) stays visible above the tab bar.
  const scrollContentPadding = embedded
    ? {
        paddingHorizontal: effectiveContentPadding,
        paddingBottom: bottomNavHeight + layout.contentBottomSpacing,
      }
    : { paddingBottom: bottomNavHeight + layout.contentBottomSpacing };

  // Render form body based on current mode (and for reset: whether email was already sent)
  let body: React.ReactNode = null;

  if (mode === "signin") {
    body = (
      <View style={styles.formSection}>
        <Text variant="titleLarge" style={styles.cardTitle}>
          {translations.auth.signInToYourAccount}
        </Text>
        <View style={styles.form}>
          <TextInput
            label={translations.auth.email}
            value={email}
            onChangeText={(text) => {
              setEmail(text);
              setSignInError(null);
            }}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="username"
            autoComplete="email"
            disabled={signInLoading}
            mode="outlined"
            contentStyle={
              Platform.OS === "ios"
                ? { paddingVertical: spacing.none }
                : undefined
            }
            left={<TextInput.Icon icon="email-outline" />}
            style={styles.input}
          />
          <TextInput
            label={translations.auth.password}
            value={password}
            onChangeText={(text) => {
              setPassword(text);
              setSignInError(null);
            }}
            secureTextEntry={!signInPasswordVisible}
            textContentType="password"
            autoComplete="current-password"
            disabled={signInLoading}
            mode="outlined"
            contentStyle={
              Platform.OS === "ios"
                ? { paddingVertical: spacing.none }
                : undefined
            }
            left={<TextInput.Icon icon="lock-outline" />}
            right={
              password.length > 0 ? (
                <TextInput.Icon
                  icon={signInPasswordVisible ? "eye-off-outline" : "eye-outline"}
                  onPress={() => setSignInPasswordVisible((v) => !v)}
                />
              ) : undefined
            }
            error={Boolean(signInError)}
            style={styles.input}
          />
          {signInError ? (
            <Text
              variant="bodySmall"
              style={[styles.inlineError, { color: theme.colors.error }]}
            >
              {signInError}
            </Text>
          ) : null}
          <Button
            onPress={handleSignIn}
            disabled={signInLoading}
            loading={signInLoading}
            style={styles.primaryButton}
          >
            {translations.auth.signIn}
          </Button>
          <View style={styles.promptRow}>
            <Text
              variant="bodyMedium"
              style={[
                styles.promptText,
                { color: theme.colors.onSurfaceVariant },
              ]}
            >
              {translations.auth.dontHaveAccount}{" "}
              <Text
                variant="bodyMedium"
                onPress={switchToSignUp}
                style={[styles.linkText, { color: theme.colors.primary }]}
              >
                {translations.auth.signUp}
              </Text>
            </Text>
            <Pressable
              onPress={switchToResetPassword}
              disabled={signInLoading}
              style={({ pressed }) => [
                styles.forgotLink,
                { opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Text
                variant="bodyMedium"
                style={[styles.forgotLinkText, { color: theme.colors.primary }]}
              >
                {translations.auth.forgotPassword}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  } else if (mode === "signup") {
    // After sign-up when email confirmation is required: inline "check your email" + back to sign-in (same pattern as reset-password).
    if (signUpEmailSent) {
      body = (
        <View style={styles.formSection}>
          <Text variant="titleLarge" style={styles.cardTitle}>
            {translations.auth.checkYourEmail}
          </Text>
          <View style={styles.form}>
            <Text
              variant="bodyMedium"
              style={[
                styles.successMessage,
                { color: theme.colors.onSurfaceVariant },
              ]}
            >
              {translations.auth.accountCreatedVerifyEmail}
            </Text>
            <Button onPress={() => { setSignUpEmailSent(false); switchToSignIn(); }} style={styles.primaryButton}>
              {translations.auth.signIn}
            </Button>
            <View style={styles.promptRow}>
              <Text
                variant="bodyMedium"
                style={[
                  styles.promptText,
                  { color: theme.colors.onSurfaceVariant },
                ]}
              >
                {translations.auth.useDifferentEmail}{" "}
                <Text
                  variant="bodyMedium"
                  onPress={() => {
                    setSignUpEmailSent(false);
                  }}
                  style={[styles.linkText, { color: theme.colors.primary }]}
                >
                  {translations.auth.signUp}
                </Text>
              </Text>
            </View>
          </View>
        </View>
      );
    } else {
      body = (
      <View style={styles.formSection}>
        <Text variant="titleLarge" style={styles.cardTitle}>
          {translations.auth.createAccount}
        </Text>
        <View style={styles.form}>
          <View style={styles.inputRow}>
            <TextInput
              label={translations.auth.firstNameLabel}
              value={firstName}
              onChangeText={setFirstName}
              autoCapitalize="words"
              disabled={signUpLoading}
              mode="outlined"
              contentStyle={
                Platform.OS === "ios"
                  ? { paddingVertical: spacing.none }
                  : undefined
              }
              left={<TextInput.Icon icon="account-outline" />}
              style={styles.inputHalf}
            />
            <TextInput
              label={translations.auth.lastNameLabel}
              value={lastName}
              onChangeText={setLastName}
              autoCapitalize="words"
              disabled={signUpLoading}
              mode="outlined"
              contentStyle={
                Platform.OS === "ios"
                  ? { paddingVertical: spacing.none }
                  : undefined
              }
              left={<TextInput.Icon icon="account-outline" />}
              style={styles.inputHalf}
            />
          </View>
          <View>
            <TextInput
              label={translations.auth.usernameLabel}
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
              autoCorrect={false}
              disabled={signUpLoading}
              mode="outlined"
              error={signUpUsernameTooShort || signUpUsernameInvalidCharacters}
              contentStyle={
                Platform.OS === "ios"
                  ? { paddingVertical: spacing.none }
                  : undefined
              }
              left={<TextInput.Icon icon="at" />}
              style={[
                styles.input,
                (signUpUsernameTooShort ||
                  signUpUsernameInvalidCharacters ||
                  (!signUpUsernameTooShort &&
                    !signUpUsernameInvalidCharacters &&
                    trimmedUsername.length > 0)) &&
                  styles.inputWithHelperAbove,
              ]}
              outlineColor={
                signUpUsernameTooShort || signUpUsernameInvalidCharacters
                  ? theme.colors.error
                  : theme.colors.outline
              }
              activeOutlineColor={
                signUpUsernameTooShort || signUpUsernameInvalidCharacters
                  ? theme.colors.error
                  : theme.colors.primary
              }
            />
            {(signUpUsernameTooShort || signUpUsernameInvalidCharacters) && (
              <Text
                variant="bodySmall"
                style={[
                  styles.helperError,
                  { color: theme.colors.error },
                  styles.helperInFormBlock,
                ]}
              >
                {signUpUsernameTooShort
                  ? translations.auth.usernameMinLength
                  : translations.auth.usernameInvalidCharacters}
              </Text>
            )}
            {!signUpUsernameTooShort &&
              !signUpUsernameInvalidCharacters &&
              trimmedUsername.length > 0 && (
                <Text
                  variant="bodySmall"
                  style={[
                    styles.helperError,
                    {
                      color:
                        usernameAvailability === "available"
                          ? theme.colors.primary
                          : usernameAvailability === "taken" ||
                              usernameAvailability === "error"
                            ? theme.colors.error
                            : theme.colors.onSurfaceVariant,
                    },
                    styles.helperInFormBlock,
                  ]}
                >
                  {usernameAvailability === "checking"
                    ? translations.auth.usernameCheckingAvailability
                    : usernameAvailability === "taken"
                      ? translations.auth.usernameUnavailable
                      : usernameAvailability === "available"
                        ? translations.auth.usernameAvailable
                        : usernameAvailability === "error"
                          ? translations.auth.usernameAvailabilityCheckFailed
                          : ""}
                </Text>
              )}
          </View>
          <View>
            <TextInput
              label={translations.auth.email}
              value={signUpEmail}
              onChangeText={setSignUpEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="username"
              autoComplete="email"
              disabled={signUpLoading}
              mode="outlined"
              error={signUpEmailInvalid}
              contentStyle={
                Platform.OS === "ios"
                  ? { paddingVertical: spacing.none }
                  : undefined
              }
              left={<TextInput.Icon icon="email-outline" />}
              style={[
                styles.input,
                signUpEmailInvalid && styles.inputWithHelperAbove,
              ]}
              outlineColor={signUpEmailInvalid ? theme.colors.error : theme.colors.outline}
              activeOutlineColor={
                signUpEmailInvalid ? theme.colors.error : theme.colors.primary
              }
            />
            {signUpEmailInvalid && (
              <Text
                variant="bodySmall"
                style={[
                  styles.helperError,
                  { color: theme.colors.error },
                  styles.helperInFormBlock,
                ]}
              >
                {translations.auth.pleaseEnterValidEmail}
              </Text>
            )}
          </View>
          <View>
            <TextInput
              label={translations.auth.password}
              value={signUpPassword}
              onChangeText={setSignUpPassword}
              secureTextEntry={!signUpPasswordVisible}
              textContentType="newPassword"
              disabled={signUpLoading}
              mode="outlined"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              error={signUpPasswordTooShort}
              contentStyle={
                Platform.OS === "ios"
                  ? { paddingVertical: spacing.none }
                  : undefined
              }
              left={<TextInput.Icon icon="lock-outline" />}
              right={
                signUpPassword.length > 0 ? (
                  <TextInput.Icon
                    icon={
                      signUpPasswordVisible ? "eye-off-outline" : "eye-outline"
                    }
                    onPress={() => setSignUpPasswordVisible((v) => !v)}
                  />
                ) : undefined
              }
              style={[
                styles.input,
                signUpPasswordTooShort && styles.inputWithHelperAbove,
              ]}
              outlineColor={
                signUpPasswordTooShort ? theme.colors.error : theme.colors.outline
              }
              activeOutlineColor={
                signUpPasswordTooShort
                  ? theme.colors.error
                  : theme.colors.primary
              }
            />
            {/* Show min-length message only when user has typed and password is too short; hide when empty or >= 10 chars. */}
            {signUpPasswordTooShort && (
              <Text
                variant="bodySmall"
                style={[
                  styles.helperHint,
                  { color: theme.colors.error },
                  styles.helperHintAboveError,
                  styles.helperInFormBlock,
                ]}
              >
                {translations.accountScreen.newPasswordMinLengthHint}
              </Text>
            )}
          </View>
          <View>
            <TextInput
              label={translations.auth.confirmPassword}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              secureTextEntry={!confirmPasswordVisible}
              textContentType="newPassword"
              autoComplete="new-password"
              disabled={signUpLoading}
              mode="outlined"
              error={signUpPasswordsMismatch}
              contentStyle={
                Platform.OS === "ios"
                  ? { paddingVertical: spacing.none }
                  : undefined
              }
              left={<TextInput.Icon icon="lock-outline" />}
              right={
                confirmPassword.length > 0 ? (
                  <TextInput.Icon
                    icon={
                      confirmPasswordVisible ? "eye-off-outline" : "eye-outline"
                    }
                    onPress={() => setConfirmPasswordVisible((v) => !v)}
                  />
                ) : undefined
              }
              style={[
                styles.input,
                signUpPasswordsMismatch && styles.inputWithHelperAbove,
              ]}
              outlineColor={
                signUpPasswordsMismatch
                  ? theme.colors.error
                  : theme.colors.outline
              }
              activeOutlineColor={
                signUpPasswordsMismatch
                  ? theme.colors.error
                  : theme.colors.primary
              }
            />
            {signUpPasswordsMismatch && (
              <Text
                variant="bodySmall"
                style={[
                  styles.helperError,
                  { color: theme.colors.error },
                  styles.helperInFormBlock,
                ]}
              >
                {translations.accountScreen.passwordMismatch}
              </Text>
            )}
          </View>
          <View style={styles.termsRow}>
            <Pressable
              onPress={() => setAcceptTerms((prev) => !prev)}
              style={styles.rememberMeTouchable}
              disabled={signUpLoading}
            >
              <CheckboxAndroid
                status={acceptTerms ? "checked" : "unchecked"}
                onPress={() => setAcceptTerms((prev) => !prev)}
                color={theme.colors.primary}
                disabled={signUpLoading}
              />
              <Text
                variant="bodyMedium"
                style={[
                  styles.termsLabel,
                  { color: theme.colors.onSurfaceVariant },
                ]}
              >
                {translations.auth.iAcceptThe}
                <Text
                  variant="bodyMedium"
                  onPress={() => router.push("/account/terms")}
                  style={[styles.termsLink, { color: theme.colors.primary }]}
                >
                  {translations.settings.termsOfUse}
                </Text>
              </Text>
            </Pressable>
          </View>
          <Button
            onPress={handleSignUp}
            disabled={signUpLoading || !isSignUpFormValid}
            loading={signUpLoading}
            style={styles.primaryButton}
          >
            {translations.auth.createAccount}
          </Button>
          <View style={styles.promptRow}>
            <Text
              variant="bodyMedium"
              style={[
                styles.promptText,
                { color: theme.colors.onSurfaceVariant },
              ]}
            >
              {translations.auth.alreadyHaveAccount}{" "}
              <Text
                variant="bodyMedium"
                onPress={switchToSignIn}
                style={[styles.linkText, { color: theme.colors.primary }]}
              >
                {translations.auth.signIn}
              </Text>
            </Text>
          </View>
        </View>
      </View>
    );
    }
  } else if (mode === "reset-password") {
    // Forgot-password: after sending reset email, show success state with option to sign in or try another email.
    if (emailSent) {
      body = (
        <View style={styles.formSection}>
          <Text variant="titleLarge" style={styles.cardTitle}>
            {translations.auth.checkYourEmail}
          </Text>
          <View style={styles.form}>
            <Text
              variant="bodyMedium"
              style={[
                styles.successMessage,
                { color: theme.colors.onSurfaceVariant },
              ]}
            >
              {translations.auth.passwordResetInstructions}
            </Text>
            <Button onPress={switchToSignIn} style={styles.primaryButton}>
              {translations.auth.signIn}
            </Button>
            <View style={styles.promptRow}>
              <Text
                variant="bodyMedium"
                style={[
                  styles.promptText,
                  { color: theme.colors.onSurfaceVariant },
                ]}
              >
                {translations.auth.useDifferentEmail}{" "}
                <Text
                  variant="bodyMedium"
                  onPress={() => {
                    setEmailSent(false);
                    setResetEmail("");
                  }}
                  style={[styles.linkText, { color: theme.colors.primary }]}
                >
                  {translations.auth.sendAgain}
                </Text>
              </Text>
            </View>
          </View>
        </View>
      );
    } else {
      body = (
        <View style={styles.formSection}>
        <Text variant="titleLarge" style={styles.cardTitle}>
          {translations.auth.forgotPassword.replace(/\?$/, "")}
        </Text>
          <View style={styles.form}>
            <TextInput
              label={translations.auth.email}
              value={resetEmail}
              onChangeText={setResetEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="emailAddress"
              autoComplete="email"
              disabled={resetLoading}
              mode="outlined"
              contentStyle={
                Platform.OS === "ios"
                  ? { paddingVertical: spacing.none }
                  : undefined
              }
              left={<TextInput.Icon icon="email-outline" />}
              style={styles.input}
            />
            <Button
              onPress={handleResetPassword}
              disabled={resetLoading}
              loading={resetLoading}
              style={styles.primaryButton}
            >
              {translations.auth.sendResetInstructions}
            </Button>
            <View style={styles.promptRow}>
              <Text
                variant="bodyMedium"
                style={[
                  styles.promptText,
                  { color: theme.colors.onSurfaceVariant },
                ]}
              >
                {translations.auth.rememberYourPassword}{" "}
                <Text
                  variant="bodyMedium"
                  onPress={switchToSignIn}
                  style={[styles.linkText, { color: theme.colors.primary }]}
                >
                  {translations.auth.signIn}
                </Text>
              </Text>
            </View>
          </View>
        </View>
      );
    }
  } else if (mode === "verify-email") {
    body = (
      <View style={styles.formSection}>
        <Text variant="titleLarge" style={styles.cardTitle}>
          {translations.emailVerification.screenTitle}
        </Text>
        <View style={styles.form}>
          <Text
            variant="bodyMedium"
            style={[
              styles.successMessage,
              { color: theme.colors.onSurfaceVariant },
            ]}
          >
            {translations.auth.verifyEmailCheckInbox}
          </Text>
          <TextInput
            label={translations.auth.emailAddressLabel}
            value={verifyEmailAddress}
            onChangeText={setVerifyEmailAddress}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
            autoComplete="email"
            disabled={verifyEmailLoading || !!user?.email}
            mode="outlined"
            contentStyle={
              Platform.OS === "ios"
                ? { paddingVertical: spacing.none }
                : undefined
            }
            left={<TextInput.Icon icon="email-outline" />}
            style={styles.input}
          />
          <Button
            onPress={handleResendVerification}
            disabled={verifyEmailLoading}
            loading={verifyEmailLoading}
            style={styles.primaryButton}
          >
            {translations.emailVerification.resendVerificationEmail}
          </Button>
            <View style={styles.promptRow}>
              <Text
                variant="bodyMedium"
                onPress={onClose ?? (() => {})}
                style={[styles.linkText, { color: theme.colors.primary }]}
              >
                {translations.auth.goBackToSignIn}
              </Text>
            </View>
        </View>
      </View>
    );
  }

  // Scrollable form content; padding varies by embedded vs full-screen. Background matches other screens.
  const scrollContent = (
    <ScrollView
      style={[styles.scroll, { backgroundColor: theme.colors.background }]}
      contentContainerStyle={[styles.scrollContent, scrollContentPadding]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator
    >
      {body}
    </ScrollView>
  );

  // KeyboardAvoidingView so inputs stay visible on small screens.
  // Use theme background so auth matches other screens in both full-screen and embedded (e.g. profile tab) usage.
  const keyboardAwareContent = (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={[styles.keyboardView, { backgroundColor: theme.colors.background }]}
    >
      {scrollContent}
    </KeyboardAvoidingView>
  );

  // Embedded: only form + keyboard/scroll; full-screen: add SafeAreaView and Account header
  if (embedded) {
    return keyboardAwareContent;
  }

  return (
    <SafeAreaView
      edges={["left", "right", "bottom"]}
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.background,
          paddingLeft: layout.contentHorizontalPaddingMin,
          paddingRight: layout.contentHorizontalPaddingMin,
        },
      ]}
    >
      <AppBar style={styles.header}>
        <Appbar.Content
          title={
            mode === "verify-email"
              ? translations.emailVerification.screenTitle
              : translations.settings.account
          }
          titleStyle={styles.headerTitle}
          color={theme.colors.onSurface}
        />
        {mode !== "verify-email" && (
          <Appbar.Action
            icon="close"
            onPress={
              // After sign-up confirmation: close = back to sign-in (stay in auth flow), not dismiss to Settings.
              signUpEmailSent
                ? () => {
                    setSignUpEmailSent(false);
                    switchToSignIn();
                  }
                : onClose ?? (() => {})
            }
            color={theme.colors.onSurface}
          />
        )}
      </AppBar>
      {keyboardAwareContent}
    </SafeAreaView>
  );
}

// --- Layout and form styles
const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    backgroundColor: "transparent",
    ...elevation.level0,
  },
  headerTitle: {},
  keyboardView: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingVertical: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  formSection: {
    width: "100%",
  },
  cardTitle: {
    ...typography.titleLarge,
    marginBottom: layout.detailSectionTitleMarginBottom,
  },
  form: {
    gap: spacing.lg,
  },
  input: {
    marginBottom: spacing.none,
    borderRadius: borderRadius.xs,
  },
  /** Password block: space below input before hint (matches security screen). */
  passwordBlockInput: {
    marginBottom: layout.sectionSpacing,
  },
  /** Smaller gap when helper/error text sits below the input. */
  inputWithHelperAbove: {
    marginBottom: spacing.xs,
  },
  /** Persistent hint below password field (min length); same as security screen. */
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
  /** Inline error below sign-in password (replaces Alert for validation). */
  inlineError: {
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
  },
  /** Sign-up form: no extra bottom margin so form gap is the only spacing between password/confirm blocks and terms. */
  helperInFormBlock: {
    marginBottom: spacing.none,
  },
  inputRow: {
    flexDirection: "row",
    gap: spacing.md,
  },
  inputHalf: {
    flex: 1,
  },
  forgotPasswordRow: {
    marginTop: spacing.xs,
    alignItems: "center",
  },
  rememberMeTouchable: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  rememberMeLabel: {
    marginLeft: spacing.none,
  },
  forgotLink: {
    minHeight: layout.touchTargetMinSize,
    justifyContent: "center",
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  forgotLinkText: {},
  termsRow: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  termsLabel: {
    flex: 1,
    marginLeft: spacing.none,
  },
  termsLink: {},
  promptRow: {
    marginTop: spacing.sm,
    alignItems: "center",
  },
  promptText: {
    textAlign: "center",
  },
  linkText: {},
  successMessage: {
    marginBottom: spacing.none,
  },
  primaryButton: {
    marginTop: spacing.sm,
  },
});
