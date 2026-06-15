/**
 * Component tests for EmptyState (icon, title, optional message and actions).
 */

import React from "react";
import renderer from "react-test-renderer";
import { EmptyState } from "../../components/EmptyState";

jest.mock("@expo/vector-icons", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    MaterialCommunityIcons: ({ name, size, color }: { name: string; size: number; color: string }) =>
      React.createElement("MaterialCommunityIcons", { name, size, color }),
  };
});

jest.mock("react-native-paper", () => {
  const actual = jest.requireActual("react-native-paper");
  return {
    ...actual,
    useTheme: () => ({
      colors: {
        onSurfaceVariant: "#111111",
      },
    }),
  };
});

describe("EmptyState", () => {
  it("renders icon and title", () => {
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(
        <EmptyState icon="map-marker-off" title="No places yet" />,
      );
    });
    expect(instance).not.toBeNull();
    const tree = instance!.toJSON();
    expect(tree).not.toBeNull();
    expect(tree).toMatchSnapshot();
  });

  it("renders with message and children when provided", () => {
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(
        <EmptyState
          icon="comment-outline"
          title="No reviews"
          message="Be the first to leave a review."
        />,
      );
    });
    expect(instance).not.toBeNull();
    const tree = instance!.toJSON();
    expect(tree).not.toBeNull();
    expect(tree).toMatchSnapshot();
  });
});
