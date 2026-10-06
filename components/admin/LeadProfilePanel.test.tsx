// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { LeadProfilePanel } from "./LeadProfilePanel";

afterEach(cleanup);

describe("LeadProfilePanel", () => {
  it("puts useful contact and recorded progress beside the lead tabs", () => {
    render(
      <LeadProfilePanel
        name="Joan Smith"
        email="joan@example.com"
        mobile="07700 900123"
        trade="Plumbing"
        captured="02 Oct 2026"
        documentCount={2}
        declarationCount={1}
      />,
    );

    expect(screen.getByRole("heading", { name: "Joan Smith" })).toBeTruthy();
    expect(screen.getByText("Plumbing")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "joan@example.com" })
        .getAttribute("href"),
    ).toBe("mailto:joan@example.com");
    expect(
      screen.getByRole("link", { name: "07700 900123" }).getAttribute("href"),
    ).toBe("tel:07700 900123");
    expect(
      screen.getByText("Document batches").previousElementSibling?.textContent,
    ).toBe("2");
    expect(
      screen.getByRole("link", { name: "All leads" }).getAttribute("href"),
    ).toBe("/admin/leads");
  });
});
