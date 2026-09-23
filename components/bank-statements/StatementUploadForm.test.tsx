// @vitest-environment jsdom

/**
 * File SELECTION behaviour (unchanged since the credit-card zone shipped), PLUS page
 * 5's copy and the credit-card zone itself — submission was added when the card zone
 * needed a way to prove a file lands in the field its own zone owns.
 *
 * Before the selection hook existed, the form replaced the whole selection on every
 * pick and showed only a count ("3 files ready to send"). A full tax year is twelve
 * statements, and a file picker is a poor way to choose twelve things at once, so
 * people pick a few and then a few more — and the second pick silently discarded the
 * first. A subbie who attached the wrong month, or the same month twice, had no way to
 * see it before submitting and no way to fix it short of reloading.
 *
 * Every selection case below is a way that goes wrong, so they are worth the jsdom cost.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import {
  MAX_ACCOUNTS_PER_SUBMISSION,
  MAX_BANK_STATEMENT_FILES,
} from "@/config/uploads";
// Shared with CisUploadForm.test.tsx, which mirrors these cases: both forms now use
// one selection hook and one "Ready to send" list, so a dedupe key defined twice
// here could disagree with itself about what the same file means.
import {
  fileInputIn,
  listedNames,
  pdf,
  pick,
} from "../../test/stubs/file-picker";
import { StatementUploadForm } from "./StatementUploadForm";

afterEach(() => {
  cleanup();
  // Submission tests below stub `fetch`; unstubbing here keeps a stub from leaking
  // into a later test the way Calculator.test.tsx's helpers do.
  vi.unstubAllGlobals();
});

function renderForm(options: { nextHref?: string; nextLabel?: string } = {}) {
  const { container } = render(
    <StatementUploadForm
      ownership={{ kind: "case", leadId: "lead-1" }}
      nextHref={options.nextHref}
      nextLabel={options.nextLabel}
    />,
  );
  // Queried by type rather than by label: "Bank statements" and "Credit card
  // statements" both match a loose /statements/i query, and the hint copy would too
  // — the input's TYPE is the only unambiguous handle for the selection tests below,
  // which only ever care about the first (bank) zone. The card zone is not rendered
  // for this ownership kind (see renderSessionForm) so this always returns the bank
  // input specifically.
  return fileInputIn(container);
}

/** Session ownership — one of the TWO doors the credit-card zone renders on (see the
 *  token-door case below); the dashboard door is the only one without it. */
function renderSessionForm() {
  return render(
    <StatementUploadForm
      ownership={{ kind: "session", leadId: "lead-1", sessionId: "sess-1" }}
    />,
  );
}

/** A resolved fetch stub for a successful (201) submission. */
function stubSuccessfulSubmit() {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ ok: true, id: "batch-1" }), {
      status: 201,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Tick consent and press submit, awaiting the async onSubmit handler. */
async function submitForm() {
  fireEvent.click(screen.getByRole("checkbox", { name: /i agree to quibo/i }));
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: /send my statements/i }),
    );
  });
}

/** Attach one file to `input` and send it, landing on the "sent" panel. */
async function sendOneAccount(input: HTMLInputElement) {
  pick(input, [pdf("april.pdf")]);
  await submitForm();
}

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
    const hint = screen.getByText(/send every monthly statement/i);

    // The tax year touches April twice, so a full set can be MAX_BANK_STATEMENT_FILES
    // (13) rather than the twelve a subbie counts on their fingers. Saying only "13"
    // would read as a mistake, so the copy has to give the reason with the number.
    expect(hint.textContent).toContain(String(MAX_BANK_STATEMENT_FILES));
    expect(hint.textContent).toMatch(/April/);
    // The two date rules, which are the part people get wrong.
    expect(within(hint).getByText("first")).toBeTruthy();
    expect(within(hint).getByText("last")).toBeTruthy();
  });
});

