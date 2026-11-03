import { describe, expect, it } from "vitest";
import type { FileParseStatus } from "@/lib/bank-statements/parsed-status";
import type { ProposalRecord } from "@/lib/bank-statements/proposal-store";
import { normalizeNarrative } from "@/lib/expense-categorize/merchant";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import { buildMergedParseProgress, buildParseProgress } from "./parse-progress";

const named = (...names: string[]) => names.map((name) => ({ name }));

/**
 * A bank statement that reconciles FOR REAL, copied from the fixture in
 * lib/bank-statements/parsed-status.test.ts rather than invented.
 *
 * `assessBatchForGrouping` and the reconcilers are NOT mocked in this file, so a
 * hand-written payload that failed its gate would leave the verdict `unchained`,
 * both counts at zero, and a "reports no spend lines" assertion passing for the
 * wrong reason. The identity is `opening + moneyIn − moneyOut = closing`.
 */
function bankStatement(
  over: Partial<ParsedBankStatement> = {},
): Reconciled<ParsedBankStatement> {
  return {
    accountLabel: "Current Account",
    accountNumberLast4: "1234",
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    openingBalancePence: 100_000,
    closingBalancePence: 100_000,
    transactions: [],
    unreadable: [],
    ...over,
    // Cast because only reconcileBankStatement can mint the brand, and these
    // fixtures stand in for statuses that already carry it.
  } as unknown as Reconciled<ParsedBankStatement>;
}

const reconciled = (
  over: Partial<ParsedBankStatement> = {},
): FileParseStatus => ({
  kind: "reconciled",
  source: "bank",
  statement: bankStatement(over),
});

/** One spend line of £50, so the balances still close: 100000 − 5000 = 95000. */
const APRIL_WITH_SPEND = reconciled({
  periodStart: "2025-04-06",
  periodEnd: "2025-05-05",
  openingBalancePence: 100_000,
  closingBalancePence: 95_000,
  transactions: [
    {
      date: "2025-04-10",
      description: "SCREWFIX DIRECT LTD",
      moneyInPence: null,
      moneyOutPence: 5_000,
    },
  ],
} as Partial<ParsedBankStatement>);

/** May picks up where April left off, and spends £30 at the same merchant. */
const MAY_WITH_SPEND = reconciled({
  periodStart: "2025-05-06",
  periodEnd: "2025-06-05",
  openingBalancePence: 95_000,
  closingBalancePence: 92_000,
  transactions: [
    {
      date: "2025-05-11",
      description: "SCREWFIX DIRECT LTD 4471",
      moneyInPence: null,
      moneyOutPence: 3_000,
    },
  ],
} as Partial<ParsedBankStatement>);

