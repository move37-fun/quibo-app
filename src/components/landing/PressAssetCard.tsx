/**
 * Press kit asset card: image with caption (figure + figcaption pattern).
 * Used for logos and screenshots in the Assets section; design-token based.
 * When href is provided, the card is clickable and opens the image in a new tab.
 * Web: M3-style hover overlay (state layer) for visual feedback.
 */
import { Image } from "expo-image";
import type { ImageSource } from "expo-image";
import React, { useState } from "react";
import {
  ImageStyle,
  Linking,
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from "react-native";
import { borderRadius, spacing, typography } from "../../constants/design";
import { useTheme } from "../../contexts/ThemeContext";
import { opacity, withOpacity } from "../../constants/theme";

interface PressAssetCardProps {
  source: ImageSource | string | number;
  caption: string;
  /** Absolute URL to open when the card is pressed (opens in new tab). When omitted, card is not clickable. */
  href?: string;
  accessibilityLabel?: string;
  /** Optional style for the image (e.g. logo aspect vs screenshot aspect). */
  imageStyle?: StyleProp<ImageStyle>;
  /** Caption text color (e.g. themeColors.onSurfaceVariant). */
  captionColor?: string;
  /** Image contentFit: "contain" for logos, "cover" for screenshots. */
  contentFit?: "contain" | "cover";
  /** When set (and href is set), wraps figure in a card container so hover covers the full card (background + padding). */
  cardContainerStyle?: StyleProp<ViewStyle>;
  /** Optional wrapper style for the caption (e.g. minHeight for uniform card height when caption wraps). */
  captionContainerStyle?: StyleProp<ViewStyle>;
}

/** Web: open in new tab via window.open; native: Linking.openURL. */
function openInNewTab(href: string) {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    window.open(href, "_blank", "noopener,noreferrer");
  } else {
    Linking.openURL(href);
  }
}

export function PressAssetCard({
  source,
  caption,
  href,
  accessibilityLabel,
  imageStyle,
  captionColor,
  contentFit = "cover",
  cardContainerStyle,
  captionContainerStyle,
}: PressAssetCardProps) {
  const { themeColors } = useTheme();
  const isWeb = Platform.OS === "web";
  const [hovered, setHovered] = useState(false);

  const captionNode = captionContainerStyle ? (
    <View style={captionContainerStyle}>
      <Text style={[styles.figcaption, captionColor != null && { color: captionColor }]}>
        {caption}
      </Text>
    </View>
  ) : (
    <Text style={[styles.figcaption, captionColor != null && { color: captionColor }]}>
      {caption}
    </Text>
  );

  const figure = (
    <View style={[styles.figure, cardContainerStyle && styles.figureFillCard]}>
      <Image
        source={source}
        style={[styles.image, imageStyle]}
        contentFit={contentFit}
        accessibilityLabel={accessibilityLabel ?? caption}
      />
      {captionNode}
    </View>
  );

  if (href) {
    const cardContent = cardContainerStyle ? (
      <View style={cardContainerStyle}>{figure}</View>
    ) : (
      figure
    );
    return (
      <Pressable
        onPress={() => openInNewTab(href)}
        style={({ pressed }) => [styles.pressable, pressed && styles.pressed]}
        accessibilityRole="link"
        accessibilityLabel={accessibilityLabel ?? `${caption}. Opens image in new tab.`}
        {...(isWeb && {
          onMouseEnter: () => setHovered(true),
          onMouseLeave: () => setHovered(false),
        })}
      >
        {cardContent}
        {/* Web-only: M3 state layer overlay on whole card (covers background + content). */}
        {isWeb && hovered && (
          <View
            style={[
              styles.hoverOverlay,
              {
                backgroundColor: withOpacity(themeColors.onSurface, opacity.hover),
                pointerEvents: "none",
                borderRadius: cardContainerStyle ? borderRadius.md : borderRadius.sm,
              },
            ]}
          />
        )}
      </Pressable>
    );
  }

  return figure;
}

const styles = StyleSheet.create({
  pressable: {
    position: "relative",
  },
  figure: {
    alignItems: "center",
    maxWidth: "100%",
  },
  /** When card has fixed dimensions, figure fills the card so caption area is consistent. */
  figureFillCard: {
    flex: 1,
  },
  image: {
    width: "100%",
    borderRadius: borderRadius.sm,
  },
  /** Bottom padding is on the caption container (captionAreaFixed) so fixed-height cards reserve space; only horizontal padding here. */
  figcaption: {
    ...typography.bodyMedium,
    textAlign: "center",
    marginTop: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  pressed: {
    opacity: opacity.pressedElementStrong,
  },
  /** Web-only: full-bleed overlay for hover (M3 state layer). borderRadius set inline to match card. */
  hoverOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
});