describe("StatementUploadForm — page 5 copy (Rich, 2026-09-04)", () => {
  it("states the tax year rather than asking the subbie to type dates", () => {
    renderForm();
    expect(screen.getByText(/6 April 2025/)).toBeTruthy();
    expect(screen.getByText(/5 April 2026/)).toBeTruthy();
  });

  it("frames the ask as whatever holds most of their work expenses", () => {
    // Rich: "we just need what ever has most of their work expenses". A subbie with
    // one useful account must not think they have to send all of them.
    renderForm();
    expect(screen.getByText(/most of your work expenses/i)).toBeTruthy();
  });
});

describe("StatementUploadForm — credit-card zone", () => {
  it("offers a credit-card zone, as well as or instead of bank", () => {
    renderSessionForm();
    expect(screen.getByLabelText(/credit card statements/i)).toBeTruthy();
    // Rich's "also/instead" framing, verbatim.
    expect(
      screen.getByText(/as well as your bank, or instead of it/i),
    ).toBeTruthy();
  });

  it("DOES render the card zone on the token door", () => {
    // ⚠️ INVERTED 10 Sep 2026, and the inversion is load-bearing. This used to assert
    // the opposite, correctly: the token route did not read `cardFiles`, so the zone
    // would have silently dropped whatever was attached to it. Both halves changed
    // together — `/api/bank-statements/submit-by-token` now reads the field.
    //
    // It HAD to change: capture now redirects every subbie to /upload/<token>, which
    // retires the session door for the web path, and the session door was the ONLY
    // surface that accepted credit-card statements. Leaving this assertion as it was
    // would have pinned "card statements have no door anywhere in the product".
    render(
      <StatementUploadForm ownership={{ kind: "token", token: "tok-1" }} />,
    );
    expect(screen.getByLabelText(/credit card statements/i)).toBeTruthy();
  });

  it("does NOT render the card zone on the dashboard (case) door", () => {
    // The gate is `ownership.kind === "session" || ownership.kind === "token"`, so
    // "case" is the ONE kind it excludes — and it is excluded for a reason, not by
    // omission: /api/dashboard/bank-statements/submit reads no `cardFiles`, so a zone
    // shown here would silently drop every file. Its own assertion rather than an
    // inference from the token case above, which now asserts the opposite.
    render(
      <StatementUploadForm ownership={{ kind: "case", leadId: "lead-1" }} />,
    );
    expect(screen.queryByLabelText(/credit card statements/i)).toBeNull();
  });
});

/**
 * The success panel's only control used to be "Add another account", so a subbie who
 * had finished could reach the review step only by reloading — which correctly
 * re-serves the BANK page, disagreeing with a rail that had already moved on
 * (Gabriel, staging, 16 Sep 2026, reported as a wrong page title). `nextHref` is the
 * fix: a string, never a callback, per the RSC boundary (see Task 4's `doneHref`).
 */
describe("StatementUploadForm — onward control from the sent panel", () => {
  it("offers the review step after a send when given a nextHref", async () => {
    stubSuccessfulSubmit();
    const input = renderForm({ nextHref: "/upload/tok/review" });
    await sendOneAccount(input);

    const next = await screen.findByRole("link", { name: /what we found/i });
    expect(next.getAttribute("href")).toBe("/upload/tok/review");
    // The secondary action survives: several accounts is still the common case.
    expect(
      screen.getByRole("button", { name: /add another account/i }),
    ).toBeTruthy();
    // ⛔ AND THE SENTENCE BESIDE IT COUNTS NOTHING. It used to promise "one last
    // step to finish", which is false the moment there is more than one: on the
    // stepped journey /review is followed by /questions and then /return. Read
    // off body text rather than through a matcher, because the sentence is
    // assembled from two JSX children and no single node holds all of it.
    expect(document.body.textContent).toContain("carry on when you're ready");
    expect(document.body.textContent).not.toContain("one last step");
  });

  it("shows no onward control where there is nowhere to go", async () => {
    stubSuccessfulSubmit();
    const input = renderForm();
    await sendOneAccount(input);

    expect(screen.queryByRole("link", { name: /what we found/i })).toBeNull();
  });

  it("uses the host's explicit completion wording", async () => {
    stubSuccessfulSubmit();
    const input = renderForm({
      nextHref: "/upload/tok/review",
      nextLabel: "That's everything I've got",
    });
    await sendOneAccount(input);

    expect(
      await screen.findByRole("link", { name: "That's everything I've got" }),
    ).toBeTruthy();
  });
});

