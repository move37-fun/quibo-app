/**
 * Smoke test for HelpScreen: renders without crash and shows help content.
 */

import React from "react";
import renderer from "react-test-renderer";
import { HelpScreen } from "../../screens/help";
import { renderWithProviders } from "../utils/renderWithProviders";

const mockHelpTranslations = {
  pageTitle: "How can we help?",
  searchPlaceholder: "Search for answers",
  noResults: "No articles match your search.",
  gettingStarted: {
    title: "Getting started",
    items: [{ title: "Create an account", description: "Sign in to sync your profile.", steps: [] }],
  },
  accountAndPreferences: {
    title: "Account & preferences",
    items: [{ title: "Account", description: "Manage your account.", steps: [] }],
  },
  troubleshooting: {
    title: "Troubleshooting",
    items: [{ title: "Common issues", description: "Fix common problems.", steps: [] }],
  },
};

jest.mock("../../contexts/ThemeContext", () => ({
  useTheme: () => ({
    themeColors: { surfaceContainerLow: "#f5f5f5" },
    colorScheme: "light",
  }),
}));

jest.mock("../../hooks/useTranslation", () => ({
  useTranslation: () => ({
    translations: {
      help: mockHelpTranslations,
      common: { back: "Back" },
      settings: { helpDesk: "Help" },
    },
  }),
}));

jest.mock("../../contexts/NavigationBarVisibilityContext", () => ({
  useNavigationBarVisibility: () => ({ setHidden: jest.fn() }),
}));

// Mock List (uses SwipeableRow → gesture-handler ReanimatedSwipeable) for smoke test.
jest.mock("../../components/lists", () => {
  const React = require("react"); // eslint-disable-line @typescript-eslint/no-require-imports
  const { View } = require("react-native"); // eslint-disable-line @typescript-eslint/no-require-imports
  const Card = (props: any) => React.createElement(View, { testID: "list-card" }, props.children);
  const Group = (props: any) => React.createElement(View, { testID: "list-group" }, props.children);
  const Item = (props: any) =>
    React.createElement(
      View,
      { testID: "list-item", onPress: props.onPress },
      props.title,
      props.description,
    );
  const Icon = () => React.createElement(View, { testID: "list-icon" });
  return {
    List: {
      Card,
      Group,
      Item,
      Icon,
    },
  };
});

describe("HelpScreen", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    // Flush any remaining SearchBar useDebounce timer inside act() so it doesn't fire after test and trigger "Cannot log after tests are done".
    renderer.act(() => {
      jest.runOnlyPendingTimers();
    });
    jest.useRealTimers();
  });

  it("renders without crashing", () => {
    const onBack = jest.fn();
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(
        renderWithProviders(React.createElement(HelpScreen, { onBack })),
      );
    });
    // Flush SearchBar's useDebounce(300) so no timer fires after test and triggers "Cannot log after tests are done".
    renderer.act(() => {
      jest.advanceTimersByTime(350);
    });
    expect(instance).not.toBeNull();
  });

  it("renders help sections and app bar", () => {
    const onBack = jest.fn();
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(
        renderWithProviders(React.createElement(HelpScreen, { onBack })),
      );
    });
    // Flush SearchBar's useDebounce(300) so no timer fires after test.
    renderer.act(() => {
      jest.advanceTimersByTime(350);
    });
    const tree = instance!.toJSON();
    expect(tree).not.toBeNull();
    expect(tree).toMatchSnapshot();
  });
});
