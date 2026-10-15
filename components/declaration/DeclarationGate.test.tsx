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
import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_STATEMENTS,
} from "@/config/declaration";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The signed-in proof, as the dashboard mounts it. */
const SESSION: CaseOwnership = { kind: "session", leadId: "lead-1" };

const cta = () =>
  screen.getByRole("button", { name: /confirm/i }) as HTMLButtonElement;

describe("DeclarationGate", () => {
  it("shows every statement from the config, verbatim", () => {
    render(<DeclarationGate ownership={SESSION} />);
    for (const statement of DECLARATION_STATEMENTS) {
      expect(screen.getByText(statement.text)).toBeTruthy();
    }
  });

  it("keeps the CTA disabled until every statement is ticked", () => {
    render(<DeclarationGate ownership={SESSION} />);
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
    render(<DeclarationGate ownership={SESSION} />);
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

/**
 * ⛔ WHAT GOES ON THE WIRE, and why it is the security half of this component.
 *
 * `POST /api/return-declaration` used to read `leadId` straight off the body,
 * with no session and no token behind it, and then record "I confirm this return
 * is accurate and I am personally responsible" against whatever id arrived. The
 * fix is that the route resolves the case itself from the PROOF, so this
 * component must send the proof and must not send a lead id of its own —
 * a body still carrying one invites the route to start reading it again.
 */
describe("DeclarationGate — the proof it puts on the wire", () => {
  /** Tick everything and submit, returning the parsed request body. */
  async function submitWith(ownership: CaseOwnership) {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true, id: "decl_1" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );
    render(<DeclarationGate ownership={ownership} source="dashboard" />);
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    fireEvent.click(cta());

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/return-declaration");
    return JSON.parse(String(init.body)) as Record<string, unknown>;
  }

  /** Every statement confirmed — what the route requires and what the form sends. */
  const allConfirmed = Object.fromEntries(
    DECLARATION_STATEMENT_IDS.map((id) => [id, true]),
  );

  it("sends the SESSION proof and no bare lead id beside it", async () => {
    const body = await submitWith(SESSION);

    // `toEqual` on the whole body, never a field check: a stray top-level
    // `leadId` is exactly what must not be there, and a per-field assertion
    // would pass while one sat alongside.
    expect(body).toEqual({
      confirmations: allConfirmed,
      ownership: { kind: "session", leadId: "lead-1" },
      source: "dashboard",
    });
  });

  it("sends the TOKEN proof, which names no case at all", async () => {
    const body = await submitWith({ kind: "token", token: "tok_live" });

    expect(body).toEqual({
      confirmations: allConfirmed,
      ownership: { kind: "token", token: "tok_live" },
      source: "dashboard",
    });
  });
});

describe("revision declaration gate", () => {
  it("sends displayed digest and returns saved revision evidence", async () => {
    const digest = "a".repeat(64);
    const callback = vi.fn();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(
          JSON.stringify({ ok: true, id: "decl-r", figureDigest: digest }),
        ),
      );
    render(
      <DeclarationGate
        ownership={SESSION}
        revisionId="draft-a"
        expectedFigureDigest={digest}
        onConfirmed={callback}
      />,
    );
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    fireEvent.click(cta());
    await waitFor(() =>
      expect(callback).toHaveBeenCalledWith("decl-r", {
        id: "decl-r",
        figureDigest: digest,
      }),
    );
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toMatchObject({
      revisionId: "draft-a",
      expectedFigureDigest: digest,
    });
  });
  it("clears all ticks when figures change before saving consent", async () => {
    const callback = vi.fn(),
      invalidate = vi.fn();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "figure_changed" }), {
        status: 409,
      }),
    );
    render(
      <DeclarationGate
        ownership={SESSION}
        revisionId="draft-a"
        expectedFigureDigest={"a".repeat(64)}
        onConfirmed={callback}
        onInvalidated={invalidate}
      />,
    );
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    fireEvent.click(cta());
    await waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
    expect(callback).not.toHaveBeenCalled();
    expect(cta().disabled).toBe(true);
    expect(
      screen
        .getAllByRole("checkbox")
        .every((box) => box.getAttribute("aria-checked") === "false"),
    ).toBe(true);
  });
});
