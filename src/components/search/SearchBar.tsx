/**
 * Minimal search input for help and list filtering screens.
 */
import React from "react";
import { StyleProp, StyleSheet, View, ViewStyle } from "react-native";
import { Searchbar } from "react-native-paper";
import { spacing } from "../../constants/design";

export interface SearchBarProps {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  icon?: string;
  style?: StyleProp<ViewStyle>;
  clearIconVisible?: boolean;
}

/** Simple controlled search bar (M3 Searchbar). */
export function SearchBar({
  value,
  onChangeText,
  placeholder,
  icon,
  style,
  clearIconVisible,
}: SearchBarProps) {
  return (
    <View style={[styles.wrapper, style]}>
      <Searchbar
        placeholder={placeholder}
        value={value}
        onChangeText={onChangeText}
        icon={icon}
        clearIcon={clearIconVisible ? "close" : undefined}
        style={styles.searchbar}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginBottom: spacing.sm,
  },
  searchbar: {
    width: "100%",
  },
});
