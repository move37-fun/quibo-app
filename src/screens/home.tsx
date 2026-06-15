import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { Button } from "../components/buttons";
import { EmptyState } from "../components/EmptyState";
import { spacing } from "../constants/design";
import { useAuth } from "../contexts/AuthContext";
import { useTranslation } from "../hooks/useTranslation";

/** Home tab screen for the app starter template (Phase 2). */
export function HomeScreen() {
  const router = useRouter();
  const { user, isLoading } = useAuth();
  const { translations } = useTranslation();
  const t = translations.home;

  if (isLoading) {
    return null;
  }

  const isSignedIn = user != null;

  return (
    <View style={styles.container}>
      <EmptyState
        icon={isSignedIn ? "account-check-outline" : "account-outline"}
        title={isSignedIn ? t.signedInTitle : t.signedOutTitle}
        message={
          isSignedIn
            ? t.signedInMessage.replace("{email}", user.email ?? "")
            : t.signedOutMessage
        }
      >
        {isSignedIn ? (
          <Button
            variant="outlined"
            onPress={() => router.push("/profile")}
            accessibilityLabel={t.goToAccount}
          >
            {t.goToAccount}
          </Button>
        ) : (
          <Button
            onPress={() => router.push("/(auth)/sign-in")}
            accessibilityLabel={t.signIn}
          >
            {t.signIn}
          </Button>
        )}
      </EmptyState>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
});
