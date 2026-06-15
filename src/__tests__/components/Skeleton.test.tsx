/**
 * Component tests for SkeletonLine and SkeletonCircle.
 */

import React from "react";
import renderer from "react-test-renderer";
import { SkeletonLine, SkeletonCircle } from "../../components/Skeleton";

jest.mock("react-native-paper", () => {
  const actual = jest.requireActual("react-native-paper");
  return {
    ...actual,
    useTheme: () => ({
      colors: {
        surface: "#fafafa",
        surfaceVariant: "#e0e0e0",
      },
    }),
  };
});

describe("SkeletonLine", () => {
  it("renders with default props", () => {
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(<SkeletonLine />);
    });
    expect(instance).not.toBeNull();
    const tree = instance!.toJSON();
    expect(tree).not.toBeNull();
  });

  it("renders with custom width and height", () => {
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(
        <SkeletonLine width={200} height={12} />,
      );
    });
    expect(instance).not.toBeNull();
    const tree = instance!.toJSON();
    expect(tree).not.toBeNull();
  });
});

describe("SkeletonCircle", () => {
  it("renders with default size", () => {
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(<SkeletonCircle />);
    });
    expect(instance).not.toBeNull();
    const tree = instance!.toJSON();
    expect(tree).not.toBeNull();
  });

  it("renders with custom size", () => {
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(<SkeletonCircle size={48} />);
    });
    expect(instance).not.toBeNull();
    const tree = instance!.toJSON();
    expect(tree).not.toBeNull();
  });
});
