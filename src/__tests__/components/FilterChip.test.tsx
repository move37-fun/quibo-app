/**
 * Component tests for FilterChip (M3 selectable chip).
 */

import React from "react";
import renderer from "react-test-renderer";
import { FilterChip } from "../../components/chips/FilterChip";

jest.mock("react-native-paper", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View, Text } = require("react-native");
  const Chip = (props: {
    selected?: boolean;
    onPress?: () => void;
    children?: React.ReactNode;
    style?: unknown;
    textStyle?: unknown;
  }) =>
    React.createElement(
      View,
      { testID: "chip", accessibilityState: { selected: props.selected } },
      React.createElement(Text, null, props.children),
    );
  return {
    ...jest.requireActual("react-native-paper"),
    Chip,
    useTheme: () => ({
      colors: {
        outline: "#79747e",
        secondaryContainer: "#e8def8",
        onSecondaryContainer: "#21005d",
      },
    }),
  };
});

jest.mock("../../constants/tokens", () => ({
  getFilterChipStyles: (_theme: unknown, selected: boolean) => ({
    containerStyle: {
      borderRadius: 8,
      borderColor: "#79747e",
      borderWidth: selected ? 2 : 1,
      ...(selected && { backgroundColor: "#e8def8" }),
    },
    textStyle: selected ? { color: "#21005d" } : undefined,
    selectedColor: selected ? "#21005d" : undefined,
  }),
}));

describe("FilterChip", () => {
  it("renders unselected with label", () => {
    const onPress = jest.fn();
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(
        <FilterChip selected={false} onPress={onPress}>
          Label
        </FilterChip>,
      );
    });
    expect(instance).not.toBeNull();
    const tree = instance!.toJSON();
    expect(tree).not.toBeNull();
    expect(tree).toMatchSnapshot();
  });

  it("renders selected with label", () => {
    const onPress = jest.fn();
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(
        <FilterChip selected onPress={onPress}>
          Selected
        </FilterChip>,
      );
    });
    expect(instance).not.toBeNull();
    const tree = instance!.toJSON();
    expect(tree).not.toBeNull();
    expect(tree).toMatchSnapshot();
  });
});
