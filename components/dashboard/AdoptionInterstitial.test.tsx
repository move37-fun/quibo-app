// @vitest-environment jsdom
/**
 * `AdoptionInterstitial` is not decoration — it is the entire mitigation for
 * a disclosure risk the project owner accepted with eyes open. `leads.email`
 * is typed at capture and never verified (lib/live-questions/adopt.ts's
 * module doc), so a mistyped address can match this component's `cases` prop
 * to the WRONG person's lead. `maskName` stops that from being a silent
 * disclosure; this component's job is to turn clicking through into a
 * deliberate false claim instead — which only works if the name shown is
 * masked and both the confirm and deny paths are real, reachable links.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { AdoptableCase } from "@/lib/live-questions/adopt";
import { AdoptionInterstitial } from "./AdoptionInterstitial";

// See CaseOverview.test.tsx: this repo's vitest config does not enable
// `globals`, so testing-library's auto-cleanup never registers without this.
afterEach(cleanup);

const soleCase: AdoptableCase = {
  leadId: "lead-1",
  taxYear: "2025/26",
  taxRegion: null,
  maskedName: "J**** S*********",
  capturedAt: "2026-06-15T00:00:00.000Z",
};

const secondCase: AdoptableCase = {
  leadId: "lead-2",
  taxYear: "2024/25",
  taxRegion: null,
  maskedName: "A** B****",
  capturedAt: "2026-05-01T00:00:00.000Z",
};

describe("AdoptionInterstitial", () => {
  it("renders the masked name it was given, never a raw one", () => {
    render(<AdoptionInterstitial cases={[soleCase]} />);
    // The component received ONLY the masked string — there is no raw `name`
    // field on AdoptableCase for it to have rendered instead, so finding the
    // masked text is the strongest assertion this test can make of "never
    // unmasked": there is nothing else in the props it could show.
    expect(screen.getByText(/J\*\*\*\* S\*\*\*\*\*\*\*\*\*/)).toBeTruthy();
  });

  it("the confirm path is a real link to the selected case", () => {
    render(<AdoptionInterstitial cases={[soleCase]} />);
    // Base UI's Button sets role="button" on the underlying <a>, so the
    // accessible role here is "button", not "link" — the href is still a
    // real navigation target, just not exposed under the link role.
    const confirm = screen.getByRole("button", { name: /yes, this is me/i });
    expect(confirm.getAttribute("href")).toBe("/dashboard?case=lead-1");
  });

  it("the deny path is a real, reachable link — not inert text", () => {
    // This is the load-bearing case: turning a silent wrong-match into a
    // DELIBERATE false claim only works if declining is actually actionable.
    render(<AdoptionInterstitial cases={[soleCase]} />);
    const deny = screen.getByRole("link", { name: /get in touch/i });
    expect(deny.getAttribute("href")).toBe("mailto:hello@quibo.co.uk");
  });

  it("shows every candidate as its own selectable link when several match", () => {
    render(<AdoptionInterstitial cases={[soleCase, secondCase]} />);
    expect(screen.getByText(/Which of these is you\?/i)).toBeTruthy();

    const first = screen.getByRole("button", {
      name: /J\*\*\*\* S\*\*\*\*\*\*\*\*\*/,
    });
    expect(first.getAttribute("href")).toBe("/dashboard?case=lead-1");

    const second = screen.getByRole("button", { name: /A\*\* B\*\*\*\*/ });
    expect(second.getAttribute("href")).toBe("/dashboard?case=lead-2");

    // The deny path must survive into the multi-match picker too — a false
    // match is no less possible just because there happen to be several.
    expect(screen.getByRole("link", { name: /get in touch/i })).toBeTruthy();
  });
});
