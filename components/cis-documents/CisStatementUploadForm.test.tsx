// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fileInputIn,
  listedNames,
  pdf,
  pick,
} from "../../test/stubs/file-picker";
import { CisStatementUploadForm } from "./CisStatementUploadForm";

const onDone = vi.fn();
const onSkip = vi.fn();

afterEach(cleanup);

/** The rendered container, for the tests that need the drop box as well as the input. */
function renderIn() {
  return render(
    <CisStatementUploadForm
      ownership={{ kind: "session", leadId: "lead-1", sessionId: "sid-1" }}
      onDone={onDone}
      onSkip={onSkip}
    />,
  ).container;
}

/** Render and return the one file input, as both upload-form tests do. */
function renderForm() {
  return fileInputIn(renderIn());
}

beforeEach(() => {
  onDone.mockReset();
  onSkip.mockReset();
  vi.restoreAllMocks();
});

describe("CisStatementUploadForm", () => {
  it("names the tax year Rich specified", () => {
    renderForm();
    expect(screen.getByText(/6 April 2025/)).toBeTruthy();
    expect(screen.getByText(/5 April 2026/)).toBeTruthy();
  });

  it("explains what a CIS statement is", () => {
    // A subbie who has never filed does not recognise the term.
    renderForm();
    expect(screen.getByText(/deduction/i)).toBeTruthy();
  });

  it("takes statements dropped on the box, not only picked ones", () => {
    // The wiring test for the dropzone that replaced the stock file input: a drop
    // has to reach the same `useSelectedFiles` instance the picker does, or it
    // would look accepted and send nothing.
    // The box is the label WRAPPING the input, so it is reached from the input —
    // FormControl's data-slot rides the input, not the box (see FileDropzone).
    const box = fileInputIn(renderIn()).closest("label");
    if (!box) throw new Error("no drop box rendered");

    fireEvent.drop(box, { dataTransfer: { files: [pdf("cis-april.pdf")] } });

    expect(listedNames()).toEqual(["cis-april.pdf"]);
  });

  it("offers a way to skip", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: /later/i }));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("asks for NO identity field — no UTR, NI, date of birth or address", () => {
    // Asserted as an absence: re-adding these would look like a correctness win and
    // would silently move return-quality PII collection before the refund figure.
    renderForm();
    expect(screen.queryByLabelText(/utr/i)).toBe(null);
    expect(screen.queryByLabelText(/national insurance/i)).toBe(null);
    expect(screen.queryByLabelText(/date of birth/i)).toBe(null);
    expect(screen.queryByLabelText(/address/i)).toBe(null);
    expect(screen.queryByLabelText(/postcode/i)).toBe(null);
  });

  it("shows no declaration statements — the gate belongs to the return", () => {
    renderForm();
    expect(screen.queryByText(/to the best of my knowledge/i)).toBe(null);
  });

  it("posts to the files-only endpoint and continues on success", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 201 }),
      );
    const input = renderForm();

    pick(input, [pdf("cis-april.pdf")]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: /send my statements/i }),
    );

    await screen.findByText(/statements received/i);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/cis-documents/statements");
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("sends the lead and session as the ownership proof", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 201 }),
    );
    const input = renderForm();

    pick(input, [pdf("cis-april.pdf")]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: /send my statements/i }),
    );

    await screen.findByText(/statements received/i);
    const body = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0][1].body as FormData;
    expect(body.get("leadId")).toBe("lead-1");
    expect(body.get("sessionId")).toBe("sid-1");
  });

  it("surfaces the server's refusal and does not continue", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: "Files too big." }), {
        status: 400,
      }),
    );
    const input = renderForm();

    pick(input, [pdf("cis-april.pdf")]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: /send my statements/i }),
    );

    await screen.findByText(/files too big/i);
    expect(onDone).not.toHaveBeenCalled();
  });
});