describe("the CIS half of the read count", () => {
  const bankFile = [{ name: "march.pdf" }];
  // The file's own `reconciled()` helper, which carries a statement that really
  // passes its gate — the reconcilers are not mocked here.
  const oneReadBank = [reconciled()];

  /**
   * ⚠️ CIS STATEMENTS COUNT SINCE 21 SEP 2026. They are read by their own
   * pipeline, so leaving them out told a subbie with eight bank statements and
   * twelve CIS ones that all their documents were read while twelve were still
   * being worked on.
   */
  it("counts reconciled CIS statements towards read and total", () => {
    const progress = buildMergedParseProgress(
      [{ files: bankFile, statuses: oneReadBank }],
      null,
      {
        files: [
          { name: "cis-a.pdf", state: "reconciled" },
          { name: "cis-b.pdf", state: "reading" },
        ],
        receivedAt: "2026-09-10T09:00:00.000Z",
      },
    );

    // 1 bank + 1 CIS reconciled, out of 1 bank + 2 CIS.
    expect(progress.read).toBe(2);
    expect(progress.total).toBe(3);
  });

  /**
   * ⛔ THE FREEZE THIS PREVENTS. A file whose state we could not read can never
   * reach `reconciled`, so counting it into `total` alone would leave the
   * screen reading "1 of 2" for ever with nothing scheduled to change it — and
   * would hold the past-tense heading back permanently. Same `stateReadFailed`
   * guard the polling uses, so the count and the poll agree.
   */
  it("counts no CIS file when the pipeline state could not be read", () => {
    const progress = buildMergedParseProgress(
      [{ files: bankFile, statuses: oneReadBank }],
      null,
      {
        files: [{ name: "cis-a.pdf", state: "reconciled" }],
        receivedAt: "2026-09-10T09:00:00.000Z",
        stateReadFailed: true,
      },
    );

    expect(progress.read).toBe(1);
    expect(progress.total).toBe(1);
  });

  /** A file carrying no state at all is unknown, not unread. */
  it("counts no CIS file that carries no state", () => {
    const progress = buildMergedParseProgress(
      [{ files: bankFile, statuses: oneReadBank }],
      null,
      {
        files: [{ name: "cis-a.pdf" }, { name: "cis-b.pdf" }],
        receivedAt: "2026-09-10T09:00:00.000Z",
      },
    );

    expect(progress.read).toBe(1);
    expect(progress.total).toBe(1);
  });

  /**
   * `held` and `failed` are no more "read" for a CIS statement than they are
   * for a bank one. A looser rule for one family is how two surfaces start
   * disagreeing about the same document.
   */
  it("does not count a held or failed CIS statement as read", () => {
    const progress = buildMergedParseProgress([], null, {
      files: [
        { name: "cis-a.pdf", state: "held" },
        { name: "cis-b.pdf", state: "failed" },
      ],
      receivedAt: "2026-09-10T09:00:00.000Z",
    });

    expect(progress.read).toBe(0);
    expect(progress.total).toBe(2);
  });

  it("projects a CIS-only capacity pause without an internal upload identifier", () => {
    const progress = buildMergedParseProgress([], null, {
      files: [{ name: "synthetic-cis.pdf", state: "waiting" }],
      receivedAt: "2026-10-22T19:00:00.000Z",
      processingPauses: [
        { reason: "waiting_capacity", retryAt: "2026-10-22T19:01:00.000Z" },
      ],
    });
    expect(progress.processingPauses).toEqual([
      { reason: "waiting_capacity", retryAt: "2026-10-22T19:01:00.000Z" },
    ]);
    expect(JSON.stringify(progress)).not.toContain("upload_link_id");
  });
});

