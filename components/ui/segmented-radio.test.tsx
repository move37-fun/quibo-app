// @vitest-environment jsdom

/**
 * A segmented control with radio semantics. The assertions that matter are about the
 * ABSENCE of a selection: this control answers mandatory tax questions where a
 * pre-selected option is a statement the customer never made, and a wrong default
 * renders perfectly.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import {
  SegmentedRadio,
  SegmentedRadioItem,
} from "@/components/ui/segmented-radio";

function renderControl(
  value: string | null,
  onValueChange: (value: string) => void = () => {},
) {
  return render(
    <SegmentedRadio
      aria-label="Did this business start after 5 April 2025?"
      value={value}
      onValueChange={onValueChange}
    >
      <SegmentedRadioItem value="no">No</SegmentedRadioItem>
      <SegmentedRadioItem value="yes">Yes</SegmentedRadioItem>
    </SegmentedRadio>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SegmentedRadio", () => {
  it("is a radiogroup, not a button group", () => {
    renderControl(null);
    expect(
      screen.getByRole("radiogroup", {
        name: /did this business start after 5 april 2025/i,
      }),
    ).toBeTruthy();
  });

  it("offers both options as radios", () => {
    renderControl(null);
    expect(screen.getByRole("radio", { name: "No" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Yes" })).toBeTruthy();
  });

  it("selects NOTHING when the value is null", () => {
    renderControl(null);
    const checked = screen
      .getAllByRole("radio")
      .filter((r) => r.getAttribute("aria-checked") === "true");
    expect(checked).toEqual([]);
  });

  it("marks only the matching option when a value is set", () => {
    renderControl("yes");
    expect(
      screen.getByRole("radio", { name: "Yes" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen.getByRole("radio", { name: "No" }).getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("reports the chosen value", () => {
    const onValueChange = vi.fn();
    renderControl(null, onValueChange);
    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange.mock.calls[0][0]).toBe("yes");
  });
});
