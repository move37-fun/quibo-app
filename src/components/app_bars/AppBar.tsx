/**
 * App Bar
 *
 * Wrapper around React Native Paper's Appbar.Header that aligns the bar's
 * title and actions with screen content below. Uses a negative-margin wrapper
 * to cancel RNP's internal safe-area horizontal padding, so the header needs
 * no extra horizontal padding and lines up with content using
 * layout.contentHorizontalPaddingMin.
 *
 * Use this instead of <Appbar.Header> everywhere for consistent alignment.
 */
import React from "react";
import { StyleSheet, View } from "react-native";
import { Appbar } from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** Props: our custom props plus React Native Paper Appbar.Header. */
export type AppBarProps = React.ComponentProps<typeof Appbar.Header> & {
  /** When true, bar stays from safe area to safe area (no negative margins). When false, bar extends to screen edges to align with padded content. */
  respectSafeAreaEdges?: boolean;
};

/**
 * App bar that aligns with app content. By default uses a negative-margin
 * wrapper so the bar extends to screen edges; pass respectSafeAreaEdges so
 * the bar stays within the safe area (e.g. Explore search bar).
 */
export function AppBar({
  style,
  respectSafeAreaEdges = false,
  ...rest
}: AppBarProps) {
  const insets = useSafeAreaInsets();

  // Strip horizontal padding from custom style so our wrapper controls alignment;
  // RNP may add its own, and we don't want double padding.
  const flattened = StyleSheet.flatten(style ?? {});
  const {
    paddingLeft: _pl,
    paddingRight: _pr,
    paddingHorizontal: _ph,
    ...headerStyle
  } = (flattened || {}) as Record<string, unknown>;

  // When respectSafeAreaEdges: bar stays within parent (safe area). Otherwise
  // negative margins cancel safe-area padding so the bar aligns with content.
  return (
    <View
      style={{
        width: "100%",
        ...(respectSafeAreaEdges
          ? {}
          : {
              marginLeft: -insets.left,
              marginRight: -insets.right,
            }),
      }}
    >
      <Appbar.Header style={headerStyle as AppBarProps["style"]} {...rest} />
    </View>
  );
}