describe("buildParseProgress", () => {
  it("shows a durable hold before a live claim or automatic retry", () => {
    const result = buildMergedParseProgress([
      {
        files: [
          {
            name: "bank.pdf",
            needsReview: true,
            reading: true,
            retryRequested: true,
          },
        ],
        statuses: [{ kind: "unparsed" }],
      },
    ]);
    expect(result.files[0].state).toBe("needs_review");
    expect(result.read).toBe(0);
  });
  it("distinguishes a live claim from a queued file", () => {
    const result = buildMergedParseProgress([
      {
        files: [{ name: "live.pdf", reading: true }, { name: "queued.pdf" }],
        statuses: [{ kind: "unparsed" }, { kind: "unparsed" }],
      },
    ]);
    expect(result.files.map((file) => file.state)).toEqual([
      "reading",
      "waiting",
    ]);
  });
  it("maps each parse status to its own customer state", () => {
    const statuses = [
      { kind: "unparsed" },
      {
        kind: "failed",
        source: "bank",
        reconCode: "opening_mismatch",
        detail: "opening 1234 vs 5678",
      },
      { kind: "no_file" },
    ] as FileParseStatus[];

    const progress = buildParseProgress(
      named("march.pdf", "april.pdf", "may.pdf"),
      statuses,
    );

    expect(progress.files).toEqual([
      { name: "march.pdf", state: "waiting", reason: null, family: "bank" },
      // "opening_mismatch" is not a recognised recon code, so it falls back
      // to "generic" — the closed-set default, never the code itself.
      {
        name: "april.pdf",
        state: "unreadable",
        reason: "generic",
        family: "bank",
      },
      { name: "may.pdf", state: "missing", reason: null, family: "bank" },
    ]);
  });

  it("never lets a recon code or a detail cross the boundary", () => {
    const progress = buildParseProgress([{ name: "jan.pdf" }], [
      {
        kind: "failed",
        source: "credit_card",
        reconCode: "missing_balances",
        detail: "new balance 1540.70",
      },
    ] as FileParseStatus[]);

    const serialized = JSON.stringify(progress);
    expect(serialized).not.toContain("missing_balances");
    expect(serialized).not.toContain("1540.70");
    expect(progress.files[0]?.reason).toBe("figures_missing");
  });

  it("names an amount-free model row without exposing the parser detail", () => {
    const progress = buildParseProgress([{ name: "jan.pdf" }], [
      {
        kind: "failed",
        source: "bank",
        reconCode: "invalid_response",
        detail: "transactions[0] had neither moneyIn nor moneyOut",
      },
    ] as FileParseStatus[]);

    expect(progress.files[0]?.reason).toBe("payment_amount_missing");
    expect(JSON.stringify(progress)).not.toContain("transactions[0]");
    expect(JSON.stringify(progress)).not.toContain("invalid_response");
  });

  it("keeps held files visible and completes an all-held review", () => {
    const progress = buildMergedParseProgress(
      [
        {
          files: [
            {
              name: "march.pdf",
              sourceType: "bank",
              holdRef: "opaque-file-ref",
            },
          ],
          statuses: [{ kind: "held", source: "bank" }],
        },
      ],
      false,
    );

    expect(progress.files[0]).toMatchObject({
      name: "march.pdf",
      state: "held",
      holdRef: "opaque-file-ref",
    });
    expect(progress.categorised).toBe("done");
  });

  it("never carries the operator detail, the recon code or a storage path", () => {
    // THE PRIVACY BOUNDARY. lib/admin/parse-view.ts documents `detail` as
    // operator-facing and says it "MAY name a transcribed figure"; this surface is
    // reachable by anyone holding a URL.
    const statuses = [
      {
        kind: "failed",
        source: "bank",
        reconCode: "closing_mismatch",
        detail: "closing 918342 vs 918000",
      },
    ] as FileParseStatus[];

    const serialized = JSON.stringify(
      buildParseProgress(named("march.pdf"), statuses),
    );

    expect(serialized).not.toContain("918342");
    expect(serialized).not.toContain("closing_mismatch");
  });

  it("never carries a transcribed figure from a RECONCILED file either", () => {
    // The reconciled variant holds the WHOLE transcription — every transaction and
    // balance. None of it may cross this boundary.
    const serialized = JSON.stringify(
      buildParseProgress(named("april.pdf"), [APRIL_WITH_SPEND]),
    );

    expect(serialized).not.toContain("100000");
    expect(serialized).not.toContain("95000");
    expect(serialized).not.toContain("SCREWFIX");
  });

  it("counts the files that were read against the batch total", () => {
    const statuses = [
      { kind: "unparsed" },
      { kind: "unparsed" },
    ] as FileParseStatus[];

    const progress = buildParseProgress(named("a.pdf", "b.pdf"), statuses);

    expect(progress.read).toBe(0);
    expect(progress.total).toBe(2);
  });

  it("reports no spend lines or merchants while the batch is incomplete", () => {
    // Grouping needs every file reconciled AND the chain to join up. Reporting a
    // partial count would move as later files parsed, which reads as a figure being
    // revised rather than a total being reached.
    const progress = buildParseProgress(named("a.pdf", "b.pdf"), [
      APRIL_WITH_SPEND,
      { kind: "unparsed" },
    ] as FileParseStatus[]);

    expect(progress.read).toBe(1);
    expect(progress.spendLines).toBe(0);
    expect(progress.merchants).toBe(0);
  });

  it("reports spend lines and merchants once the batch reconciles and chains", () => {
    const progress = buildParseProgress(named("april.pdf", "may.pdf"), [
      APRIL_WITH_SPEND,
      MAY_WITH_SPEND,
    ]);

    expect(progress.read).toBe(2);
    expect(progress.total).toBe(2);
    // Two spend lines across the chain, grouped into ONE merchant — the card suffix
    // normalises away, which is what `groupCandidates` is for.
    expect(progress.spendLines).toBe(2);
    expect(progress.merchants).toBe(1);
  });

  it("projects useful per-file evidence without exposing balances or narratives", () => {
    const progress = buildParseProgress(named("april.pdf"), [APRIL_WITH_SPEND]);

    expect(progress.files[0]).toEqual({
      name: "april.pdf",
      state: "read",
      reason: null,
      family: "bank",
      paymentCount: 1,
      periodStart: "2025-04-06",
      periodEnd: "2025-05-05",
      reconciliationKind: "bank_balance",
    });
    expect(JSON.stringify(progress.files[0])).not.toContain("95000");
    expect(JSON.stringify(progress.files[0])).not.toContain("SCREWFIX");
  });

  it("reports counts, never amounts", () => {
    const progress = buildParseProgress(named("april.pdf", "may.pdf"), [
      APRIL_WITH_SPEND,
      MAY_WITH_SPEND,
    ]);

    // £80 of spend across the two files must appear nowhere: the counts are 2 and 1.
    expect(JSON.stringify(progress)).not.toContain("8000");
    // THE BOUNDARY, PINNED BY ITS WHOLE KEY SET. A new field here is a new fact
    // about a subbie leaving the server, so widening this shape must break a test
    // rather than pass quietly — `categorised` was added deliberately and this line
    // is where that decision is recorded. `cis` was added the same way, on
    // 2026-09-11: the names of the CIS statements we already hold, so the upload
    // screens can say we have them instead of showing an empty form to somebody who
    // has just sent twelve. Names and an arrival time only — no path, no token.
    expect(Object.keys(progress).sort()).toEqual([
      "blockedFamilies",
      "categorised",
      "cis",
      "files",
      "merchants",
      "read",
      "sorting",
      "spendLines",
      "total",
    ]);
  });

  describe("the categorise stage", () => {
    it("is pending while the batch cannot yet be grouped", () => {
      // Nothing has been sorted and nothing could have been: grouping needs every
      // file reconciled AND the chain to join.
      const progress = buildParseProgress(
        named("a.pdf", "b.pdf"),
        [APRIL_WITH_SPEND, { kind: "unparsed" }] as FileParseStatus[],
        false,
      );

      expect(progress.categorised).toBe("pending");
    });

    it("is queued once grouping is ready and no proposal exists yet", () => {
      const progress = buildParseProgress(
        named("april.pdf", "may.pdf"),
        [APRIL_WITH_SPEND, MAY_WITH_SPEND],
        false,
      );

      expect(progress.categorised).toBe("queued");
    });

    it("is done as soon as a proposal exists", () => {
      const progress = buildParseProgress(
        named("april.pdf", "may.pdf"),
        [APRIL_WITH_SPEND, MAY_WITH_SPEND],
        true,
      );

      expect(progress.categorised).toBe("done");
    });

    it("keeps incomplete documents pending even when proposals already exist", () => {
      // Existing proposals do not imply that newly added documents are processed.
      const progress = buildParseProgress(
        named("a.pdf", "b.pdf"),
        [APRIL_WITH_SPEND, { kind: "unparsed" }] as FileParseStatus[],
        true,
      );

      expect(progress.categorised).toBe("pending");
    });

    it("is unknown when the proposal table could not be read", () => {
      // NULL IS NEVER "NOT STARTED". Collapsing an unreadable table into `pending`
      // would tell a subbie whose payments were sorted last week that nothing had
      // begun; the screen draws no line at all instead.
      const progress = buildParseProgress(
        named("april.pdf", "may.pdf"),
        [APRIL_WITH_SPEND, MAY_WITH_SPEND],
        null,
      );

      expect(progress.categorised).toBe("unknown");
    });

    it("defaults to unknown, the state that claims nothing", () => {
      const progress = buildParseProgress(named("april.pdf", "may.pdf"), [
        APRIL_WITH_SPEND,
        MAY_WITH_SPEND,
      ]);

      expect(progress.categorised).toBe("unknown");
    });
  });

  it("names a file with no stored name by its position", () => {
    const progress = buildParseProgress([{}], [
      { kind: "unparsed" },
    ] as FileParseStatus[]);

    expect(progress.files[0]?.name).toBe("File 1");
  });

  it("never reports more files than the batch holds", () => {
    // `statuses` is index-aligned with the batch's file list, so its length IS the
    // file count — but a caller passing a mismatched pair must not produce a list
    // longer than the batch.
    const statuses = [
      { kind: "unparsed" },
      { kind: "unparsed" },
    ] as FileParseStatus[];

    const progress = buildParseProgress(named("a.pdf"), statuses);

    expect(progress.files).toHaveLength(1);
    expect(progress.total).toBe(1);
  });

  it("treats a missing status as a file with nothing to read", () => {
    const progress = buildParseProgress(named("a.pdf", "b.pdf"), [
      { kind: "unparsed" },
    ] as FileParseStatus[]);

    expect(progress.files[1]).toEqual({
      name: "b.pdf",
      state: "missing",
      reason: null,
      family: "bank",
    });
  });

  describe("the file family", () => {
    it("reads a credit-card file's own family, rather than defaulting it", () => {
      const progress = buildParseProgress(
        [{ name: "visa.pdf", sourceType: "credit_card" }],
        [{ kind: "unparsed" }] as FileParseStatus[],
      );

      expect(progress.files[0]?.family).toBe("credit_card");
    });

    it("defaults a file with no recorded sourceType to bank", () => {
      // Rows written before `sourceType` existed carry none at all — this is
      // what every pre-card upload looks like, not a fixture shortcut.
      const progress = buildParseProgress([{ name: "march.pdf" }], [
        { kind: "unparsed" },
      ] as FileParseStatus[]);

      expect(progress.files[0]?.family).toBe("bank");
    });

    it("keeps each file's own family independent of its neighbours", () => {
      // A plausible wrong implementation reads only the FIRST file's
      // sourceType and applies it to the whole batch — this fixture puts a
      // credit-card file before a bank one, which that mutant would report
      // backwards.
      const progress = buildParseProgress(
        [
          { name: "visa.pdf", sourceType: "credit_card" },
          { name: "march.pdf", sourceType: "bank" },
        ],
        [{ kind: "unparsed" }, { kind: "unparsed" }] as FileParseStatus[],
      );

      expect(progress.files[0]?.family).toBe("credit_card");
      expect(progress.files[1]?.family).toBe("bank");
    });
  });

  it("handles an empty batch without inventing anything", () => {
    expect(buildParseProgress([], [])).toEqual({
      files: [],
      read: 0,
      total: 0,
      spendLines: 0,
      merchants: 0,
      // Unknown rather than pending: no proposal state was supplied, and an empty
      // batch is not evidence that nothing has been categorised.
      categorised: "unknown",
      // No arrival was supplied, so there is nothing to say about CIS statements.
      cis: null,
      // Nothing was blocked because nothing was uploaded at all.
      blockedFamilies: [],
      sorting: [],
    });
  });

  describe("blockedFamilies", () => {
    it("is empty while no family is usable yet", () => {
      // `incomplete`/`unchained` carry no `blocked` list at all — the counts stay
      // 0 in both, so there is nothing PARTIAL to disclose yet.
      const progress = buildParseProgress(named("a.pdf", "b.pdf"), [
        APRIL_WITH_SPEND,
        { kind: "unparsed" },
      ] as FileParseStatus[]);

      expect(progress.blockedFamilies).toEqual([]);
    });

    it("names the blocked family straight off the verdict, once a sibling family reconciles and chains", () => {
      // A bank chain that joins, alongside a card statement that failed outright —
      // exactly the scenario in FIX 1's scenario: the bank family is usable, the
      // card family is blocked, and the screen must be able to say so.
      const cardFailed: FileParseStatus = {
        kind: "failed",
        source: "credit_card",
        reconCode: "missing_balances",
        detail: "new balance 1540.70",
      };
      const progress = buildParseProgress(
        named("april.pdf", "may.pdf", "card.pdf"),
        [APRIL_WITH_SPEND, MAY_WITH_SPEND, cardFailed],
      );

      expect(progress.blockedFamilies).toEqual([
        { source: "credit_card", reason: "unreadable" },
      ]);
      // The bank family reconciled and chained, so its spend still counts —
      // this is the "partial batch" case, not an all-or-nothing one.
      expect(progress.spendLines).toBe(2);
      expect(progress.merchants).toBe(1);
    });

    it("never carries a reconCode, a detail or a storage path for the blocked family", () => {
      // BlockedFamily's shape (source + a closed-set reason) is the privacy
      // boundary here, not this module — but pin it anyway, since a widened
      // BlockedFamily would leak straight through `blockedFamilies` unnoticed.
      const cardFailed: FileParseStatus = {
        kind: "failed",
        source: "credit_card",
        reconCode: "missing_balances",
        detail: "new balance 1540.70",
      };
      const serialized = JSON.stringify(
        buildParseProgress(named("april.pdf", "card.pdf"), [
          APRIL_WITH_SPEND,
          cardFailed,
        ]),
      );

      expect(serialized).not.toContain("missing_balances");
      expect(serialized).not.toContain("1540.70");
    });
  });

  describe("the CIS half", () => {
    it("says nothing about CIS when no arrival is supplied", () => {
      expect(
        buildParseProgress(named("april.pdf"), [
          { kind: "unparsed" },
        ] as FileParseStatus[]).cis,
      ).toBeNull();
    });

    it("carries the names and the arrival time of statements we hold", () => {
      const progress = buildParseProgress([], [], null, {
        files: [
          { name: "cis-april.pdf", path: "lead/token/cis-april.pdf" },
          { name: "cis-may.pdf", path: "lead/token/cis-may.pdf" },
        ],
        receivedAt: "2026-09-10T09:00:00.000Z",
      });

      expect(progress.cis).toEqual({
        files: [{ name: "cis-april.pdf" }, { name: "cis-may.pdf" }],
        receivedAt: "2026-09-10T09:00:00.000Z",
      });
    });

    it("strips the storage path, which is a credential", () => {
      // The same rule the parsed half follows: a path plus a service-role signer IS
      // a read of the document. The boundary drops it rather than trusting callers.
      const progress = buildParseProgress([], [], null, {
        files: [
          { name: "cis-april.pdf", path: "lead/tok_secret/cis-april.pdf" },
        ],
        receivedAt: null,
      });

      expect(JSON.stringify(progress)).not.toContain("tok_secret");
      expect(JSON.stringify(progress)).not.toContain("path");
    });

    it("reports an arrival we could not list as received without names", () => {
      // The row proves they sent something, which is the more important fact. An
      // empty list plus a time still says "we have them"; silence would not.
      const progress = buildParseProgress([], [], null, {
        files: [],
        receivedAt: "2026-09-10T09:00:00.000Z",
      });

      expect(progress.cis).toEqual({
        files: [],
        receivedAt: "2026-09-10T09:00:00.000Z",
      });
    });

    it("leaves the parsed half untouched", () => {
      const progress = buildParseProgress(
        named("april.pdf"),
        [APRIL_WITH_SPEND],
        true,
        { files: [{ name: "cis-april.pdf" }], receivedAt: null },
      );

      expect(progress.total).toBe(1);
      expect(progress.read).toBe(1);
      expect(progress.categorised).toBe("done");
    });
  });
});

