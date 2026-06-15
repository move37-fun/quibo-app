/**
 * Text link: medium weight, underline on hover (web). Flowbite-style.
 * Primary (brand) or muted (onSurfaceVariant) variant. Internal routes use
 * expo-router; external URLs open in browser. Reusable across landing, help, etc.
 */
import { Link as ExpoRouterLink } from "expo-router";
import React, { useCallback, useState } from "react";
import {
    Linking,
    Platform,
    Pressable,
    StyleSheet,
    Text,
    View,
} from "react-native";
import { typography } from "../../constants/design";
import { useTheme } from "../../contexts/ThemeContext";

export interface LinkProps {
  /** Route path or full URL. External (http/https) opens in browser. */
  href: string;
  children: React.ReactNode;
  /** Optional extra style for the text (e.g. marginTop). */
  style?: object;
  /** Primary (brand color) or muted (onSurfaceVariant). Default primary. */
  variant?: "primary" | "muted";
}

/** True if href is an absolute URL (opens in browser / Linking). */
const isExternalHref = (href: string) =>
  href.startsWith("http://") || href.startsWith("https://");

/**
 * Link component: internal routes use expo-router; external URLs use <a> on web
 * (for SEO and native open-in-browser) and Pressable + Linking on native.
 */
export function Link({
  href,
  children,
  style,
  variant = "primary",
}: LinkProps) {
  const { themeColors } = useTheme();
  const [hovered, setHovered] = useState(false);

  const color =
    variant === "muted" ? themeColors.onSurfaceVariant : themeColors.primary;
  const linkStyle = [
    styles.text,
    { color },
    hovered && styles.textHover,
    style,
  ];

  const onMouseEnter = useCallback(() => setHovered(true), []);
  const onMouseLeave = useCallback(() => setHovered(false), []);

  if (isExternalHref(href)) {
    if (Platform.OS === "web") {
      // Use <a> on web so external links open in browser and are crawlable; RN style keys don't apply to <a>, use CSS.
      const anchorStyle: React.CSSProperties = {
        textDecoration: "none",
        cursor: "pointer",
        color,
      };
      return (
        <View
          style={styles.wrapper}
          {...({ onMouseEnter, onMouseLeave } as React.ComponentProps<typeof View>)}
        >
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            style={anchorStyle}
          >
            <Text style={linkStyle}>{children}</Text>
          </a>
        </View>
      );
    }
    return (
      <Pressable
        onPress={() => Linking.openURL(href)}
        style={styles.wrapper}
        accessibilityRole="link"
      >
        <Text style={linkStyle}>{children}</Text>
      </Pressable>
    );
  }

  return (
    <ExpoRouterLink href={href as any} asChild>
      <Pressable
        style={styles.wrapper}
        accessibilityRole="link"
        {...({ onMouseEnter, onMouseLeave } as React.ComponentProps<typeof Pressable>)}
      >
        <Text style={linkStyle}>{children}</Text>
      </Pressable>
    </ExpoRouterLink>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    alignSelf: "flex-start",
    ...(Platform.OS === "web" && { cursor: "pointer" }),
  },
  text: {
    ...typography.labelLarge,
    textDecorationLine: "none",
  },
  textHover: {
    textDecorationLine: "underline",
  },
});
