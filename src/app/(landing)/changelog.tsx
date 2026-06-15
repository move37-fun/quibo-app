/**
 * Changelog page for the marketing site (web).
 * Renders a Flowbite-style timeline of product updates.
 * Layout from (landing)/_layout provides LandingLayout on web.
 */
import { ChangelogContent } from "../../components/landing/ChangelogContent";
import { spacing } from "../../constants/design";
import React from "react";
import { StyleSheet, View } from "react-native";

export default function ChangelogPage() {
  return (
    <View style={styles.wrapper}>
      <ChangelogContent />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flex: 1,
    paddingVertical: spacing.xxl,
  },
});
