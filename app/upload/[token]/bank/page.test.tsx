// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  status: "valid" as "valid" | "expired" | "used" | "not_found",
  leadId: "lead-1" as string | null,
  artefacts: {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    parsedStatementCount: 0,
    answerCount: 0,
    declarationCount: 0,
  } as {
    cisDocumentsReceived: boolean;
    statementBatchCount: number;
    parsedStatementCount: number;
    answerCount: number;
    declarationCount: number;
  } | null,
}));

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);

vi.mock("next/navigation", () => ({ notFound }));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    resolveToken: async () => ({ status: state.status }),
    findLeadForUnexpiredToken: async () => state.leadId,
  }),
}));

vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: async () => state.artefacts,
}));

vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/bank-statements/StatementUploadForm", () => ({
  StatementUploadForm: ({ ownership }: { ownership: { kind: string } }) => (
    <div data-testid="bank-form" data-kind={ownership.kind} />
  ),
}));
vi.mock("@/components/cis-documents/CisStatementUploadForm", () => ({
  CisStatementUploadForm: () => <div data-testid="cis-form" />,
}));

import BankUploadPage from "./page";

async function renderPage() {
  const ui = await BankUploadPage({
    params: Promise.resolve({ token: "tok-1" }),
  });
  return render(ui);
}

beforeEach(() => {
  state.leadId = "lead-1";
  state.artefacts = {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    parsedStatementCount: 0,
    answerCount: 0,
    declarationCount: 0,
  };
  state.status = "valid";
  notFound.mockClear();
});

afterEach(cleanup);

describe("/upload/[token]/bank", () => {
  it("offers the bank statement form on a valid token", async () => {
    await renderPage();
    expect(screen.getByTestId("bank-form")).toBeTruthy();
    expect(screen.getByTestId("bank-form").getAttribute("data-kind")).toBe(
      "token",
    );
  });

  // The station split is the whole point: this page is the bank stop, and the
  // CIS form belongs to the one before it.
  it("offers no CIS form", async () => {
    await renderPage();
    expect(screen.queryByTestId("cis-form")).toBeNull();
  });

  // ⚠️ THE ONE THAT MATTERS MOST. Single use belongs to the CIS submission, not
  // the link. Most people reaching this page have already spent the CIS half,
  // and gating on `valid` would shut the door on exactly them.
  it("still offers the form once the CIS half has been used", async () => {
    state.status = "used";
    await renderPage();
    expect(screen.getByTestId("bank-form")).toBeTruthy();
  });

  it("offers nothing once the link has expired", async () => {
    state.status = "expired";
    const { container } = await renderPage();
    expect(screen.queryByTestId("bank-form")).toBeNull();
    expect(screen.getByText(/has expired/i)).toBeTruthy();
    expect(container.querySelector('[data-slot="journey-rail"]')).toBeNull();
  });

  it("404s an unknown token rather than revealing anything", async () => {
    state.status = "not_found";
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("shows the rail, and marks this page's own station current", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail).toBeTruthy();
    expect(rail?.querySelector('[aria-current="step"]')?.textContent).toContain(
      "Bank documents",
    );
  });

  // The station for the page you are on is not a link; the one before it is.
  it("links back to the CIS station and not to itself", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.querySelector('a[href="/upload/tok-1"]')).toBeTruthy();
    expect(rail?.querySelector('a[href="/upload/tok-1/bank"]')).toBeNull();
  });

  it("renders NO rail when the counts cannot be read", async () => {
    state.artefacts = null;
    const { container } = await renderPage();
    expect(container.querySelector('[data-slot="journey-rail"]')).toBeNull();
  });

  // No account behind this surface, so no figure and no promised turnaround.
  it("states no figure and no turnaround", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.textContent).not.toContain("£");
    expect(rail?.textContent).not.toMatch(/\b\d+\s*(working )?days?\b/i);
  });
});
