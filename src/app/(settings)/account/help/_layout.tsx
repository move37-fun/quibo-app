/**
 * Help stack: index (help list) and article (single help article).
 * Having a layout here avoids Expo Router treating "account/help" as both
 * a segment and the index route, which would cause a duplicate pattern error.
 */
import { Stack } from "expo-router";

export default function AccountHelpLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen
        name="article"
        options={{ presentation: "card" }}
      />
    </Stack>
  );
}
