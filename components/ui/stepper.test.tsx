// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperNav,
  StepperSeparator,
  StepperTitle,
} from "./stepper";

afterEach(cleanup);

function threeSteps(orientation?: "horizontal" | "vertical") {
  const states = ["done", "current", "upcoming"] as const;
  return render(
    <Stepper orientation={orientation}>
      <StepperNav>
        {states.map((state, i) => (
          <StepperItem key={state} state={state} current={state === "current"}>
            <StepperIndicator state={state}>{i + 1}</StepperIndicator>
            <StepperTitle state={state}>Step {i + 1}</StepperTitle>
            {i < 2 ? <StepperSeparator state={state} /> : null}
          </StepperItem>
        ))}
      </StepperNav>
    </Stepper>,
  );
}

describe("Stepper", () => {
  // A list of steps is an ordered list. Tabs would claim panels exist here.
  it("renders an ordered list, never a tablist", () => {
    const { container } = threeSteps();
    expect(container.querySelector("ol")).toBeTruthy();
    expect(container.querySelectorAll("li")).toHaveLength(3);
    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(container.querySelector('[role="tab"]')).toBeNull();
  });

  // Each of the three states must be separately identifiable, so a future
  // style change cannot silently collapse two of them into one appearance.
  it("stamps each state on its own indicator", () => {
    const { container } = threeSteps();
    for (const state of ["done", "current", "upcoming"]) {
      expect(
        container.querySelector(
          `[data-slot="stepper-indicator"][data-state="${state}"]`,
        ),
      ).toBeTruthy();
    }
  });

  it("marks the current step for assistive tech", () => {
    const { container } = threeSteps();
    const current = container.querySelectorAll('[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toContain("Step 2");
  });

  // The tick is what makes a completed step readable at a glance; a bare
  // number cannot distinguish done from upcoming without relying on colour.
  it("shows a tick for a done step and the number otherwise", () => {
    const { container } = threeSteps();
    const done = container.querySelector(
      '[data-slot="stepper-indicator"][data-state="done"]',
    );
    const upcoming = container.querySelector(
      '[data-slot="stepper-indicator"][data-state="upcoming"]',
    );
    expect(done?.querySelector("svg")).toBeTruthy();
    expect(upcoming?.querySelector("svg")).toBeNull();
    expect(upcoming?.textContent).toContain("3");
  });

  // Orientation is CSS only: no matchMedia, no state, no hydration guess.
  it("switches orientation by class, not by JavaScript", () => {
    const h = threeSteps("horizontal");
    expect(
      h.container.querySelector('[data-orientation="horizontal"]'),
    ).toBeTruthy();
    cleanup();
    const v = threeSteps("vertical");
    expect(
      v.container.querySelector('[data-orientation="vertical"]'),
    ).toBeTruthy();
  });
});
