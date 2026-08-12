// @vitest-environment jsdom

/**
 * The region gate screen.
 *
 * Its sibling VatGateStep offers a human ("get in touch and we'll work it out with you
 * properly"), which is right there and WRONG here: Aaron declined to confirm the
 * Scottish bands because he does not know Scottish rules, so there is nobody behind a
 * contact link who can price this subbie's refund. The test that matters most in this
 * file is therefore the one asserting the screen offers no such route — that is the
 * property most likely to be "improved" away by someone matching the two gates up.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../test/dom-stubs";
import { RegionGateStep } from "@/components/calculator/steps/RegionGateStep";

afterEach(cleanup);

describe("RegionGateStep", () => {
  it("says we cannot do Scotland yet, and names what we do cover", () => {
    render(<RegionGateStep onEdit={() => {}} />);
    expect(screen.getByText(/We can.t do Scotland yet/)).toBeTruthy();
    // Naming England, Wales and NI is what makes the refusal actionable: a subbie who
    // mis-clicked can see they qualify without guessing.
    expect(
      screen.getByText(/England, Wales and Northern Ireland/),
    ).toBeTruthy();
  });

  it("explains WHY, so the refusal doesn't read as a broken calculator", () => {
    render(<RegionGateStep onEdit={() => {}} />);
    expect(screen.getByText(/sets its own income tax bands/)).toBeTruthy();
  });

  it("offers no route to a human", () => {
    // THE load-bearing assertion. A "get in touch" link here would convert an honest
    // refusal into a lead nobody can serve — see the file header.
    render(<RegionGateStep onEdit={() => {}} />);
    expect(screen.queryByText(/get in touch/i)).toBe(null);
    expect(screen.queryByText(/contact/i)).toBe(null);
    expect(screen.queryByText(/needs a human/i)).toBe(null);
    // No link at all: the only control is the edit button asserted below.
    expect(document.querySelectorAll("a")).toHaveLength(0);
  });

  it("shows no refund figure", () => {
    // The whole point is that no estimate was computed. A £ anywhere here would mean
    // the engine ran for a region we refuse to price.
    render(<RegionGateStep onEdit={() => {}} />);
    expect(document.body.textContent).not.toMatch(/£/);
  });

  it("routes back to the form", () => {
    const onEdit = vi.fn();
    render(<RegionGateStep onEdit={onEdit} />);
    fireEvent.click(screen.getByText("Edit my numbers"));
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it("keeps the standing gov.uk disclosure", () => {
    // Present on every terminal screen in the flow; a gate is no reason to drop it.
    render(<RegionGateStep onEdit={() => {}} />);
    expect(screen.getByText(/claim free at gov.uk/)).toBeTruthy();
  });
});
