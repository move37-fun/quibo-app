/**
 * Tab navigation layout — Home and Profile tabs with bottom NavigationBar.
 */
import { Tabs } from "expo-router";
import React from "react";
import { EmailVerificationGuard } from "../../components/EmailVerificationGuard";
import { NavigationBar } from "../../components/navigation";
import { FadeNavigationProvider } from "../../contexts/FadeNavigationContext";
import { useTranslation } from "../../hooks/useTranslation";
import {
  NavigationBarVisibilityProvider,
  useNavigationBarVisibility,
} from "../../contexts/NavigationBarVisibilityContext";

function TabsWithNavigationBar() {
  const { isHidden } = useNavigationBarVisibility();
  const { translations } = useTranslation();
  const showNavigationBar = !isHidden;

  return (
    <FadeNavigationProvider>
      <EmailVerificationGuard>
        <Tabs
          screenOptions={{
            headerShown: false,
            tabBarStyle: { display: "none" },
            animation: "none",
          }}
        >
          <Tabs.Screen
            name="index"
            options={{ title: translations.navigation.home }}
          />
          <Tabs.Screen
            name="profile"
            options={{ title: translations.navigation.profile }}
          />
        </Tabs>
        {showNavigationBar ? <NavigationBar /> : null}
      </EmailVerificationGuard>
    </FadeNavigationProvider>
  );
}

export default function TabLayout() {
  return (
    <NavigationBarVisibilityProvider>
      <TabsWithNavigationBar />
    </NavigationBarVisibilityProvider>
  );
}
