/**
 * Renders `text` with case-insensitive occurrences of `query` highlighted (M3 primary container).
 * Nested Text nodes are valid inside Paper List.Item title/description wrappers.
 */
import React from "react";
import { Text, type StyleProp, type TextStyle } from "react-native";
import { useTheme } from "react-native-paper";
import { splitHighlightParts } from "../../lib/help-list-preview";

export interface HelpSearchHighlightTextProps {
  text: string;
  query: string;
  /** Base typography/color (e.g. List.Item titleStyle / descriptionStyle). */
  style?: StyleProp<TextStyle>;
}

export function HelpSearchHighlightText({
  text,
  query,
  style,
}: HelpSearchHighlightTextProps) {
  const theme = useTheme();
  const parts = splitHighlightParts(text, query);

  const highlightStyle: TextStyle = {
    backgroundColor: theme.colors.primaryContainer,
    color: theme.colors.onPrimaryContainer,
  };

  return (
    <Text style={style}>
      {parts.map((part, index) => (
        <Text
          key={index}
          style={part.highlight ? highlightStyle : undefined}
        >
          {part.text}
        </Text>
      ))}
    </Text>
  );
}