/**
 * A SECOND account's April statement: its own balances, its own merchant, and
 * the SAME period as `APRIL_WITH_SPEND`.
 *
 * That overlap is not contrived. Two accounts a subbie held over one tax year
 * always cover the same months, which is exactly why they cannot share a chain.
 */
const APRIL_SECOND_ACCOUNT = reconciled({
  accountLabel: "Savings Account",
  accountNumberLast4: "9876",
  periodStart: "2025-04-06",
  periodEnd: "2025-05-05",
  openingBalancePence: 40_000,
  closingBalancePence: 38_000,
  transactions: [
    {
      date: "2025-04-12",
      description: "TOOLSTATION 99",
      moneyInPence: null,
      moneyOutPence: 2_000,
    },
  ],
} as Partial<ParsedBankStatement>);

describe("buildMergedParseProgress across several batches", () => {
  const proposal = (over: Partial<ProposalRecord> = {}): ProposalRecord => ({
    batchId: "batch-1",
    leadId: "lead-1",
    taxYear: "2025/26",
    merchantKey: normalizeNarrative("SCREWFIX DIRECT LTD"),
    outcome: "proposed",
    category: "materials",
    confidence: "high",
    reason: "Builders' merchant.",
    matched: null,
    model: "test",
    usage: null,
    proposedAt: "2026-09-17T10:00:00.000Z",
    proposedBy: null,
    ...over,
  });

  it("counts sorted payments by customer-facing category", () => {
    const progress = buildMergedParseProgress(
      [
        {
          files: named("april.pdf", "may.pdf"),
          statuses: [APRIL_WITH_SPEND, MAY_WITH_SPEND],
          proposals: [proposal()],
        },
      ],
      true,
    );

    expect(progress.sorting).toEqual([
      { key: "materials", label: "Materials", payments: 2 },
    ]);
  });

  it("puts missing or unplaceable merchants in Not counting as expenses", () => {
    const progress = buildMergedParseProgress(
      [
        {
          files: named("april.pdf"),
          statuses: [APRIL_WITH_SPEND],
          proposals: [
            proposal({
              outcome: "unplaceable",
              category: null,
              confidence: null,
              reason: "Could not tell.",
            }),
          ],
        },
      ],
      true,
    );

    expect(progress.sorting).toEqual([
      { key: "not_claimed", label: "Not counting as expenses", payments: 1 },
    ]);
  });
  it("counts the spend from BOTH accounts", () => {
    // One submit posts one batch per account, so this is the ordinary
    // multi-account case, not an edge one.
    const progress = buildMergedParseProgress(
      [
        { files: named("halifax-april.pdf"), statuses: [APRIL_WITH_SPEND] },
        {
          files: named("barclays-april.pdf"),
          statuses: [APRIL_SECOND_ACCOUNT],
        },
      ],
      false,
    );

    expect(progress.total).toBe(2);
    expect(progress.read).toBe(2);
    expect(progress.spendLines).toBe(2);
    expect(progress.merchants).toBe(2);
    // Grouping is ready, nothing categorised yet: the state that keeps the
    // screen polling.
    expect(progress.categorised).toBe("queued");
  });

  it("reports NOTHING if those same two accounts are flattened into one batch", () => {
    // ⛔ THIS IS THE REGRESSION GUARD, AND IT ASSERTS A FACT ABOUT THE REAL
    // RECONCILERS RATHER THAN ABOUT OUR CODE. `assessBatchForGrouping` chains
    // every `source: "bank"` member as ONE run, and two accounts overlap in
    // period, so one flattened list can never join. If someone "simplifies"
    // `buildMergedParseProgress` back to a single concatenated pair, the test
    // above starts reporting these zeros instead. The screen would then show
    // zero payments beside two files marked read, render no explanation, and
    // stop polling.
    const flattened = buildParseProgress(
      named("halifax-april.pdf", "barclays-april.pdf"),
      [APRIL_WITH_SPEND, APRIL_SECOND_ACCOUNT],
      false,
    );

    expect(flattened.spendLines).toBe(0);
    expect(flattened.merchants).toBe(0);
    expect(flattened.categorised).toBe("unchained");
  });

  it("does not count the same payment twice when a statement is sent again", () => {
    // The dedupe `loadCaseProposals` applies, applied here too, so the count
    // advertised on this screen is the count the questions screen will ask
    // about rather than one that silently shrinks a screen later.
    const progress = buildMergedParseProgress(
      [
        { files: named("april.pdf"), statuses: [APRIL_WITH_SPEND] },
        { files: named("april-again.pdf"), statuses: [APRIL_WITH_SPEND] },
      ],
      false,
    );

    expect(progress.total).toBe(2);
    expect(progress.spendLines).toBe(1);
    expect(progress.merchants).toBe(1);
  });

  it("names a blocked family once, however many batches blocked it", () => {
    // `BlockedDocumentsNotice` renders one label per entry with no dedupe of its
    // own, so a repeated family would read as "your credit card statements and
    // credit card statements".
    const cardOnly: FileParseStatus[] = [
      {
        kind: "failed",
        source: "credit_card",
        reconCode: "opening_mismatch",
        detail: "x",
      } as unknown as FileParseStatus,
    ];
    const progress = buildMergedParseProgress(
      [
        {
          files: [
            { name: "april.pdf" },
            { name: "visa.pdf", sourceType: "credit_card" },
          ],
          statuses: [APRIL_WITH_SPEND, ...cardOnly],
        },
        {
          files: [
            { name: "may.pdf" },
            { name: "visa-2.pdf", sourceType: "credit_card" },
          ],
          statuses: [MAY_WITH_SPEND, ...cardOnly],
        },
      ],
      false,
    );

    expect(
      progress.blockedFamilies.filter((f) => f.source === "credit_card"),
    ).toHaveLength(1);
  });
});

it("exposes pending source verification as active local work without reupload", () => {
  const p = buildParseProgress(
    [{ name: "Synthetic.pdf" }],
    [{ kind: "source_verification_pending", source: "bank" }],
  );
  expect(p.files[0]).toMatchObject({
    state: "reading",
    validationMode: "source_pending",
  });
  expect(p.files[0].automaticRetryRef).toBeUndefined();
  expect(p.read).toBe(0);
  expect(p.categorised).toBe("pending");
});
