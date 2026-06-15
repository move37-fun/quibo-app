/**
 * Bottom navigation bar — Home and Profile tabs for the app starter template.
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter, useSegments } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import {
  BottomNavigation as PaperBottomNavigation,
  Text,
} from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { elevation, iconSize, spacing } from "../../constants/design";
import { getMdTokens, md } from "../../constants/tokens";
import { useTheme as useAppTheme } from "../../contexts/ThemeContext";
import { selectionAsync } from "../../lib/haptics";
import { useTranslation } from "../../hooks/useTranslation";

const NAV_BAR_CONTENT_HEIGHT = md.comp.navigationBar.container.height;
const NAV_BAR_SAFE_AREA_REDUCTION = 6;
const NAV_BAR_ANDROID_EXTRA_BOTTOM = spacing.sm;

function getBottomInsetForBar(insets: { bottom?: number }): number {
  const bottom = insets.bottom ?? 0;
  if (Platform.OS === "android") return bottom + NAV_BAR_ANDROID_EXTRA_BOTTOM;
  return Math.max(bottom - NAV_BAR_SAFE_AREA_REDUCTION, 0);
}

const ROUTES = [
  {
    key: "home",
    route: "/(tabs)/",
    focusedIcon: "home",
    unfocusedIcon: "home-outline",
  },
  {
    key: "profile",
    route: "/(tabs)/profile",
    focusedIcon: "account-circle",
    unfocusedIcon: "account-circle-outline",
  },
] as const;

function indexFromSegments(segments: string[]): number {
  const first = segments[0];
  if (first === "account" || first === "(settings)") return 1;
  if (first !== "(tabs)") return 0;
  return segments[1] === "profile" ? 1 : 0;
}

export function NavigationBar() {
  const router = useRouter();
  const segments = useSegments() as string[];
  const { colorScheme, themeColors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const compTokens = getMdTokens(colorScheme).comp;
  const { translations } = useTranslation();

  const indexFromRoute = useMemo(() => indexFromSegments(segments), [segments]);
  const [index, setIndex] = useState(indexFromRoute);

  useEffect(() => {
    const isTabRoute = segments.length > 1 && segments[0] === "(tabs)";
    if (isTabRoute) setIndex(indexFromRoute);
  }, [indexFromRoute, segments]);

  const routes = useMemo(
    () =>
      ROUTES.map((r) => ({
        key: r.key,
        title:
          r.key === "home"
            ? translations.navigation.home
            : translations.navigation.profile,
        focusedIcon: r.focusedIcon,
        unfocusedIcon: r.unfocusedIcon,
      })),
    [translations],
  );

  const navigationState = useMemo(() => ({ index, routes }), [index, routes]);

  const onTabPress = ({
    route,
    preventDefault,
  }: {
    route: { key: string };
    preventDefault: () => void;
  }) => {
    const i = routes.findIndex((r) => r.key === route.key);
    if (i < 0) return;
    preventDefault();
    selectionAsync();
    setIndex(i);
    if (i === indexFromRoute) return;
    router.push(ROUTES[i].route as any);
  };

  const renderIcon = ({
    route,
    focused,
    color,
  }: {
    route: { key: string; focusedIcon?: string; unfocusedIcon?: string };
    focused: boolean;
    color: string;
  }) => {
    const iconName =
      (focused ? route.focusedIcon : route.unfocusedIcon) ?? "circle";
    return (
      <MaterialCommunityIcons
        name={iconName as keyof typeof MaterialCommunityIcons.glyphMap}
        size={iconSize.md}
        color={color}
      />
    );
  };

  const getLabelText = ({ route }: { route: { key: string } }) => {
    const r = routes.find((x) => x.key === route.key);
    return r?.title ?? "";
  };

  const renderLabel = ({
    route,
    focused,
    color,
  }: {
    route: { key: string };
    focused: boolean;
    color: string;
  }) => (
    <Text
      variant="labelMedium"
      style={[
        styles.navBarLabel,
        {
          color: focused
            ? compTokens.navigationBar.activeLabelTextColor
            : color,
        },
      ]}
    >
      {getLabelText({ route })}
    </Text>
  );

  const barHeight = getNavigationBarHeight(insets);

  return (
    <View style={styles.container}>
      <PaperBottomNavigation.Bar
        navigationState={navigationState}
        onTabPress={onTabPress}
        renderIcon={renderIcon}
        renderLabel={renderLabel}
        getLabelText={getLabelText}
        activeColor={themeColors.onSecondaryContainer}
        inactiveColor={themeColors.onSurface}
        labeled
        shifting
        safeAreaInsets={{ bottom: getBottomInsetForBar(insets) }}
        activeIndicatorStyle={{
          backgroundColor: compTokens.navigationBar.activeIndicator.color,
        }}
        style={[
          styles.bar,
          {
            backgroundColor: themeColors.surfaceContainer,
            height: barHeight,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 9999,
    elevation: 9999,
  },
  bar: {
    ...elevation.level0,
    borderTopWidth: 0,
    paddingHorizontal: spacing.sm,
  },
  navBarLabel: {
    width: "100%",
    textAlign: "center",
  },
});

export function getNavigationBarHeight(insets: { bottom?: number }): number {
  return NAV_BAR_CONTENT_HEIGHT + getBottomInsetForBar(insets);
}
