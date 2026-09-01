// @vitest-environment jsdom

/**
 * File SELECTION behaviour, which is all this file covers — not submission.
 *
 * Before this, the form replaced the whole selection on every pick and showed only
 * a count ("3 files ready to send"). A full tax year is twelve statements, and a
 * file picker is a poor way to choose twelve things at once, so people pick a few
 * and then a few more — and the second pick silently discarded the first. A subbie
 * who attached the wrong month, or the same month twice, had no way to see it
 * before submitting and no way to fix it short of reloading.
 *
 * Every case below is a way that goes wrong, so they are worth the jsdom cost.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { MAX_BANK_STATEMENT_FILES } from "@/config/uploads";
import { StatementUploadForm } from "./StatementUploadForm";

afterEach(cleanup);

const pdf = (name: string, size = 1024, lastModified = 1): File => {
  const file = new File(["x"], name, { type: "application/pdf" });
  // jsdom computes size from the blob parts, and `lastModified` defaults to now();
  // both are part of the dedupe key, so they have to be controllable.
  Object.defineProperty(file, "size", { value: size });
  Object.defineProperty(file, "lastModified", { value: lastModified });
  return file;
};

/**
 * Drive the file input. `input.files` is read-only in jsdom, and fireEvent's
 * `target` assignment cannot set it, so it is defined directly.
 */
function pick(input: HTMLInputElement, files: File[]) {
  Object.defineProperty(input, "files", {
    value: files,
    writable: true,
    configurable: true,
  });
  fireEvent.change(input);
}

function renderForm() {
  const { container } = render(
    <StatementUploadForm ownership={{ kind: "case", leadId: "lead-1" }} />,
  );
  // Queried by type rather than by label: "Statements" also matches the submit
  // button and the new hint copy, so getByLabelText finds several nodes.
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("no file input rendered");
  return input as HTMLInputElement;
}

/**
 * The rows inside the "Ready to send" list, by their remove buttons.
 *
 * Filtered on the aria-label ATTRIBUTE, not the accessible name: "Remove all"
 * has no aria-label and would otherwise come through as an empty entry.
 */
const listedNames = () =>
  screen
    .queryAllByRole("button")
    .map((b) => b.getAttribute("aria-label") ?? "")
    .filter((label) => label.startsWith("Remove "))
    .map((label) => label.replace(/^Remove /, ""));

describe("StatementUploadForm file selection", () => {
  it("shows nothing before a file is picked", () => {
    renderForm();
    expect(screen.queryByText(/ready to send/i)).toBeNull();
  });

  it("lists each attached file by name, so a wrong month is visible", () => {
    const input = renderForm();
    pick(input, [pdf("april.pdf"), pdf("may.pdf", 2048, 2)]);

    expect(listedNames()).toEqual(["april.pdf", "may.pdf"]);
  });

  it("ADDS a second pick to the first rather than replacing it", () => {
    const input = renderForm();
    pick(input, [pdf("april.pdf")]);
    pick(input, [pdf("may.pdf", 2048, 2)]);

    // The whole reason for accumulating: twelve statements are picked in batches.
    expect(listedNames()).toEqual(["april.pdf", "may.pdf"]);
  });

  it("ignores a file that is already attached", () => {
    const input = renderForm();
    pick(input, [pdf("april.pdf")]);
    pick(input, [pdf("april.pdf")]);

    expect(listedNames()).toEqual(["april.pdf"]);
  });

  it("keeps two same-named files from different accounts", () => {
    const input = renderForm();
    // Both called statement.pdf, but genuinely different documents. Deduping on
    // name alone would drop the second one silently.
    pick(input, [pdf("statement.pdf", 1024, 1)]);
    pick(input, [pdf("statement.pdf", 5000, 2)]);

    expect(listedNames()).toEqual(["statement.pdf", "statement.pdf"]);
  });

  it("removes a single file", () => {
    const input = renderForm();
    pick(input, [pdf("april.pdf"), pdf("may.pdf", 2048, 2)]);

    fireEvent.click(screen.getByRole("button", { name: "Remove april.pdf" }));

    expect(listedNames()).toEqual(["may.pdf"]);
  });

  it("clears every file at once", () => {
    const input = renderForm();
    pick(input, [pdf("april.pdf"), pdf("may.pdf", 2048, 2)]);

    fireEvent.click(screen.getByRole("button", { name: /remove all/i }));

    expect(listedNames()).toEqual([]);
    expect(screen.queryByText(/ready to send/i)).toBeNull();
  });

  it(`disables the input at ${MAX_BANK_STATEMENT_FILES} files, and re-enables it after a removal`, () => {
    const input = renderForm();
    pick(
      input,
      Array.from({ length: MAX_BANK_STATEMENT_FILES }, (_, i) =>
        pdf(`m${i}.pdf`, 1024, i),
      ),
    );

    expect(input.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Remove m0.pdf" }));

    // The re-enable is the half that is easy to miss: without it, removing a file
    // leaves the subbie unable to attach its replacement.
    expect(input.disabled).toBe(false);
    expect(listedNames()).toHaveLength(MAX_BANK_STATEMENT_FILES - 1);
  });

  it("explains how to cover a full year, and which dates to use", () => {
    renderForm();
    const hint = screen.getByText(/send all/i);

    expect(hint.textContent).toContain(String(MAX_BANK_STATEMENT_FILES));
    // The two date rules, which are the part people get wrong.
    expect(within(hint).getByText("first")).toBeTruthy();
    expect(within(hint).getByText("last")).toBeTruthy();
  });
});
