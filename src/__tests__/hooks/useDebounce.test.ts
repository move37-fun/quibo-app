/**
 * Unit tests for useDebounce hook (value updates after delay).
 * Uses react-test-renderer to avoid requiring jsdom (jest-expo runs in node).
 */

import React from "react";
import renderer from "react-test-renderer";
import { useDebounce } from "../../hooks/useDebounce";

function DebounceHarness({ value, delay }: { value: string; delay: number }) {
  const debounced = useDebounce(value, delay);
  return React.createElement("Text", null, debounced);
}

describe("useDebounce", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    // Flush pending fake timers inside act() so useDebounce callbacks run before teardown and don't trigger "Cannot log after tests are done".
    renderer.act(() => {
      jest.runOnlyPendingTimers();
    });
    jest.useRealTimers();
  });

  it("returns initial value immediately", () => {
    let tree: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      tree = renderer.create(
        React.createElement(DebounceHarness, { value: "initial", delay: 300 }),
      );
    });
    expect(tree?.root.findByType("Text").props.children).toBe("initial");
  });

  it("keeps previous value until delay has passed", () => {
    let tree: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      tree = renderer.create(
        React.createElement(DebounceHarness, { value: "first", delay: 300 }),
      );
    });
    expect(tree?.root.findByType("Text").props.children).toBe("first");

    renderer.act(() => {
      tree?.update(
        React.createElement(DebounceHarness, { value: "second", delay: 300 }),
      );
    });
    expect(tree?.root.findByType("Text").props.children).toBe("first");

    renderer.act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(tree?.root.findByType("Text").props.children).toBe("second");
  });

  it("cancels update if value changes again before delay", () => {
    let tree: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      tree = renderer.create(
        React.createElement(DebounceHarness, { value: "first", delay: 300 }),
      );
    });
    renderer.act(() => {
      tree?.update(
        React.createElement(DebounceHarness, { value: "second", delay: 300 }),
      );
    });
    renderer.act(() => {
      jest.advanceTimersByTime(100);
    });
    renderer.act(() => {
      tree?.update(
        React.createElement(DebounceHarness, { value: "third", delay: 300 }),
      );
    });
    renderer.act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(tree?.root.findByType("Text").props.children).toBe("third");
  });

  it("uses default delay of 300ms", () => {
    function WrapperDefaultDelay({ value }: { value: string }) {
      const debounced = useDebounce(value);
      return React.createElement("Text", null, debounced);
    }
    let tree: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      tree = renderer.create(
        React.createElement(WrapperDefaultDelay, { value: "a" }),
      );
    });
    renderer.act(() => {
      tree?.update(
        React.createElement(WrapperDefaultDelay, { value: "b" }),
      );
    });
    expect(tree?.root.findByType("Text").props.children).toBe("a");
    renderer.act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(tree?.root.findByType("Text").props.children).toBe("b");
  });
});
