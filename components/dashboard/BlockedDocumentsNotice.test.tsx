// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BlockedDocumentsNotice } from "./BlockedDocumentsNotice";

afterEach(cleanup);

describe("BlockedDocumentsNotice", () => {
  it("renders nothing when no family was blocked", () => {
    const { container } = render(
      <BlockedDocumentsNotice blockedFamilies={[]} reviewHref="/dashboard" />,
    );

    expect(container.firstChild).toBeNull();
  });

  it("names the blocked family and links back to the review step", () => {
    render(
      <BlockedDocumentsNotice
        blockedFamilies={[{ source: "credit_card", reason: "unreadable" }]}
        reviewHref="/upload/tok_secret/bank"
      />,
    );

    expect(
      screen.getByText(/some of your documents could not be used/i),
    ).toBeTruthy();
    expect(screen.getByText(/credit card statements/i)).toBeTruthy();
    const note = screen.getByRole("note");
    expect(note.querySelector("svg[aria-hidden=true]")).toBeTruthy();
    const link = screen.getByRole("link", { name: /send them to us again/i });
    expect(link.getAttribute("href")).toBe("/upload/tok_secret/bank");
  });

  it("never states or implies a figure, an amount or a shortfall", () => {
    const { container } = render(
      <BlockedDocumentsNotice
        blockedFamilies={[{ source: "bank", reason: "unreadable" }]}
        reviewHref="/dashboard"
      />,
    );

    // No currency sign, no digit run that could read as an amount — the same
    // "no money on this surface" rule lib/upload/parse-progress.ts holds.
    expect(container.textContent ?? "").not.toMatch(/£|\$|\d/);
  });

  it("says plainly that the figures shown do not include the blocked family", () => {
    render(
      <BlockedDocumentsNotice
        blockedFamilies={[{ source: "bank", reason: "unreadable" }]}
        reviewHref="/dashboard"
      />,
    );

    expect(screen.getByText(/figures below do not include them/i)).toBeTruthy();
  });

  it("uses a plain anchor, never a client-side navigation, since the href may carry a credential", () => {
    const { container } = render(
      <BlockedDocumentsNotice
        blockedFamilies={[{ source: "credit_card", reason: "unreadable" }]}
        reviewHref="/upload/tok_secret/bank"
      />,
    );

    expect(
      container.querySelector('a[href="/upload/tok_secret/bank"]'),
    ).toBeTruthy();
  });

  // FIX 3: "could not check" was only ever true for `unreadable`. `broken` and
  // `period_unreadable` mean every file in the family reconciled individually
  // and only the chain failed to join, so the copy must not claim we could not
  // read or check them for those two reasons either.
  it.each([
    ["unreadable", "bank"],
    ["broken", "bank"],
    ["period_unreadable", "credit_card"],
  ] as const)(
    "is honest for reason %s, which may mean every file reconciled fine",
    (reason, source) => {
      render(
        <BlockedDocumentsNotice
          blockedFamilies={[{ source, reason }]}
          reviewHref="/dashboard"
        />,
      );

      expect(screen.getByText(/could not use/i)).toBeTruthy();
      expect(screen.queryByText(/could not check/i)).toBeNull();
      expect(screen.queryByText(/could not read/i)).toBeNull();
    },
  );

  // ⛔ THE REMEDY IS THE POINT, NOT JUST THE DIAGNOSIS. Telling a subbie to
  // "send them again" when every file was read fine and only a month is missing
  // sends them to repeat an action that cannot work: they already hold those
  // documents. These three cases pin the action to the reason.
  it("asks for the MISSING MONTH, not a re-send, when only the chain broke", () => {
    render(
      <BlockedDocumentsNotice
        blockedFamilies={[{ source: "bank", reason: "broken" }]}
        reviewHref="/dashboard"
      />,
    );

    expect(screen.getByText(/a month is missing/i)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /month we have not seen/i }),
    ).toBeTruthy();
    expect(screen.queryByText(/send them to us again/i)).toBeNull();
  });

  it("treats a period overlap the same way, since the files are also fine there", () => {
    render(
      <BlockedDocumentsNotice
        blockedFamilies={[{ source: "bank", reason: "period_unreadable" }]}
        reviewHref="/dashboard"
      />,
    );

    expect(screen.queryByText(/send them to us again/i)).toBeNull();
  });

  it("asks for a re-send when the files themselves could not be read", () => {
    render(
      <BlockedDocumentsNotice
        blockedFamilies={[{ source: "credit_card", reason: "unreadable" }]}
        reviewHref="/dashboard"
      />,
    );

    expect(
      screen.getByRole("link", { name: /send them to us again/i }),
    ).toBeTruthy();
    expect(screen.queryByText(/a month is missing/i)).toBeNull();
  });

  it("names both actions when one family failed to read and another failed to join", () => {
    render(
      <BlockedDocumentsNotice
        blockedFamilies={[
          { source: "bank", reason: "broken" },
          { source: "credit_card", reason: "unreadable" },
        ]}
        reviewHref="/dashboard"
      />,
    );

    expect(screen.getByText(/could not be read/i)).toBeTruthy();
    expect(screen.getByText(/a month is missing/i)).toBeTruthy();
  });

  it("names both families when both are blocked", () => {
    render(
      <BlockedDocumentsNotice
        blockedFamilies={[
          { source: "bank", reason: "unreadable" },
          { source: "credit_card", reason: "broken" },
        ]}
        reviewHref="/dashboard"
      />,
    );

    expect(
      screen.getByText(/bank statements and credit card statements/i),
    ).toBeTruthy();
  });
});
