/**
 * Account Edit Screen
 *
 * Screen for editing the current user's account information. Allows users to:
 * - Update first name, last name, display name, and username
 * - Change email address
 * - Update profile description/bio
 * - Upload/change profile picture
 * - Sign out
 *
 * Handles form validation and image upload to Supabase storage.
 */
import * as ImagePicker from "expo-image-picker";
import React, { useState } from "react";
import {
    Alert,
    Keyboard,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
    View,
} from "react-native";
import { Appbar, Avatar, Text, TextInput, useTheme } from "react-native-paper";
import Animated, { Easing, FadeIn } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppBar } from "../components/app_bars";
import { AvatarImage } from "../components/AvatarImage";
import { Button } from "../components/buttons";
import {
    borderRadius,
    duration,
    easing,
    iconSize,
    layout,
    spacing,
} from "../constants/design";
import { useAuth } from "../contexts/AuthContext";
import { useNavigationBarHeight } from "../hooks/useNavigationBarHeight";
import { useTranslation } from "../hooks/useTranslation";
import {
  deleteImage,
  extractUserAvatarsObjectKey,
  normalizeProfilePictureForDatabase,
  resolveProfilePictureDisplayUri,
  uploadImage,
} from "../lib/storage";
import { USERNAME_ALLOWED_REGEX } from "../lib/username-validation";
/** Debounce interval for username availability checks to reduce query load while typing. */
const USERNAME_AVAILABILITY_DEBOUNCE_MS = 400;
type UsernameAvailabilityState =
  | "idle"
  | "checking"
  | "available"
  | "taken"
  | "error";

/** Props for the account edit screen; onBack is called when leaving (with or without saving). */
interface AccountEditScreenProps {
  onBack: () => void;
}

