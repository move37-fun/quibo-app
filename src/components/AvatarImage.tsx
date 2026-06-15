/**
 * Avatar image using expo-image for better caching. Renders a circular image;
 * use with Avatar.Text for fallback when no URI. Replaces Avatar.Image where
 * we want disk/memory caching (guide creator, profile picture).
 */
import { Image } from "expo-image";
import React from "react";
import { StyleSheet, View } from "react-native";

export interface AvatarImageProps {
  /** Image URI (e.g. profile_picture). */
  source: { uri: string };
  /** Diameter in pixels (e.g. iconSize.xl). */
  size: number;
  style?: object;
}

/**
 * Circular avatar image with expo-image for caching. Use for creator avatars and profile pictures.
 */
export function AvatarImage({ source, size, style }: AvatarImageProps) {
  return (
    <View
      style={[
        styles.wrapper,
        { width: size, height: size, borderRadius: size / 2 },
        style,
      ]}
    >
      <Image
        source={source}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        contentFit="cover"
        cachePolicy="memory-disk"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    overflow: "hidden",
  },
});
