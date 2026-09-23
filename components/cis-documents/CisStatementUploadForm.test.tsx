// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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

// ⚠️ `vi.unstubAllGlobals()` IS NOT OPTIONAL HERE, and `restoreAllMocks` below
// does not cover it: it restores spies and mock implementations, never a
// `vi.stubGlobal`, and this repo's vitest.config.ts sets no `unstubGlobals`. The
// `doneHref` test stubs `location`, so without this the stub would survive to
// the end of the file. Matches the fuller pattern in CisSkipButton.test.tsx.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

    // ADVANCING IS THE CONFIRMATION (James, 11 Sep 2026) — success calls
    // `onDone` straight away. There is no "Statements received" screen and no
    // Continue button to press on this surface; asserting their ABSENCE is the
    // half that fails if the interstitial ever comes back.
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/cis-documents/statements");
    expect(screen.queryByText(/statements received/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /continue/i })).toBeNull();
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

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    const body = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0][1].body as FormData;
    expect(body.get("leadId")).toBe("lead-1");
    expect(body.get("sessionId")).toBe("sid-1");
  });

  /**
   * The tokenised page renders this form with NO callbacks — it is a Server
   * Component, and passing one would throw at render (see the props' own doc,
   * and test/no-function-props-from-server-components.test.ts). Since 14 Sep
   * 2026 that surface is CIS-only, and the way onward is the page's own
   * "Next: send your bank statements" control rather than a skip inside this
   * form: the acknowledgement panel is the only feedback the subbie gets, and
   * it must survive the interstitial's removal from the calculator.
   */
  describe("with no callbacks — the tokenised page's surface", () => {
    // `doneHref` is optional here so the two existing no-callback tests
    // (which want the acknowledgement panel) keep rendering with neither
    // `onDone` nor `doneHref`.
    function renderTokenForm(doneHref?: string) {
      return fileInputIn(
        render(
          <CisStatementUploadForm
            ownership={{ kind: "token", token: "tok-1" }}
            doneHref={doneHref}
          />,
        ).container,
      );
    }

    it("acknowledges receipt, because there is no next step to imply it", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 201 }),
      );
      const input = renderTokenForm();

      pick(input, [pdf("cis-april.pdf")]);
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(
        screen.getByRole("button", { name: /send my statements/i }),
      );

      await screen.findByText(/statements received/i);
    });

    it("offers no skip control, rather than an inert one", () => {
      renderTokenForm();
      expect(
        screen.queryByRole("button", { name: /i'll do this later/i }),
      ).toBeNull();
    });

    it("navigates onward instead of showing an acknowledgement when given a doneHref", async () => {
      // Same seam CisSkipButton.test.tsx uses (that file's `location` stub,
      // not a spread of `window.location`): jsdom will not let the real
      // `window.location.assign` be observed, so the suite replaces it.
      const assign = vi.fn();
      vi.stubGlobal("location", { assign } as unknown as Location);
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 201 }),
      );
      const input = renderTokenForm("/upload/tok-1/bank");

      pick(input, [pdf("cis-april.pdf")]);
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(
        screen.getByRole("button", { name: /send my statements/i }),
      );

      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith("/upload/tok-1/bank"),
      );
      expect(screen.queryByText(/statements received/i)).toBeNull();
    });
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
