// @vitest-environment jsdom
// NB: this repo has no `@testing-library/jest-dom`, so assertions use plain
// `toBeTruthy()` rather than `toBeInTheDocument()` (see DocumentFamilyGroup.test.tsx
// and ReturnReady.test.tsx for the same convention).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CollapsibleSection } from "./collapsible-section";

// Without this, jsdom keeps every test's markup mounted, so the second test's
// `getByRole` can match a leftover node from the first (same pattern as
// DocumentFamilyGroup.test.tsx).
afterEach(cleanup);

describe("CollapsibleSection", () => {
  it("rotates its chevron off the trigger's own open state", () => {
    render(
      <CollapsibleSection title="Bank statements" count={3}>
        <p>rows</p>
      </CollapsibleSection>,
    );

    const trigger = screen.getByRole("button", { name: /Bank statements/ });
    // The chevron is a sibling INSIDE the trigger, so it can only react to the
    // trigger's own data attribute through a `group-` variant. Asserting the
    // pair together is what stops the two halves drifting apart again: a
    // `group-data-` class with no `group` ancestor is silently inert, which is
    // exactly the defect this component was extracted to fix.
    expect(trigger.className).toContain("group");
    const chevron = trigger.querySelector("svg");
    expect(chevron?.getAttribute("class")).toContain(
      "group-data-[panel-open]:rotate-180",
    );
  });

  it("shows the count in the trigger, and omits it entirely when undefined", () => {
    const { rerender } = render(
      <CollapsibleSection title="Bank statements" count={3}>
        <p>rows</p>
      </CollapsibleSection>,
    );
    expect(
      screen.getByRole("button", { name: "Bank statements (3)" }),
    ).toBeTruthy();

    rerender(
      <CollapsibleSection title="CIS statements">
        <p>rows</p>
      </CollapsibleSection>,
    );
    expect(screen.getByRole("button", { name: "CIS statements" })).toBeTruthy();
  });

  it("renders a trailing slot under the content", () => {
    render(
      <CollapsibleSection
        title="Bank statements"
        trailing={<button type="button">Add more</button>}
      >
        <p>rows</p>
      </CollapsibleSection>,
    );
    expect(screen.getByRole("button", { name: "Add more" })).toBeTruthy();
  });
});
