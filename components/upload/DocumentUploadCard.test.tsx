// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render as renderComponent,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { pdf, pick } from "../../test/stubs/file-picker";
import { DocumentUploadCard } from "./DocumentUploadCard";

/** Upload-detail fixtures explicitly open each family; default disclosure tests live in CollapsedFlow. */
function render(...args: Parameters<typeof renderComponent>) {
  const result = renderComponent(...args);
  for (const trigger of screen.queryAllByRole("button", {
    name: /^Toggle (Bank statements|CIS statements|Credit card statements)$/,
  }))
    fireEvent.click(trigger);
  return result;
}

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
      bankStatementsReceived={false}
      {...overrides}
    />,
  );
}

describe("DocumentUploadCard", () => {
  it("allows a further bank batch when CIS statements are already stored", () => {
    renderCard({ cisStatementsReceived: true });
    fireEvent.click(screen.getByRole("checkbox"));
    pick(screen.getByLabelText("Bank statements") as HTMLInputElement, [
      pdf("bank.pdf"),
    ]);
    expect(
      (
        screen.getByRole("button", {
          name: "That's everything I've got",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });
  it("uses signed-in upload doors for all three document families", async () => {
    const fetchMock = vi.fn(
      async (_url: string, _options: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderCard({
      ownership: { kind: "session", leadId: "mine" },
      reviewHref: undefined,
    });
    pick(screen.getByLabelText("Bank statements") as HTMLInputElement, [
      pdf("bank.pdf"),
    ]);
    pick(screen.getByLabelText("CIS statements") as HTMLInputElement, [
      pdf("cis.pdf", 2048, 2),
    ]);
    pick(screen.getByLabelText("Credit card statements") as HTMLInputElement, [
      pdf("card.pdf", 2048, 3),
    ]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "That's everything I've got" }),
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/dashboard/bank-statements/submit",
      "/api/dashboard/bank-statements/submit",
      "/api/dashboard/cis-documents/submit",
    ]);
    for (const [, options] of fetchMock.mock.calls) {
      const body = options.body as FormData;
      expect(body.get("leadId")).toBe("mine");
      expect(body.get("token")).toBeNull();
    }
  });
  it("acknowledges each account's own file count after a multi-account send", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ ok: true }), { status: 201 }),
      ),
    );
    renderCard({ reviewHref: undefined });

    fireEvent.click(
      screen.getByRole("button", { name: "Add another bank account" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add another credit card" }),
    );
    pick(
      screen.getByLabelText(
        "Bank statements (Bank account 1)",
      ) as HTMLInputElement,
      [pdf("bank-1.pdf"), pdf("bank-2.pdf", 2048, 2)],
    );
    pick(
      screen.getByLabelText(
        "Bank statements (Bank account 2)",
      ) as HTMLInputElement,
      [pdf("bank-3.pdf", 2048, 3)],
    );
    pick(
      screen.getByLabelText(
        "Credit card statements (Credit card 1)",
      ) as HTMLInputElement,
      [pdf("card-1.pdf", 2048, 4)],
    );
    pick(
      screen.getByLabelText(
        "Credit card statements (Credit card 2)",
      ) as HTMLInputElement,
      [pdf("card-2.pdf", 2048, 5), pdf("card-3.pdf", 2048, 6)],
    );
    pick(screen.getByLabelText("CIS statements") as HTMLInputElement, [
      pdf("cis.pdf", 2048, 7),
    ]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "That's everything I've got" }),
    );

    const countFor = (heading: string) =>
      screen.getByText(heading).closest("section")?.textContent;
    await waitFor(() =>
      expect(countFor("Bank statements (Bank account 2) sent")).toContain(
        "1 file received securely.",
      ),
    );
    expect(countFor("Bank statements (Bank account 1) sent")).toContain(
      "2 files received securely.",
    );
    expect(countFor("Credit card statements (Credit card 1) sent")).toContain(
      "1 file received securely.",
    );
    expect(countFor("Credit card statements (Credit card 2) sent")).toContain(
      "2 files received securely.",
    );
  });

  it("notifies the containing page after all upload doors succeed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ ok: true }), { status: 201 }),
      ),
    );
    const onSubmitted = vi.fn();
    renderCard({ reviewHref: undefined, onSubmitted });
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
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledOnce());
  });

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

    expect(screen.getByRole("alert").textContent).toMatch(/must be a PDF/i);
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
      // A THIRD response, because the card now posts one batch per account: bank,
      // then credit card, then CIS. Two queued responses left the third fetch
      // resolving to undefined, which reads as a navigation bug rather than a
      // short mock.
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, id: "batch-2" }), {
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

    // ⛔ THREE POSTS, NOT TWO, SINCE 22 SEP 2026, and the split is the fix rather
    // than an artefact of it. Bank and credit card are separate ACCOUNTS, and
    // `reconcileBankBatch` requires each statement's closing balance to equal the
    // next one's opening: two accounts in one batch cannot chain, so they must be
    // separate batches. The old single statement batch carrying both `files` and
    // `cardFiles` was unreconcilable by construction.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/bank-statements/submit-by-token",
      "/api/bank-statements/submit-by-token",
      "/api/cis-documents/statements-by-token",
    ]);

    const bankBody = fetchMock.mock.calls[0]?.[1]?.body as FormData;
    expect((bankBody.get("files") as File).name).toBe("bank.pdf");
    expect(bankBody.get("accountLabel")).toBe("Bank account 1");
    // The card batch carries `cardFiles` and NO `files`: mixing them is what the
    // per-account split exists to stop.
    expect(bankBody.get("cardFiles")).toBeNull();

    const cardBody = fetchMock.mock.calls[1]?.[1]?.body as FormData;
    expect((cardBody.get("cardFiles") as File).name).toBe("card.pdf");
    expect(cardBody.get("accountLabel")).toBe("Credit card 1");
    expect(cardBody.get("files")).toBeNull();

    const cisBody = fetchMock.mock.calls[2]?.[1]?.body as FormData;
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

  /**
   * THE DEAD END THIS REPLACED. Two tests used to live here, one pressing "I
   * have no CIS statements" and one seeding the persisted skip, and both
   * asserted the CIS file input was GONE afterwards — which is exactly the
   * state a subbie could not get out of once they later found a statement.
   * These assert the inverse, and the first one deliberately checks the zone
   * survives a full send: the skip is gone, so nothing may remove that input.
   */
  it("offers no way to declare CIS statements absent: no skip control", () => {
    renderCard();

    expect(screen.queryByRole("button", { name: /no CIS statements/i })).toBe(
      null,
    );
    expect(screen.getByLabelText("CIS statements")).toBeTruthy();
  });

  /**
   * ⚠️ REPLACES "keeps the CIS zone open after a send that carried no CIS files".
   * That scenario stopped existing on 22 Sep 2026, when CIS became required: there
   * is no longer a send that carries no CIS files. Rewriting the test rather than
   * deleting it keeps the behaviour under guard from the other side.
   */
  it("refuses to send with no CIS statement, and says why", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    renderCard();

    pick(screen.getByLabelText("Bank statements") as HTMLInputElement, [
      pdf("bank.pdf"),
    ]);
    fireEvent.click(screen.getByRole("checkbox"));

    const send = screen.getByRole("button", { name: /That's everything/ });
    expect(send.hasAttribute("disabled")).toBe(true);

    // ⛔ A disabled control must say why. Without this assertion the gate could
    // ship as an unexplained dead button.
    expect(screen.getByText(/Add at least one CIS statement/i)).toBeTruthy();

    fireEvent.click(send);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends once a CIS statement joins the bank one", async () => {
    // The other half of the gate: it must OPEN, not merely close. A requirement
    // that never lets anyone through is the worse failure.
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    renderCard();

    pick(screen.getByLabelText("Bank statements") as HTMLInputElement, [
      pdf("bank.pdf"),
    ]);
    pick(screen.getByLabelText("CIS statements") as HTMLInputElement, [
      pdf("cis.pdf", 2048, 2),
    ]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /That's everything/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
  /**
   * ⛔ THE DOUBLE-POST THIS CLOSES BECAME REACHABLE THE DAY THIS CARD LANDED ON A
   * TERMINAL PAGE. The CIS zone used to stay open with its files still selected
   * after a successful send, which was invisible while every mount passed a
   * `reviewHref` and navigated away on success. The un-stepped production page
   * passes none, so the subbie stays put — and a second press re-posted the same
   * statements, storing them twice and paying to parse them twice, with nothing
   * downstream flagging the duplicate as wrong.
   */
  it("closes the CIS zone after its files land, so a second press cannot re-post them", async () => {
    // ⚠️ A FRESH Response PER CALL, NEVER ONE SHARED BY `mockResolvedValue`. A
    // Response body can be read once, so a shared instance makes every call
    // after the first throw inside `post`'s try, which the component correctly
    // reports as a failed send — the test then fails for a reason that has
    // nothing to do with what it is checking.
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderCard({ reviewHref: undefined });

    pick(screen.getByLabelText("Bank statements") as HTMLInputElement, [
      pdf("bank.pdf"),
    ]);
    pick(screen.getByLabelText("CIS statements") as HTMLInputElement, [
      pdf("cis.pdf", 2048, 2),
    ]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /That's everything/ }));

    expect(await screen.findByText("CIS statements sent")).toBeTruthy();
    expect(screen.queryByLabelText("CIS statements")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Every zone has taken something, so the send button has been replaced by
    // the reopen control and there is nothing left that could post again.
    expect(
      screen.queryByRole("button", { name: /That's everything/ }),
    ).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  /**
   * ⛔ THE REPLACEMENT FOR `StatementUploadForm`'s "Add another account", on the
   * page that no longer renders that form. A subbie with a current account and a
   * savings account has always been able to send both; after consolidation this
   * card is the only bank door on the token journey, so without a reopen control
   * the second account is reachable only by reloading a page nothing invites them
   * to reload.
   */
  it("reopens every zone for a further batch once all three have been sent", async () => {
    // ⚠️ A FRESH Response PER CALL, NEVER ONE SHARED BY `mockResolvedValue`. A
    // Response body can be read once, so a shared instance makes every call
    // after the first throw inside `post`'s try, which the component correctly
    // reports as a failed send — the test then fails for a reason that has
    // nothing to do with what it is checking.
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderCard({ reviewHref: undefined });

    pick(screen.getByLabelText("Bank statements") as HTMLInputElement, [
      pdf("bank.pdf"),
    ]);
    pick(screen.getByLabelText("CIS statements") as HTMLInputElement, [
      pdf("cis.pdf", 2048, 2),
    ]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /That's everything/ }));

    fireEvent.click(
      await screen.findByRole("button", { name: "Send more statements" }),
    );

    expect(screen.getByLabelText("Bank statements")).toBeTruthy();
    expect(screen.getByLabelText("CIS statements")).toBeTruthy();
    expect(screen.getByLabelText("Credit card statements")).toBeTruthy();
    // Consent is given per batch, so it is re-asked rather than carried over —
    // the same posture the multi-account form this replaces takes on its reset.
    // `aria-checked`, not `.checked`: this is Base UI's Checkbox, so the element
    // carrying the role is not a native input and its `checked` property is
    // undefined — which `toBe(false)` would not have caught as a wrong reading.
    expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe(
      "false",
    );
  });

  /**
   * ⚠️ AND THE SECOND BATCH MUST ACTUALLY GO. Reopening the zones is worthless if
   * `bankReady` re-closes the send button behind the bank requirement: the
   * subbie has already sent their bank statements, so demanding another one to
   * unlock a CIS-only follow-up would be a dead end wearing the shape of a fix.
   * The mutant this kills is `bankReady` reading the current batch's counts
   * rather than "a batch has been sent at some point".
   */
  it("lets a CIS-only second batch through after the zones are reopened", async () => {
    // ⚠️ A FRESH Response PER CALL, NEVER ONE SHARED BY `mockResolvedValue`. A
    // Response body can be read once, so a shared instance makes every call
    // after the first throw inside `post`'s try, which the component correctly
    // reports as a failed send — the test then fails for a reason that has
    // nothing to do with what it is checking.
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderCard({ reviewHref: undefined });

    pick(screen.getByLabelText("Bank statements") as HTMLInputElement, [
      pdf("bank.pdf"),
    ]);
    pick(screen.getByLabelText("CIS statements") as HTMLInputElement, [
      pdf("cis.pdf", 2048, 2),
    ]);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /That's everything/ }));

    fireEvent.click(
      await screen.findByRole("button", { name: "Send more statements" }),
    );
    pick(screen.getByLabelText("CIS statements") as HTMLInputElement, [
      pdf("cis-2.pdf", 2048, 4),
    ]);
    fireEvent.click(screen.getByRole("checkbox"));

    const submit = screen.getByRole("button", { name: /That's everything/ });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      "/api/cis-documents/statements-by-token",
    );
    const body = fetchMock.mock.calls[2]?.[1]?.body as FormData;
    expect((body.get("files") as File).name).toBe("cis-2.pdf");
  });

  /**
   * The reopen control must not appear before there is anything to reopen, or a
   * subbie who has sent nothing gets two competing actions on a card whose only
   * job at that point is to take a first batch.
   */
  it("offers no reopen control until something has been sent", () => {
    renderCard({ reviewHref: undefined });

    expect(
      screen.queryByRole("button", { name: "Send more statements" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: /That's everything/ }),
    ).toBeTruthy();
  });
});
