// @vitest-environment jsdom

/**
 * Both pickers used to print the RAW option value on their closed trigger: Base UI
 * resolves `<Select.Value>` against `Select.Root`'s `items` prop and falls back to the
 * value when it is absent. Status read "docs_requested" where its own option said
 * "Docs requested", and the owner picker showed the profile's UUID instead of the
 * person's name — on the one card a staff member uses to see who owns a lead.
 *
 * Asserted through seeded props rather than by opening the popups: a closed trigger
 * already renders the selected label, and Base UI's popup positions itself through
 * Floating UI, which needs layout measurements jsdom does not provide.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { LeadWorkflowCard } from "@/components/admin/LeadWorkflowCard";
import { statusStyle } from "@/lib/admin/status";

// The card calls router.refresh() after a successful save; nothing here saves, but the
// hook still has to resolve outside a Next router context.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

const OWNER_ID = "3f0c9b52-1d84-4a1f-9c2e-7c1b0a5d6e11";

function renderCard() {
  return render(
    <LeadWorkflowCard
      leadId="lead-1"
      status="docs_requested"
      assignedTo={OWNER_ID}
      owners={[{ id: OWNER_ID, name: "Aaron Fletcher" }]}
      notes={[]}
      noteMaxLength={2000}
    />,
  );
}

afterEach(cleanup);

describe("LeadWorkflowCard", () => {
  it("shows the status label, not the raw pipeline key", () => {
    renderCard();
    const trigger = screen.getByLabelText("Status");
    // Read the wording from statusStyle rather than restating it, so the badge copy
    // stays free to change — the point is that it is the label and not the key.
    expect(trigger.textContent).toContain(statusStyle("docs_requested").label);
    expect(trigger.textContent).not.toContain("docs_requested");
  });

  it("shows the owner's name, not their profile UUID", () => {
    renderCard();
    const trigger = screen.getByLabelText("Owner");
    expect(trigger.textContent).toContain("Aaron Fletcher");
    expect(trigger.textContent).not.toContain(OWNER_ID);
  });
});
