/**
 * Preferences stack: index, language, and appearance sub-screens.
 */
import { Stack } from "expo-router";

export default function PreferencesLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="language" options={{ presentation: "card" }} />
      <Stack.Screen name="appearance" options={{ presentation: "card" }} />
    </Stack>
  );
}
