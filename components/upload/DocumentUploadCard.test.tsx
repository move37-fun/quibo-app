// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { pdf, pick } from "../../test/stubs/file-picker";
import { DocumentUploadCard } from "./DocumentUploadCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderCard(
  overrides: Partial<React.ComponentProps<typeof DocumentUploadCard>> = {},
) {
  return render(
    <DocumentUploadCard
      token="tok"
      reviewHref="/upload/tok/review"
      cisSkipped={false}
      cisDocumentsReceived={false}
      bankStatementsReceived={false}
      {...overrides}
    />,
  );
}

describe("DocumentUploadCard", () => {
  it("renders one card with three labelled zones and one global action", () => {
    renderCard();

    expect(screen.getByRole("group", { name: "Document upload" })).toBeTruthy();
    expect(screen.getByLabelText("Bank statements")).toBeTruthy();
    expect(screen.getByLabelText("CIS statements")).toBeTruthy();
    expect(screen.getByLabelText("Credit card statements")).toBeTruthy();
    expect(
      screen.getByText(/day-to-day costs paid from your work accounts/i),
    ).toBeTruthy();
    expect(
      screen.getByText(/what each contractor paid you and deducted/i),
    ).toBeTruthy();
    expect(screen.getByText(/credit card for work spending/i)).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "That's everything I've got" }),
    ).toHaveLength(1);
  });

  it("requires consent and a bank statement before the global action is enabled", () => {
    renderCard();
    const submit = screen.getByRole("button", {
      name: "That's everything I've got",
    }) as HTMLButtonElement;

    fireEvent.click(screen.getByRole("checkbox"));
    expect(submit.disabled).toBe(true);

    pick(screen.getByLabelText("CIS statements") as HTMLInputElement, [
      pdf("cis.pdf"),
    ]);
    pick(screen.getByLabelText("Credit card statements") as HTMLInputElement, [
      pdf("card.pdf", 2048, 2),
    ]);
    expect(submit.disabled).toBe(true);

    pick(screen.getByLabelText("Bank statements") as HTMLInputElement, [
      pdf("bank.pdf", 4096, 3),
    ]);
    expect(submit.disabled).toBe(false);
  });

  it("does not submit an invalid bank selection", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderCard();

    pick(screen.getByLabelText("Bank statements") as HTMLInputElement, [
      new File(["not a statement"], "notes.txt", { type: "text/plain" }),
    ]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "That's everything I've got" }),
    );

    expect(screen.getByRole("alert").textContent).toMatch(/PDF, JPG or PNG/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("submits the unified selection through the existing statement and CIS doors", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, id: "batch-1" }), {
          status: 201,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 201 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const assign = vi.fn();
    vi.stubGlobal("location", { assign } as unknown as Location);
    renderCard();

    pick(screen.getByLabelText("Bank statements") as HTMLInputElement, [
      pdf("bank.pdf"),
    ]);
    pick(screen.getByLabelText("CIS statements") as HTMLInputElement, [
      pdf("cis.pdf", 2048, 2),
    ]);
    pick(screen.getByLabelText("Credit card statements") as HTMLInputElement, [
      pdf("card.pdf", 4096, 3),
    ]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "That's everything I've got" }),
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/bank-statements/submit-by-token",
      "/api/cis-documents/statements-by-token",
    ]);

    const statementBody = fetchMock.mock.calls[0]?.[1]?.body as FormData;
    expect((statementBody.get("files") as File).name).toBe("bank.pdf");
    expect((statementBody.get("cardFiles") as File).name).toBe("card.pdf");
    const cisBody = fetchMock.mock.calls[1]?.[1]?.body as FormData;
    expect((cisBody.get("files") as File).name).toBe("cis.pdf");
    expect(assign).toHaveBeenCalledWith("/upload/tok/review");
  });

  it("retries only CIS after the required statement batch has succeeded", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, id: "batch-1" }), {
          status: 201,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: false, error: "CIS upload failed" }),
          {
            status: 400,
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 201 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const assign = vi.fn();
    vi.stubGlobal("location", { assign } as unknown as Location);
    renderCard();

    pick(screen.getByLabelText("Bank statements") as HTMLInputElement, [
      pdf("bank.pdf"),
    ]);
    pick(screen.getByLabelText("CIS statements") as HTMLInputElement, [
      pdf("cis.pdf", 2048, 2),
    ]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "That's everything I've got" }),
    );

    expect(await screen.findByText("CIS upload failed")).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByText("Bank statements sent")).toBeTruthy();
    expect(screen.queryByLabelText("Bank statements")).toBeNull();
    expect(screen.queryByLabelText("Credit card statements")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "That's everything I've got" }),
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/bank-statements/submit-by-token",
      "/api/cis-documents/statements-by-token",
      "/api/cis-documents/statements-by-token",
    ]);
    expect(assign).toHaveBeenCalledWith("/upload/tok/review");
  });

  it("collapses the CIS zone into a skipped acknowledgement when requested", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderCard();

    pick(screen.getByLabelText("CIS statements") as HTMLInputElement, [
      pdf("cis.pdf"),
    ]);
    fireEvent.click(
      screen.getByRole("button", { name: "I have no CIS statements" }),
    );

    expect(
      container.querySelector(
        'input[type="file"][aria-label="CIS statements"]',
      ),
    ).toBeNull();
    expect(screen.getByText("CIS statements skipped")).toBeTruthy();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/upload/cis-skip",
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });

  it("starts in the compact state when the persisted CIS skip is present", () => {
    const { container } = renderCard({ cisSkipped: true });

    expect(
      container.querySelector(
        'input[type="file"][aria-label="CIS statements"]',
      ),
    ).toBeNull();
    expect(screen.getByText("CIS statements skipped")).toBeTruthy();
  });
});
