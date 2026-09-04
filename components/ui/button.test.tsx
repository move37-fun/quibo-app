// @vitest-environment jsdom

/**
 * What a `<Button>` ANNOUNCES ITSELF AS, which is not the same question as what it looks
 * like or where it goes.
 *
 * Base UI's Button assumes a native `<button>`; when `render` makes it something else it
 * adds `role="button"` and `tabIndex={0}` so a `<div>` or `<span>` still reads as a
 * control. That is right for those, and WRONG for an `<a href>`: it is already focusable,
 * and it already has an interactive role — one that tells the user the thing NAVIGATES
 * rather than acts. Before this was fixed, 18 call sites shipped links that a screen
 * reader called buttons, and the only visible symptom was `getByRole("link")` failing in
 * a test.
 *
 * Both directions are pinned, because the fix is only safe if it does not strip the role
 * from the elements that need it.
 */

import { cleanup, render, screen } from "@testing-library/react";
import Link from "next/link";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { Button } from "@/components/ui/button";

afterEach(cleanup);

describe("Button — announced role", () => {
  it("is a native button by default", () => {
    render(<Button>Save</Button>);

    const el = screen.getByRole("button", { name: "Save" });
    expect(el.tagName).toBe("BUTTON");
    // No redundant role attribute on a real <button>.
    expect(el.getAttribute("role")).toBeNull();
  });

  it("announces as a LINK when rendered as an anchor with an href", () => {
    render(
      <Button render={<a href="/upload/tok-1" />}>Send statements</Button>,
    );

    const el = screen.getByRole("link", { name: "Send statements" });
    expect(el.getAttribute("href")).toBe("/upload/tok-1");
  });

  it("announces as a LINK when rendered as a next/link", () => {
    // The commonest form of this in the app: DoneStep, Navbar, CaseOverview and the
    // admin shell all reach for `render={<Link/>}`.
    render(<Button render={<Link href="/signup" />}>Create an account</Button>);

    const el = screen.getByRole("link", { name: "Create an account" });
    expect(el.getAttribute("href")).toBe("/signup");
  });

  it("still announces as a BUTTON when rendered as a non-interactive element", () => {
    // THE REGRESSION GUARD. A <span> has no role of its own, so stripping Base UI's
    // role="button" here would turn a control into unlabelled text for a screen reader
    // — a worse defect than the one being fixed.
    render(<Button render={<span />}>Act</Button>);

    const el = screen.getByRole("button", { name: "Act" });
    expect(el.tagName).toBe("SPAN");
  });

  it("lets an explicit role from the caller win", () => {
    render(
      <Button render={<a href="/x" />} role="menuitem">
        Pick
      </Button>,
    );

    expect(screen.getByRole("menuitem", { name: "Pick" })).toBeTruthy();
  });
});
