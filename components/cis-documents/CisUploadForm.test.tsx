// @vitest-environment jsdom

/**
 * File SELECTION on the CIS form — not submission, and not the identity fields.
 *
 * WHY THIS FILE EXISTS. Until item 3 of the staging sign-off this form REPLACED the
 * whole selection on every pick and showed only a count ("3 files ready to send"),
 * while the bank-statement form beside it had accumulate, remove-one, remove-all and
 * re-pick. That was backwards: a subbie gets a CIS statement per month FROM EVERY
 * CONTRACTOR, so twelve to twenty-four files is the ordinary case here and twelve is
 * the ceiling there. The form that needed the behaviour most had the worse default,
 * and a second pick silently discarded the first.
 *
 * Both forms now share `useSelectedFiles` and `SelectedFiles`, so these cases mirror
 * StatementUploadForm.test.tsx deliberately: the two are the shared contract seen from
 * each side, and a change that breaks one form's cap while leaving the other's alone
 * shows up here.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { MAX_STATEMENT_FILES } from "@/config/uploads";
import {
  fileInputIn,
  listedNames,
  pdf,
  pick,
} from "../../test/stubs/file-picker";
import { CisUploadForm } from "./CisUploadForm";

afterEach(cleanup);

function renderForm() {
  const { container } = render(<CisUploadForm token="tok-1" />);
  return fileInputIn(container);
}

describe("CisUploadForm file selection", () => {
  it("uses the shared date picker for date of birth", () => {
    renderForm();
    const birth = screen.getByRole("button", { name: "Date of birth" });
    expect(birth.getAttribute("data-slot")).toBe("form-control");
    expect(document.querySelector('input[type="date"]')).toBeNull();
  });

  it("shows nothing before a file is picked", () => {
    renderForm();
    expect(screen.queryByText(/ready to send/i)).toBeNull();
  });

  it("takes statements dropped on the box, not only picked ones", () => {
    // The wiring test for the dropzone that replaced this form's stock file input.
    // The box is the label WRAPPING the input, so it is reached from the input —
    // FormControl's data-slot rides the input, not the box (see FileDropzone).
    const box = renderForm().closest("label");
    if (!box) throw new Error("no drop box rendered");

    fireEvent.drop(box, { dataTransfer: { files: [pdf("cis-april.pdf")] } });

    expect(listedNames()).toEqual(["cis-april.pdf"]);
  });

  it("lists each attached statement by name, so a wrong month is visible", () => {
    const input = renderForm();
    pick(input, [pdf("april-buildco.pdf"), pdf("may-buildco.pdf", 2048, 2)]);

    expect(listedNames()).toEqual(["april-buildco.pdf", "may-buildco.pdf"]);
  });

  it("ADDS a second pick to the first rather than replacing it", () => {
    const input = renderForm();
    pick(input, [pdf("april-buildco.pdf")]);
    pick(input, [pdf("may-buildco.pdf", 2048, 2)]);

    // The defect item 3 reported: picking a second contractor's statements used to
    // discard the first contractor's.
    expect(listedNames()).toEqual(["april-buildco.pdf", "may-buildco.pdf"]);
  });

  it("ignores a statement that is already attached", () => {
    const input = renderForm();
    pick(input, [pdf("april-buildco.pdf")]);
    pick(input, [pdf("april-buildco.pdf")]);

    expect(listedNames()).toEqual(["april-buildco.pdf"]);
  });

  it("keeps two same-named statements from different contractors", () => {
    const input = renderForm();
    // Both called statement.pdf and genuinely different documents — the normal case
    // here, since each contractor names its own monthly statement. Deduping on name
    // alone would drop the second silently.
    pick(input, [pdf("statement.pdf", 1024, 1)]);
    pick(input, [pdf("statement.pdf", 5000, 2)]);

    expect(listedNames()).toEqual(["statement.pdf", "statement.pdf"]);
  });

  it("removes a single statement", () => {
    const input = renderForm();
    pick(input, [pdf("april-buildco.pdf"), pdf("may-buildco.pdf", 2048, 2)]);

    fireEvent.click(
      screen.getByRole("button", { name: "Remove april-buildco.pdf" }),
    );

    expect(listedNames()).toEqual(["may-buildco.pdf"]);
  });

  it("clears every statement at once", () => {
    const input = renderForm();
    pick(input, [pdf("april-buildco.pdf"), pdf("may-buildco.pdf", 2048, 2)]);

    fireEvent.click(screen.getByRole("button", { name: "Remove all" }));

    expect(listedNames()).toEqual([]);
    expect(screen.queryByText(/ready to send/i)).toBeNull();
  });

  /**
   * Re-attaching a statement that was removed.
   *
   * ⚠️ WHAT THIS DOES AND DOES NOT PROVE. It proves the SELECTION carries no stale
   * dedupe entry, so a removed file is addable again. It does NOT prove the other
   * half of the fix — clearing the input's native `value` in the change handler, the
   * thing that makes the browser fire `change` at all for an unchanged selection.
   * `pick` assigns `input.files` directly and dispatches the event itself, so this
   * test would pass with that line deleted. Only a real browser exercises it.
   */
  it("lets a removed statement be attached again", () => {
    const input = renderForm();
    pick(input, [pdf("april-buildco.pdf")]);
    fireEvent.click(
      screen.getByRole("button", { name: "Remove april-buildco.pdf" }),
    );
    pick(input, [pdf("april-buildco.pdf")]);

    expect(listedNames()).toEqual(["april-buildco.pdf"]);
  });

  it(`disables the input at ${MAX_STATEMENT_FILES} statements, and re-enables it after a removal`, () => {
    const input = renderForm();
    // The CIS cap, NOT the bank one — 24 against 12. Asserted against the config
    // constant so the two forms' limits cannot silently converge.
    pick(
      input,
      Array.from({ length: MAX_STATEMENT_FILES }, (_, i) =>
        pdf(`cis-${i}.pdf`, 1024 + i, i + 1),
      ),
    );

    expect(input.disabled).toBe(true);
    expect(screen.getByText(/maximum of 24/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove cis-0.pdf" }));

    expect(input.disabled).toBe(false);
  });
});