describe("StatementUploadForm — submitting a mix of families", () => {
  it("submits a card file under the card zone's own field, tagged by the route as credit_card", async () => {
    // The zone a file arrives in IS its source type — that is the whole reason there
    // are two zones rather than per-file tagging. This is the client-side half of
    // that contract: a card-zone file must ride the "cardFiles" field, never "files",
    // since /api/bank-statements/submit derives each file's family from which field
    // it arrived on (see that route and lib/bank-statements/store.ts's fileMetadata).
    const fetchMock = stubSuccessfulSubmit();
    renderSessionForm();

    const cardInput = screen.getByLabelText(
      /credit card statements/i,
    ) as HTMLInputElement;
    pick(cardInput, [pdf("visa.pdf")]);

    await submitForm();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = init.body as FormData;
    expect(body.getAll("files")).toHaveLength(0);
    const cardFiles = body.getAll("cardFiles") as File[];
    expect(cardFiles).toHaveLength(1);
    expect(cardFiles[0].name).toBe("visa.pdf");
  });

  it("accepts a card-only submission — the bank zone stays empty", async () => {
    // Rich's "instead": the bank zone empty must not block submit.
    stubSuccessfulSubmit();
    renderSessionForm();

    const cardInput = screen.getByLabelText(
      /credit card statements/i,
    ) as HTMLInputElement;
    pick(cardInput, [pdf("visa.pdf")]);

    await submitForm();

    expect(screen.getByText(/statements received/i)).toBeTruthy();
  });

  it("refuses a submission with neither zone attached", async () => {
    const fetchMock = stubSuccessfulSubmit();
    renderSessionForm();

    await submitForm();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      screen.getByText(/please attach at least one statement/i),
    ).toBeTruthy();
  });
});

/**
 * Several accounts on ONE page (Rich, 2026-09-11: "when you add an account it goes onto
 * the next page asking for another one, can we just have a add button here instead?").
 *
 * A subbie with a current account and a savings account used to send the first, land on
 * the "Statements received" panel, press "Add another account" to reset the form, and
 * fill it in again. The accounts now stack on the page and go up together.
 *
 * The WIRE is deliberately unchanged: one account is still one batch and one POST,
 * because a batch carries a single accountLabel and period, and because
 * MAX_STATEMENT_TOTAL_MB bounds ONE request below the Workers body cap. Merging the
 * accounts into a single request would put every account against one 90MB ceiling.
 */
