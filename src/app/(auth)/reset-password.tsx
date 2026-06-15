/**
 * Reset Password deep-link target.
 *
 * When the user opens the reset-password link from email, the app opens with this route.
 * We set the session from the URL hash when available; on native the launch URL is often
 * delivered via the 'url' event (after a delay), so AuthContext may set the session before
 * this page gets a URL. When getCapturedInitialUrl() is null or the URL has no hash, we
 * check for an existing session and redirect to set-password if present.
 * If the link is expired or invalid (hash contains error/error_code, or setSession fails and no session),
 * we show an expired state with a CTA to go to sign-in.
 * Route: /(auth)/reset-password
 */
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "react-native-paper";
import { useTheme } from "../../contexts/ThemeContext";
import { useAuth } from "../../contexts/AuthContext";
import { getCapturedInitialUrl } from "../../lib/linkingBootstrap";
import { supabase } from "../../lib/supabase";
import { useFadeNavigation } from "../../hooks/useFadeNavigation";
import { useTranslation } from "../../hooks/useTranslation";
import { Button } from "../../components/buttons";
import { layout, spacing, typography } from "../../constants/design";

type LinkStatus = "loading" | "expired" | "ok";

/** Returns true if the URL hash indicates an error (e.g. access_denied, otp_expired). */
function hasErrorInHash(url: string): boolean {
  try {
    const parsed = new URL(url);
    const hash = parsed.hash?.substring(1);
    if (!hash) return false;
    const params = new URLSearchParams(hash);
    return !!(params.get("error") || params.get("error_code"));
  } catch {
    return false;
  }
}

export default function ResetPasswordPage() {
  const router = useFadeNavigation();
  const { themeColors } = useTheme();
  const { setSessionFromAuthUrl } = useAuth();
  const { translations } = useTranslation();
  const [linkStatus, setLinkStatus] = useState<LinkStatus>("loading");

  // Use current page URL on web (hash is still present); on native use the URL captured at app launch so auth tokens in the hash are not lost.
  useEffect(() => {
    const run = async () => {
      const url =
        Platform.OS === "web" && typeof window !== "undefined"
          ? window.location.href
          : await getCapturedInitialUrl();

      if (!url) {
        // On native the launch URL is often delivered via the 'url' event (after a delay). AuthContext
        // may have already set the session from that event; check for an existing session and redirect.
        if (Platform.OS !== "web") {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          if (session?.user) {
            setLinkStatus("ok");
            router.replace("/account/security?recovery=1");
            return;
          }
        }
        setLinkStatus("expired");
        return;
      }

      if (hasErrorInHash(url)) {
        setLinkStatus("expired");
        return;
      }

      const sessionSet = await setSessionFromAuthUrl(url);
      if (sessionSet) {
        setLinkStatus("ok");
        router.replace("/account/security?recovery=1");
      } else if (Platform.OS !== "web") {
        // URL had no hash or setSession failed; session may have been set from 'url' event in AuthContext.
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session?.user) {
          setLinkStatus("ok");
          router.replace("/account/security?recovery=1");
        } else {
          setLinkStatus("expired");
        }
      } else {
        setLinkStatus("expired");
      }
    };
    run();
  }, [router, setSessionFromAuthUrl]);

  const handleGoToSignIn = () => {
    router.replace("/(tabs)/profile");
  };

  if (linkStatus === "loading") {
    return (
      <View
        style={[styles.container, { backgroundColor: themeColors.background }]}
      >
        <ActivityIndicator size="large" color={themeColors.primary} />
      </View>
    );
  }

  if (linkStatus === "expired") {
    return (
      <View
        style={[
          styles.container,
          styles.expiredContainer,
          { backgroundColor: themeColors.background },
        ]}
      >
        <Text
          variant="bodyLarge"
          style={[
            styles.message,
            { color: themeColors.onSurface },
            typography.bodyLarge,
          ]}
        >
          {translations.auth.resetLinkExpiredMessage}
        </Text>
        <Button onPress={handleGoToSignIn} style={styles.button}>
          {translations.auth.goToSignIn}
        </Button>
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  expiredContainer: {
    paddingHorizontal: layout.contentHorizontalPaddingMin,
  },
  message: {
    textAlign: "center",
    marginBottom: spacing.lg,
  },
  button: {
    minWidth: layout.minButtonWidth,
  },
});
