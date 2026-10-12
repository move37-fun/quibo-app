// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { DocumentFamilyGroup } from "./DocumentFamilyGroup";

afterEach(cleanup);

const children = <div>jan.pdf</div>;

describe("DocumentFamilyGroup", () => {
  it.each(["CIS statements", "Bank statements", "Credit card statements"])(
    "%s toggles only from its icon button, including with the keyboard",
    async (title) => {
      const user = userEvent.setup();
      render(
        <DocumentFamilyGroup title={title} count={2}>
          {children}
        </DocumentFamilyGroup>,
      );
      await user.click(screen.getByText(`${title} (2)`));
      expect(screen.queryByText("jan.pdf")).toBeNull();
      const trigger = screen.getByRole("button", { name: `Toggle ${title}` });
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      await user.click(trigger);
      expect(screen.getByText("jan.pdf")).toBeTruthy();
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      await user.keyboard("{Enter}");
      expect(screen.queryByText("jan.pdf")).toBeNull();
      await user.keyboard(" ");
      expect(screen.getByText("jan.pdf")).toBeTruthy();
    },
  );
  it("starts closed and can be expanded", async () => {
    render(
      <DocumentFamilyGroup title="Bank statements" count={6}>
        {children}
      </DocumentFamilyGroup>,
    );
    expect(screen.queryByText("jan.pdf")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: /bank statements/i }),
    );
    expect(screen.getByText("jan.pdf")).toBeTruthy();
  });

  it("shows how many files it holds, so a collapsed group still says something", () => {
    render(
      <DocumentFamilyGroup title="Bank statements" count={6}>
        {children}
      </DocumentFamilyGroup>,
    );
    expect(screen.getByText("Bank statements (6)")).toBeTruthy();
  });

  // The count must reflect the PROP, never the number of children rendered —
  // a plausible wrong implementation counts `children` instead, which this
  // single-child fixture would pass by accident.
  it("shows the count prop even when it disagrees with how many children were passed", () => {
    render(
      <DocumentFamilyGroup title="Credit card statements" count={11}>
        {children}
      </DocumentFamilyGroup>,
    );
    expect(screen.getByText("Credit card statements (11)")).toBeTruthy();
  });

  // A click can re-open a group it just closed — proves this is a real toggle,
  // not a one-way hide that happens to pass the first assertion.
  it("re-opens on a second click", async () => {
    render(
      <DocumentFamilyGroup title="Bank statements" count={2}>
        {children}
      </DocumentFamilyGroup>,
    );
    const trigger = screen.getByRole("button", { name: /bank statements/i });
    await userEvent.click(trigger);
    expect(screen.getByText("jan.pdf")).toBeTruthy();
    await userEvent.click(trigger);
    expect(screen.queryByText("jan.pdf")).toBeNull();
  });

  // FIX 4, 15 Sep 2026: omitting `count` must render no "(0)" — or any other
  // parenthesised number — rather than defaulting the prop to zero.
  it("omits the count entirely when count is undefined, rather than rendering (0)", () => {
    render(
      <DocumentFamilyGroup title="CIS statements">
        {children}
      </DocumentFamilyGroup>,
    );
    expect(screen.getByText("CIS statements")).toBeTruthy();
    expect(screen.queryByText(/CIS statements \(/)).toBeNull();
  });

  // `defaultOpen` is a real, functioning prop rather than decoration — a
  // plausible wrong implementation ignores it and always starts open, which
  // every other test here would still pass.
  it("honours an explicit defaultOpen={false}", () => {
    render(
      <DocumentFamilyGroup
        title="Credit card statements"
        count={2}
        defaultOpen={false}
      >
        {children}
      </DocumentFamilyGroup>,
    );
    expect(screen.queryByText("jan.pdf")).toBeNull();
  });
});