export function AccountEditScreen({ onBack }: AccountEditScreenProps) {
  const { user, updateProfile, checkUsernameAvailability } = useAuth();
  const theme = useTheme();
  const bottomNavHeight = useNavigationBarHeight();
  const { translations } = useTranslation();
  /** Padding so the last content can scroll above the tab bar (hook already includes safe area). */
  const scrollBottomPadding = bottomNavHeight + layout.contentBottomSpacing;

  /** Form and UI state; initialized from current user profile. */
  const [firstName, setFirstName] = useState(user?.firstName || "");
  const [lastName, setLastName] = useState(user?.lastName || "");
  const [displayName, setDisplayName] = useState(user?.displayName || "");
  const [username, setUsername] = useState(user?.username || "");
  const [email, setEmail] = useState(user?.email || "");
  const [description, setDescription] = useState(user?.description || "");
  const [profilePicture, setProfilePicture] = useState(
    user?.profilePicture || "",
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isPickingImage, setIsPickingImage] = useState(false);
  const [usernameAvailability, setUsernameAvailability] =
    useState<UsernameAvailabilityState>("idle");
  const usernameAvailabilityRequestIdRef = React.useRef(0);
  const usernameAvailabilityCacheRef = React.useRef(new Map<string, boolean>());
  const trimmedUsername = username.trim();
  const normalizedUsername = trimmedUsername.toLowerCase();
  const currentNormalizedUsername = (user?.username || "").trim().toLowerCase();
  const usernameChanged = normalizedUsername !== currentNormalizedUsername;
  const usernameTooShort = trimmedUsername.length > 0 && trimmedUsername.length < 3;
  const usernameInvalidCharacters =
    trimmedUsername.length > 0 && !USERNAME_ALLOWED_REGEX.test(trimmedUsername);
  const canCheckUsernameAvailability =
    usernameChanged &&
    trimmedUsername.length >= 3 &&
    !usernameInvalidCharacters;
  const shouldDisableSaveForUsername =
    !trimmedUsername ||
    usernameTooShort ||
    usernameInvalidCharacters ||
    (usernameChanged &&
      (usernameAvailability === "checking" ||
        usernameAvailability === "taken" ||
        usernameAvailability === "error"));
  const isSaveDisabled = isLoading || shouldDisableSaveForUsername;

  /** Remote profile photos: map DB value (signed, public, or path) to a display URI; local picker URIs pass through. */
  const displayAvatarUri = React.useMemo(() => {
    if (!profilePicture) return null;
    if (/^(file|content|blob|ph):/i.test(profilePicture))
      return profilePicture;
    return resolveProfilePictureDisplayUri(profilePicture);
  }, [profilePicture]);

  React.useEffect(() => {
    // Keep availability state in sync with the current input and avoid duplicate network checks.
    if (!usernameChanged) {
      setUsernameAvailability("idle");
      return;
    }
    if (!trimmedUsername || !canCheckUsernameAvailability) {
      setUsernameAvailability("idle");
      return;
    }

    const cachedAvailability = usernameAvailabilityCacheRef.current.get(
      normalizedUsername,
    );
    if (typeof cachedAvailability === "boolean") {
      setUsernameAvailability(cachedAvailability ? "available" : "taken");
      return;
    }

    const requestId = ++usernameAvailabilityRequestIdRef.current;
    setUsernameAvailability("checking");
    const timer = setTimeout(async () => {
      const result = await checkUsernameAvailability(normalizedUsername);
      if (requestId !== usernameAvailabilityRequestIdRef.current) return;
      if (result.error) {
        setUsernameAvailability("error");
        return;
      }
      usernameAvailabilityCacheRef.current.set(normalizedUsername, result.available);
      setUsernameAvailability(result.available ? "available" : "taken");
    }, USERNAME_AVAILABILITY_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [
    usernameChanged,
    trimmedUsername,
    canCheckUsernameAvailability,
    normalizedUsername,
    checkUsernameAvailability,
  ]);

  /** Opens the image picker, requests permissions, and sets the chosen image as the profile picture. */
  const pickImage = async () => {
    try {
      setIsPickingImage(true);

      const { status } =
        await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (status !== "granted") {
        Alert.alert(
          translations.accountScreen.permissionRequired,
          translations.accountScreen.grantPhotoPermission,
        );
        setIsPickingImage(false);
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        setProfilePicture(result.assets[0].uri);
      }
    } catch (error) {
      console.error("Error picking image:", error);
      Alert.alert(
        translations.common.error,
        translations.accountScreen.failedToPickImage,
      );
    } finally {
      setIsPickingImage(false);
    }
  };

  /** Returns true if any field differs from the current user profile (used for discard confirmation). */
  const hasUnsavedChanges = (): boolean => {
    if (!user) return false;

    const firstNameChanged = firstName.trim() !== (user.firstName || "");
    const lastNameChanged = lastName.trim() !== (user.lastName || "");
    const displayNameChanged = displayName.trim() !== (user.displayName || "");
    const usernameChanged = username.trim() !== (user.username || "");
    const emailChanged = email.trim() !== (user.email || "");
    const descriptionChanged =
      (description.trim() || "") !== (user.description || "");
    /** Catches new image (local URI), cleared image, or URL change. */
    const profilePictureChanged =
      profilePicture !== (user.profilePicture || "");

    return (
      firstNameChanged ||
      lastNameChanged ||
      displayNameChanged ||
      usernameChanged ||
      emailChanged ||
      descriptionChanged ||
      profilePictureChanged
    );
  };

  /** Dismisses keyboard and navigates back; prompts to discard if there are unsaved changes. */
  const handleBackPress = () => {
    Keyboard.dismiss();

    if (hasUnsavedChanges()) {
      Alert.alert(
        translations.accountScreen.discardChanges,
        translations.accountScreen.discardChangesMessage,
        [
          { text: translations.common.cancel, style: "cancel" },
          {
            text: translations.accountScreen.discardChanges.split("?")[0],
            style: "destructive",
            onPress: onBack,
          },
        ],
      );
    } else {
      onBack();
    }
  };

  /** Validates form, calls updateProfile, then navigates back and shows success or error. If email was changed, Supabase may send a confirmation link to the new address; profile email updates only after the user confirms. */
  const handleSave = async () => {
    const localTrimmedUsername = username.trim();

    if (!firstName.trim() || !lastName.trim()) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.firstNameRequired,
      );
      return;
    }

    if (!displayName.trim()) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.displayNameRequired,
      );
      return;
    }

    if (!localTrimmedUsername) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.usernameRequired,
      );
      return;
    }

    if (localTrimmedUsername.length < 3) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.usernameMinLength,
      );
      return;
    }
    if (!USERNAME_ALLOWED_REGEX.test(localTrimmedUsername)) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.usernameInvalidCharacters,
      );
      return;
    }
    if (usernameChanged && usernameAvailability === "taken") {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.usernameTaken,
      );
      return;
    }
    if (usernameChanged && usernameAvailability === "error") {
      Alert.alert(
        translations.common.error,
        translations.auth.usernameAvailabilityCheckFailed,
      );
      return;
    }

    if (!email.trim()) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.emailRequired,
      );
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      Alert.alert(
        translations.common.error,
        translations.accountScreen.invalidEmail,
      );
      return;
    }

    setIsLoading(true);
    console.log("💾 AccountEditScreen: Saving account...", {
      firstName,
      lastName,
      displayName,
      username,
      email,
      description,
      profilePicture: profilePicture ? "has image" : "no image",
    });

    let finalProfilePicture: string | undefined = undefined;
    const trimmedPic = profilePicture.trim();
    const isHttpUrl =
      trimmedPic.startsWith("http://") || trimmedPic.startsWith("https://");
    const isUserAvatarStoragePath =
      /^[0-9a-f-]{36}\/avatar\.jpg$/i.test(trimmedPic);
    // Picked library assets use file/content/blob/ph schemes — not bare storage keys (uuid/avatar.jpg).
    const isLocalPickedFile =
      Boolean(trimmedPic) &&
      !isHttpUrl &&
      !isUserAvatarStoragePath &&
      /^(file|content|blob|ph):/i.test(trimmedPic);

    if (isLocalPickedFile && user?.id) {
      // Upload to user-avatars; DB stores stable public URL (bucket is public-read).
      const avatarPath = `${user.id}/avatar.jpg`;
      const uploadResult = await uploadImage(
        profilePicture,
        "user-avatars",
        avatarPath,
        { upsert: true },
      );
      if (!uploadResult.success || !uploadResult.publicUrl) {
        setIsLoading(false);
        Alert.alert(
          translations.common.error,
          uploadResult.error || translations.accountScreen.failedToUpdateProfile,
        );
        return;
      }
      finalProfilePicture = uploadResult.publicUrl;
    } else if (isHttpUrl || isUserAvatarStoragePath) {
      finalProfilePicture =
        normalizeProfilePictureForDatabase(trimmedPic);
    } else if (!profilePicture && user?.id) {
      const prev = user?.profilePicture?.trim();
      if (
        prev &&
        extractUserAvatarsObjectKey(prev) === `${user.id}/avatar.jpg`
      ) {
        await deleteImage("user-avatars", `${user.id}/avatar.jpg`);
      }
      // finalProfilePicture stays undefined so profile_picture is cleared
    }

    const result = await updateProfile({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      displayName: displayName.trim(),
      username: username.trim(),
      email: email.trim(),
      description: description.trim(),
      profilePicture:
        finalProfilePicture !== undefined
          ? finalProfilePicture
          : profilePicture === ""
            ? ""
            : undefined,
    });

    setIsLoading(false);

    if (result.success) {
      onBack();
      setTimeout(() => {
        Alert.alert(
          translations.common.success,
          result.emailConfirmationSent
            ? translations.accountScreen.emailChangeConfirmationSent
            : translations.accountScreen.profileUpdatedSuccess,
        );
      }, 500);
    } else {
      if (result.error === "USERNAME_TAKEN") {
        Alert.alert(
          translations.common.error,
          translations.accountScreen.usernameTaken,
        );
        return;
      }
      Alert.alert(
        translations.common.error,
        result.error || translations.accountScreen.failedToUpdateProfile,
      );
    }
  };

  // --- Layout ---

  return (
    <>
      <SafeAreaView
        edges={{
          left: "maximum",
          right: "maximum",
          bottom: "off",
          top: "off",
        }}
        style={[styles.container, { backgroundColor: theme.colors.background }]}
      >
        <AppBar>
          <Appbar.BackAction
            onPress={handleBackPress}
            color={theme.colors.onSurface}
            accessibilityLabel={translations.common.back}
          />
          <Appbar.Content title={translations.accountScreen.editProfile} />
        </AppBar>

        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.keyboardView}
        >
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={[
              styles.scrollContent,
              {
                paddingTop: layout.contentTopSpacing,
                paddingBottom: scrollBottomPadding,
                paddingLeft: layout.contentHorizontalPaddingMin,
                paddingRight: layout.contentHorizontalPaddingMin,
              },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <Animated.View
              entering={FadeIn.duration(duration.medium2).easing(
                Easing.bezier(...easing.emphasizedDecelerate),
              )}
            >
              {/* Profile Picture Section */}
              <View style={styles.profilePictureSection}>
                <View style={styles.avatarContainer}>
                  {displayAvatarUri ? (
                    <AvatarImage
                      source={{ uri: displayAvatarUri }}
                      size={iconSize.xl}
                    />
                  ) : (
                    <Avatar.Text
                      size={iconSize.xl}
                      label={`${firstName.charAt(0) || "?"}${lastName.charAt(0) || ""}`}
                    />
                  )}
                </View>
                <View style={styles.profilePictureButtons}>
                  <Button
                    onPress={pickImage}
                    disabled={isPickingImage}
                    loading={isPickingImage}
                    style={styles.uploadPhotoButton}
                  >
                    {translations.accountScreen.uploadPhoto}
                  </Button>
                  <Button
                    variant="outlined"
                    onPress={() => setProfilePicture("")}
                    disabled={!profilePicture}
                    style={[
                      styles.removePhotoButton,
                      { borderColor: theme.colors.outlineVariant },
                    ]}
                  >
                    {translations.accountScreen.removePhoto}
                  </Button>
                </View>
              </View>

              {/* Form Fields */}
              <View style={styles.form}>
                <View style={styles.field}>
                  <TextInput
                    label={translations.accountScreen.firstName}
                    value={firstName}
                    onChangeText={setFirstName}
                    autoCapitalize="words"
                    mode="outlined"
                    multiline={false}
                    dense
                    contentStyle={
                      Platform.OS === "ios"
                        ? { paddingVertical: spacing.none }
                        : undefined
                    }
                    style={styles.input}
                  />
                </View>

                <View style={styles.field}>
                  <TextInput
                    label={translations.accountScreen.lastName}
                    value={lastName}
                    onChangeText={setLastName}
                    autoCapitalize="words"
                    mode="outlined"
                    multiline={false}
                    dense
                    contentStyle={
                      Platform.OS === "ios"
                        ? { paddingVertical: spacing.none }
                        : undefined
                    }
                    style={styles.input}
                  />
                </View>

                <View style={styles.field}>
                  <TextInput
                    label={translations.accountScreen.displayName}
                    value={displayName}
                    onChangeText={setDisplayName}
                    mode="outlined"
                    multiline={false}
                    dense
                    contentStyle={
                      Platform.OS === "ios"
                        ? { paddingVertical: spacing.none }
                        : undefined
                    }
                    style={styles.input}
                  />
                </View>

                <View style={styles.field}>
                  <TextInput
                    label={translations.accountScreen.username}
                    value={username}
                    onChangeText={setUsername}
                    autoCapitalize="none"
                    autoCorrect={false}
                    mode="outlined"
                    error={
                      usernameTooShort ||
                      usernameInvalidCharacters ||
                      (usernameChanged &&
                        (usernameAvailability === "taken" ||
                          usernameAvailability === "error"))
                    }
                    multiline={false}
                    dense
                    contentStyle={
                      Platform.OS === "ios"
                        ? { paddingVertical: spacing.none }
                        : undefined
                    }
                    style={styles.input}
                  />
                  {(usernameTooShort || usernameInvalidCharacters) && (
                    <Text
                      variant="bodySmall"
                      style={[styles.helperText, { color: theme.colors.error }]}
                    >
                      {usernameTooShort
                        ? translations.accountScreen.usernameMinLength
                        : translations.accountScreen.usernameInvalidCharacters}
                    </Text>
                  )}
                  {!usernameTooShort &&
                    !usernameInvalidCharacters &&
                    usernameChanged &&
                    trimmedUsername.length > 0 && (
                      <Text
                        variant="bodySmall"
                        style={[
                          styles.helperText,
                          {
                            color:
                              usernameAvailability === "available"
                                ? theme.colors.primary
                                : usernameAvailability === "taken" ||
                                    usernameAvailability === "error"
                                  ? theme.colors.error
                                  : theme.colors.onSurfaceVariant,
                          },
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

                <View style={styles.field}>
                  <TextInput
                    label={translations.accountScreen.email}
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    textContentType="emailAddress"
                    autoComplete="email"
                    mode="outlined"
                    multiline={false}
                    dense
                    contentStyle={
                      Platform.OS === "ios"
                        ? { paddingVertical: spacing.none }
                        : undefined
                    }
                    style={styles.input}
                  />
                </View>

                <View style={styles.field}>
                  <TextInput
                    label={translations.accountScreen.description}
                    value={description}
                    onChangeText={setDescription}
                    multiline
                    numberOfLines={4}
                    mode="outlined"
                    style={styles.textArea}
                  />
                </View>

                <Button
                  onPress={handleSave}
                  disabled={isSaveDisabled}
                  loading={isLoading}
                  style={styles.saveButton}
                >
                  {translations.accountScreen.saveChanges}
                </Button>
              </View>
            </Animated.View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </>
  );
}

// --- Styles ---

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  keyboardView: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    /* paddingTop, paddingBottom, paddingHorizontal set in contentContainerStyle */
  },
  profilePictureSection: {
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: layout.sectionSpacing + spacing.lg,
    gap: spacing.lg,
  },
  avatarContainer: {},
  profilePictureButtons: {
    flex: 1,
    gap: spacing.sm,
    justifyContent: "center",
  },
  uploadPhotoButton: {},
  removePhotoButton: {},
  form: {
    gap: layout.sectionSpacing,
  },
  field: {},
  helperText: {
    marginTop: spacing.xs,
  },
  input: {
    borderRadius: borderRadius.xs,
  },
  textArea: {
    minHeight: layout.textAreaMinHeight,
    borderRadius: borderRadius.xs,
  },
  saveButton: {},
});
