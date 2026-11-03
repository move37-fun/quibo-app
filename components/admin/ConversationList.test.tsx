// @vitest-environment jsdom

/**
 * Covers the three pieces of user-facing logic this component grew that nothing
 * exercised: the search filter matching a lead's name (not just the number/preview),
 * the duplicate-number suppression on the secondary line, and the reply queue label.
 * The label/initials helpers themselves are unit-tested in lib/whatsapp/labels.test.ts —
 * this file is about the branching ConversationList does with them, not the helpers.
 *
 * Renders next/link directly (no router mock needed — see ChatThread.test.tsx, which does
 * the same for its lead-name link) and never calls scrollIntoView, so no test/dom-stubs.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  ConversationList,
  type ConversationListItem,
} from "@/components/admin/ConversationList";

function item(over: Partial<ConversationListItem>): ConversationListItem {
  return {
    contact: "+447911123456",
    leadName: null,
    lastBody: "Hello there",
    lastAt: "2026-07-28T10:00:00.000Z",
    count: 1,
    windowOpen: true,
    leadId: null,
    awaitingReply: false,
    ...over,
  };
}

afterEach(cleanup);

it("highlights the selected chat without elevation", () => {
  render(
    <ConversationList
      conversations={[item({ leadName: "Sample customer" })]}
      selected="+447911123456"
    />,
  );
  const selected = screen.getByRole("link", { name: /Sample customer/ });
  expect(selected.className).toContain("bg-muted");
  expect(selected.className).toContain("ring-1");
  expect(selected.className).not.toMatch(/shadow-/);
});

describe("search filter", () => {
  it("matches a lead's name, not just its number or preview", () => {
    const named = item({
      contact: "+447911123456",
      leadName: "Andrew Blake",
      lastBody: "Can you check my refund?",
    });
    const unmatched = item({
      contact: "+447900000000",
      leadName: null,
      lastBody: "Different conversation entirely",
    });
    render(
      <ConversationList conversations={[named, unmatched]} selected={null} />,
    );

    // Both rows visible before any search.
    expect(screen.getByText("Andrew Blake")).toBeTruthy();
    expect(screen.getByText("+447900000000")).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText("Search conversations…"), {
      target: { value: "andrew" },
    });

    // The name match survives; the row with no matching name/number/preview is gone.
    expect(screen.getByText("Andrew Blake")).toBeTruthy();
    expect(screen.queryByText("+447900000000")).toBeNull();
  });
});

describe("duplicate-number suppression", () => {
  it("shows the number as a secondary line when a lead name is the primary label", () => {
    const named = item({
      contact: "+447911123456",
      leadName: "Andrew Blake",
    });
    render(<ConversationList conversations={[named]} selected={null} />);

    // Name is the primary label, and the number still shows — it identifies the thread
    // and is what the ?c= link is keyed on, so it must not disappear just because a
    // name is also known.
    expect(screen.getByText("Andrew Blake")).toBeTruthy();
    expect(screen.getByText("+447911123456")).toBeTruthy();
  });

  it("does not repeat the number when it IS the label (no lead matched)", () => {
    const unmatched = item({ contact: "+447911123456", leadName: null });
    render(<ConversationList conversations={[unmatched]} selected={null} />);

    // The number is already the primary label here, so the secondary line — which
    // would print the identical string again — must be suppressed.
    expect(screen.getAllByText("+447911123456")).toHaveLength(1);
  });
});

describe("reply queue label", () => {
  it("labels only the conversation where the customer spoke last", () => {
    const waiting = item({
      contact: "+447911123456",
      leadName: "Andrew Blake",
      awaitingReply: true,
    });
    const answered = item({
      contact: "+447900000000",
      leadName: "Ben Carter",
      awaitingReply: false,
    });
    render(
      <ConversationList conversations={[waiting, answered]} selected={null} />,
    );

    expect(screen.getByText("1 need reply")).toBeTruthy();
    expect(screen.getAllByText("Needs reply")).toHaveLength(1);
  });

  it("shows an empty reply queue when nothing is awaiting a reply", () => {
    const answered = item({ awaitingReply: false });
    render(<ConversationList conversations={[answered]} selected={null} />);

    expect(screen.getByText("0 need reply")).toBeTruthy();
    expect(screen.queryByText("Needs reply")).toBeNull();
  });
});