describe("StatementUploadForm — several accounts at once", () => {
  const accountGroups = () =>
    screen.getAllByRole("group", { name: /^account \d/i });

  const addAccount = () =>
    fireEvent.click(
      screen.getByRole("button", { name: /add another account/i }),
    );

  /** The bank zone's file input inside one account's group. */
  const bankInputIn = (group: HTMLElement): HTMLInputElement => {
    const input = group.querySelector('input[type="file"]');
    if (!input) throw new Error("no file input in this account");
    return input as HTMLInputElement;
  };

  const labelInputIn = (group: HTMLElement) =>
    within(group).getByLabelText(/which account/i);

  it("starts with one account and adds another in place, without leaving the page", () => {
    renderSessionForm();
    expect(accountGroups()).toHaveLength(1);

    addAccount();

    expect(accountGroups()).toHaveLength(2);
    // The form is still the form: nothing was submitted to get here.
    expect(screen.queryByText(/statements received/i)).toBeNull();
  });

  it("keeps each account's files to itself", () => {
    renderSessionForm();
    addAccount();

    pick(bankInputIn(accountGroups()[0]), [pdf("barclays-jan.pdf")]);
    pick(bankInputIn(accountGroups()[1]), [pdf("halifax-jan.pdf", 1024, 2)]);

    expect(
      within(accountGroups()[0]).getByLabelText("Remove barclays-jan.pdf"),
    ).toBeTruthy();
    // The bug this guards: one shared selection would show both files under both.
    expect(
      within(accountGroups()[1]).queryByLabelText("Remove barclays-jan.pdf"),
    ).toBeNull();
  });

  it("sends ONE request per account, each carrying its own label and files", async () => {
    const fetchMock = stubSuccessfulSubmit();
    renderSessionForm();
    addAccount();

    fireEvent.change(labelInputIn(accountGroups()[0]), {
      target: { value: "Barclays current" },
    });
    pick(bankInputIn(accountGroups()[0]), [pdf("barclays-jan.pdf")]);
    fireEvent.change(labelInputIn(accountGroups()[1]), {
      target: { value: "Halifax savings" },
    });
    pick(bankInputIn(accountGroups()[1]), [pdf("halifax-jan.pdf", 1024, 2)]);

    await submitForm();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const bodies = fetchMock.mock.calls.map(
      (call) => (call[1] as RequestInit).body as FormData,
    );
    expect(bodies[0].get("accountLabel")).toBe("Barclays current");
    expect((bodies[0].getAll("files") as File[])[0].name).toBe(
      "barclays-jan.pdf",
    );
    expect(bodies[1].get("accountLabel")).toBe("Halifax savings");
    expect((bodies[1].getAll("files") as File[])[0].name).toBe(
      "halifax-jan.pdf",
    );
  });

  it("refuses the whole send when ANY account has nothing attached", async () => {
    // Sending the filled ones and silently dropping the empty one would leave a subbie
    // believing they had sent an account they had not.
    const fetchMock = stubSuccessfulSubmit();
    renderSessionForm();
    addAccount();
    pick(bankInputIn(accountGroups()[0]), [pdf("barclays-jan.pdf")]);

    await submitForm();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      within(accountGroups()[1]).getByText(/please attach at least one/i),
    ).toBeTruthy();
  });

  it("keeps a sent account sent when a later one fails, and does not re-send it", async () => {
    // The expensive half: a re-sent account is a DUPLICATE batch, and every batch runs
    // the parse pipeline against a paid model. Retrying after a partial failure must
    // pick up exactly where it stopped.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, id: "batch-1" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: false, error: "Upload failed." }), {
          status: 500,
          headers: { "content-type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    renderSessionForm();
    addAccount();
    pick(bankInputIn(accountGroups()[0]), [pdf("barclays-jan.pdf")]);
    pick(bankInputIn(accountGroups()[1]), [pdf("halifax-jan.pdf", 1024, 2)]);

    await submitForm();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/upload failed/i)).toBeTruthy();
    // Not the success panel: the send is not finished.
    expect(screen.queryByText(/statements received/i)).toBeNull();

    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: true, id: "batch-2" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /send my statements/i }),
      );
    });

    // THREE calls in total, not four: the account that landed first time is not re-sent.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const retried = (fetchMock.mock.calls[2][1] as RequestInit)
      .body as FormData;
    expect((retried.getAll("files") as File[])[0].name).toBe("halifax-jan.pdf");
    expect(screen.getByText(/statements received/i)).toBeTruthy();
  });

  it("stops offering more accounts at the cap", () => {
    // One account is one batch, and MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY is the reason
    // this cap exists: past it a batch is stored but refused its automatic parse, which
    // costs an ops alert and a manual run.
    renderSessionForm();
    for (let i = 1; i < MAX_ACCOUNTS_PER_SUBMISSION; i++) addAccount();

    expect(accountGroups()).toHaveLength(MAX_ACCOUNTS_PER_SUBMISSION);
    expect(
      screen.queryByRole("button", { name: /add another account/i }),
    ).toBeNull();
  });

  it("removes an account, and offers no removal when only one is left", () => {
    renderSessionForm();
    addAccount();

    fireEvent.click(screen.getByRole("button", { name: /remove account 2/i }));

    expect(accountGroups()).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: /remove account/i }),
    ).toBeNull();
  });
});
