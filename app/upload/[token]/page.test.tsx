// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  status: "valid" as "valid" | "expired" | "used" | "not_found",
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
  }),
}));

// The page's chrome is irrelevant here and drags in fonts/links; stub it out so the
// test speaks only to which upload surfaces are offered.
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/cis-documents/CisUploadForm", () => ({
  CisUploadForm: () => <div data-testid="cis-form" />,
}));
vi.mock("@/components/bank-statements/StatementUploadForm", () => ({
  StatementUploadForm: ({ ownership }: { ownership: { kind: string } }) => (
    <div data-testid="bank-form" data-kind={ownership.kind} />
  ),
}));

import UploadPage from "./page";

async function renderPage() {
  const ui = await UploadPage({ params: Promise.resolve({ token: "tok-1" }) });
  render(ui);
}

beforeEach(() => {
  state.status = "valid";
  notFound.mockClear();
});

// Each case renders the page fresh; without this the previous render's DOM is still
// mounted and a `queryBy…` assertion for an ABSENT form would find the last one.
afterEach(cleanup);

describe("/upload/[token] — both halves of one link", () => {
  it("offers CIS documents and bank statements on a valid token", async () => {
    await renderPage();
    expect(screen.getByTestId("cis-form")).toBeTruthy();
    expect(screen.getByTestId("bank-form")).toBeTruthy();
  });

  it("passes the TOKEN ownership proof, never a session one", async () => {
    await renderPage();
    // A lead id must never reach this client component — the token resolves
    // server-side, so the page has no lead id to leak in the first place.
    expect(screen.getByTestId("bank-form").getAttribute("data-kind")).toBe(
      "token",
    );
  });

  it("STILL offers bank statements once the CIS half has been used", async () => {
    // The behaviour the whole change turns on: single-use belongs to the CIS
    // submission, not the link. A subbie who sent their CIS documents last week must
    // still be able to send statements through the link they already have.
    state.status = "used";
    await renderPage();
    expect(screen.queryByTestId("cis-form")).toBeNull();
    expect(screen.getByTestId("bank-form")).toBeTruthy();
    expect(screen.getByText(/already got your documents/i)).toBeTruthy();
  });

  it("offers NEITHER once the link has expired", async () => {
    // Expiry is what bounds the repeatable half, so it must close both.
    state.status = "expired";
    await renderPage();
    expect(screen.queryByTestId("cis-form")).toBeNull();
    expect(screen.queryByTestId("bank-form")).toBeNull();
    expect(screen.getByText(/has expired/i)).toBeTruthy();
  });

  it("404s an unknown token rather than revealing anything", async () => {
    state.status = "not_found";
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });
});
