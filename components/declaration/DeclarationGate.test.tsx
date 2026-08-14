// @vitest-environment jsdom

/**
 * First tests for the pre-submit declaration gate. The invariant worth pinning is the
 * flat all-or-nothing rule Aaron required: the CTA stays disabled until every statement
 * is ticked, with no partial confirmation and no risk-based branching. The statements
 * themselves are asserted against config/declaration.ts rather than retyped, so
 * changing the wording without bumping DECLARATION_VERSION is a visible diff here.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { DeclarationGate } from "@/components/declaration/DeclarationGate";
import { DECLARATION_STATEMENTS } from "@/config/declaration";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const cta = () =>
  screen.getByRole("button", { name: /confirm/i }) as HTMLButtonElement;

describe("DeclarationGate", () => {
  it("shows every statement from the config, verbatim", () => {
    render(<DeclarationGate />);
    for (const statement of DECLARATION_STATEMENTS) {
      expect(screen.getByText(statement.text)).toBeTruthy();
    }
  });

  it("keeps the CTA disabled until every statement is ticked", () => {
    render(<DeclarationGate />);
    const boxes = screen.getAllByRole("checkbox");
    // Anchor the count first: zero checkboxes would also satisfy "all ticked".
    expect(boxes.length).toBe(DECLARATION_STATEMENTS.length);
    expect(cta().disabled).toBe(true);

    for (const box of boxes.slice(0, -1)) {
      fireEvent.click(box);
    }
    expect(cta().disabled).toBe(true);

    fireEvent.click(boxes[boxes.length - 1]);
    expect(cta().disabled).toBe(false);
  });

  it("surfaces a server refusal as an alert", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ ok: false, error: "Declaration refused." }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      ),
    );
    render(<DeclarationGate />);
    for (const box of screen.getAllByRole("checkbox")) {
      fireEvent.click(box);
    }
    fireEvent.click(cta());

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Declaration refused.",
      );
    });
  });
});
