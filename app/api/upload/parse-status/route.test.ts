vi.mock("@/lib/upload/automatic-document-retry", () => ({
  loadAutomaticRetryPaths: vi.fn(async () => new Set<string>()),
}));
vi.mock("@/lib/bank-statements/customer-processing", () => ({
  readCustomerProcessing: async () => ({
    retries: [],
    readingIndices: [],
    live: false,
    attemptCount: 0,
    sortingActive: false,
    queueState: null,
  }),
  statusesWithRequestedRetries: (statuses: unknown) => statuses,
}));
vi.mock("@/lib/bank-statements/pipeline-queue", () => ({
  readPipelinePauses: vi.fn(async () => []),
}));
vi.mock("@/lib/pipeline/processing-hold", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/pipeline/processing-hold")>()),
  listActiveProcessingHoldsForLead: vi.fn(async () => []),
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

const queueGate = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/config/auto-pipeline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/auto-pipeline")>()),
  isDurableStatementQueueEnabled: () => queueGate.enabled,
}));

vi.mock("@/lib/cis-documents/store", () => ({ getCisDocumentStore: vi.fn() }));
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: vi.fn(),
}));
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: vi.fn(),
}));
vi.mock("@/lib/bank-statements/pipeline-resume", () => ({
  resumeBatch: vi.fn(),
}));
// Proposal completion stays real, including complete versus partial reuse.
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: vi.fn(),
}));
vi.mock("@/lib/upload/cis-arrival", () => ({ loadCisArrival: vi.fn() }));

import { loadAutomaticRetryPaths } from "@/lib/upload/automatic-document-retry";

const retryPaths = vi.mocked(loadAutomaticRetryPaths);

import { holdReference } from "@/lib/bank-statements/hold-reference";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { readPipelinePauses } from "@/lib/bank-statements/pipeline-queue";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { listActiveProcessingHoldsForLead } from "@/lib/pipeline/processing-hold";
import { parseBankStatementResponse } from "@/lib/statement-parse/bank-statement";
import { loadCisArrival } from "@/lib/upload/cis-arrival";
import { documentRemovalReference } from "@/lib/upload/document-removal-reference";
import { POST } from "./route";

const mockCis = vi.mocked(getCisDocumentStore);
const mockBank = vi.mocked(getBankStatementStore);
const mockParsed = vi.mocked(getParsedStatementsForBatch);
const mockPauses = vi.mocked(readPipelinePauses);
const mockResume = vi.mocked(resumeBatch);
const mockHolds = vi.mocked(listActiveProcessingHoldsForLead);
const mockProposals = vi.mocked(getProposalsForBatch);
const mockCisArrival = vi.mocked(loadCisArrival);

const TOKEN = "tok_abcdefghijklmnop";
const LEAD = "66666666-6666-6666-6666-666666666666";
const NEWEST = "77777777-7777-7777-7777-777777777777";
const OLDER = "88888888-8888-8888-8888-888888888888";

const post = (body: unknown) =>
  POST(
    new Request("https://quibo.co.uk/api/upload/parse-status", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

it("keeps status polling read-only when Queue recovery owns stalled work", async () => {
  queueGate.enabled = true;
  try {
    cisStore(LEAD);
    mockBank.mockReturnValue({
      listBatchIdsForLead: vi.fn().mockResolvedValue([NEWEST]),
      getBatch: vi.fn().mockResolvedValue(defaultBatch),
    } as unknown as ReturnType<typeof getBankStatementStore>);
    mockParsed.mockResolvedValue([]);
    mockProposals.mockResolvedValue([]);
    const response = await post({ token: TOKEN });
    expect(response.status).toBe(200);
    expect(mockResume).not.toHaveBeenCalled();
  } finally {
    queueGate.enabled = false;
  }
});

const cisStore = (leadId: string | null) =>
  mockCis.mockReturnValue({
    findLeadForUnexpiredToken: vi.fn().mockResolvedValue(leadId),
  } as unknown as ReturnType<typeof getCisDocumentStore>);

const defaultBatch = {
  id: NEWEST,
  leadId: LEAD,
  uploadedAt: "2026-09-09T10:00:00.000Z",
  files: [{ name: "march.pdf", path: `${NEWEST}/march.pdf` }],
};

it("projects an active hold for identical reuploaded bytes without exposing evidence", async () => {
  const fingerprint = "a".repeat(64);
  mockHolds.mockResolvedValueOnce([
    { document_id: "old-document", family: "bank", sha256: fingerprint },
  ]);
  cisStore(LEAD);
  bankStore({
    batch: {
      ...defaultBatch,
      files: [{ ...defaultBatch.files[0], id: NEWEST, sha256: fingerprint }],
    },
  });
  mockParsed.mockResolvedValue([]);
  mockProposals.mockResolvedValue([]);
  const response = await post({ token: TOKEN });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.progress.files[0].state).toBe("needs_review");
  expect(JSON.stringify(body)).not.toContain(fingerprint);
  expect(JSON.stringify(body)).not.toContain("old-document");
});

it("does not show a stale queue-pause banner when its only file needs review", async () => {
  const fingerprint = "a".repeat(64);
  mockHolds.mockResolvedValueOnce([
    { document_id: NEWEST, family: "bank", sha256: fingerprint },
  ]);
  mockPauses.mockResolvedValueOnce([{ batchId: NEWEST, retryAt: null }]);
  bankStore({
    batch: {
      ...defaultBatch,
      files: [{ ...defaultBatch.files[0], id: NEWEST, sha256: fingerprint }],
    },
  });
  const body = await (await post({ token: TOKEN })).json();
  expect(body.progress.files[0].state).toBe("needs_review");
  expect(body.progress.processingPauses).toBeUndefined();
});

it("keeps the queue-pause banner for a file that is still waiting", async () => {
  mockPauses.mockResolvedValueOnce([{ batchId: NEWEST, retryAt: null }]);
  const body = await (await post({ token: TOKEN })).json();
  expect(body.progress.files[0]).toMatchObject({
    state: "waiting",
    processingPaused: true,
  });
  expect(body.progress.processingPauses).toEqual([{ retryAt: null }]);
});

/** A distinct batch for a given id, so a multi-batch test can tell which one a
 * projected file came from. */
const batchOf = (id: string, fileName: string) => ({
  id,
  leadId: LEAD,
  uploadedAt: "2026-09-09T10:00:00.000Z",
  files: [{ name: fileName, path: `${id}/${fileName}` }],
});

const bankStore = (
  opts: {
    ids?: string[] | null;
    batch?: unknown;
    getBatch?: ReturnType<typeof vi.fn>;
  } = {},
) =>
  mockBank.mockReturnValue({
    // ⚠️ DEFAULT IS [NEWEST] ONLY, not [NEWEST, OLDER] (16 Sep 2026). The route
    // now reads EVERY batch a lead has, so a two-id default here would make
    // every existing single-batch test silently see two files where it
    // asserts one. A test that actually wants several batches passes `ids`
    // explicitly, along with a `getBatch` that returns a DISTINCT batch per id
    // (see `batchOf` above) — the shared `defaultBatch` below answers the
    // same row for any id, which is what makes it safe as the one-batch
    // default and wrong for anything multi-batch.
    listBatchIdsForLead: vi
      .fn()
      .mockResolvedValue(opts.ids === undefined ? [NEWEST] : opts.ids),
    getBatch:
      opts.getBatch ??
      vi
        .fn()
        .mockResolvedValue(
          opts.batch === undefined ? defaultBatch : opts.batch,
        ),
  } as unknown as ReturnType<typeof getBankStatementStore>);

beforeEach(() => {
  vi.clearAllMocks();
  mockPauses.mockResolvedValue([]);
  cisStore(LEAD);
  bankStore();
  mockParsed.mockResolvedValue([]);
  mockResume.mockResolvedValue({ kind: "idle", reason: "too_soon" });
  mockProposals.mockResolvedValue([]);
  // No CIS statements by default, so every case above this addition keeps meaning
  // exactly what it did: "nothing uploaded" stays nothing uploaded.
  mockCisArrival.mockResolvedValue(null);
});

describe("POST /api/upload/parse-status", () => {
  it("reports the per-file state of a lead with one batch", async () => {
    const res = await post({ token: TOKEN });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      progress: {
        // `family` crosses too, added 15 Sep 2026 so the client can GROUP the
        // list by document type instead of inferring it from a filename. This
        // assertion stays exact rather than becoming a subset match: it is the
        // privacy boundary, so a new key appearing here must be a conscious act
        // rather than something a loosened test absorbs. It carries no new
        // information (the batch already knew each file's `sourceType`). Its
        // only locator is one opaque token-scoped reference, never a batch id,
        // path, recon code, figure or `detail`.
        files: [
          {
            name: "march.pdf",
            fileRef: holdReference(TOKEN, NEWEST, 0),
            openRef: holdReference(TOKEN, NEWEST, 0),
            removeRef: documentRemovalReference(
              TOKEN,
              NEWEST,
              `${NEWEST}/march.pdf`,
            ),
            state: "waiting",
            reason: null,
            family: "bank",
          },
        ],
        read: 0,
        total: 1,
        spendLines: 0,
        merchants: 0,
        sorting: [],
        // One file still unparsed, so grouping cannot be ready and categorising
        // cannot have started.
        categorised: "pending",
        // Nothing chained yet either way — nothing to name as blocked.
        blockedFamilies: [],
        // No CIS statements in this fixture, so the screen draws no CIS section.
        cis: null,
        restarted: false,
        reviewComplete: false,
        uploads: [
          {
            files: [
              {
                name: "march.pdf",
                fileRef: holdReference(TOKEN, NEWEST, 0),
                openRef: holdReference(TOKEN, NEWEST, 0),
                removeRef: documentRemovalReference(
                  TOKEN,
                  NEWEST,
                  `${NEWEST}/march.pdf`,
                ),
                state: "waiting",
                reason: null,
                family: "bank",
              },
            ],
            receivedAt: "2026-09-09T10:00:00.000Z",
            sortingState: "pending",
          },
        ],
      },
    });
  });

  it("lists the files from every batch, newest first", async () => {
    // One submit posts one batch per bank account, so a subbie whose questions
    // cover two accounts must see both being read here, in the same
    // newest-first order `listBatchIdsForLead` returns.
    const getBatch = vi.fn((id: string) =>
      Promise.resolve(
        id === NEWEST
          ? batchOf(NEWEST, "halifax-june.pdf")
          : batchOf(OLDER, "barclays-june.pdf"),
      ),
    );
    bankStore({ ids: [NEWEST, OLDER], getBatch });

    const body = (await (await post({ token: TOKEN })).json()) as {
      progress: { files: { name: string }[]; total: number };
    };

    expect(body.progress.files.map((f) => f.name)).toEqual([
      "halifax-june.pdf",
      "barclays-june.pdf",
    ]);
    expect(body.progress.total).toBe(2);
    expect(getBatch).toHaveBeenCalledWith(NEWEST);
    expect(getBatch).toHaveBeenCalledWith(OLDER);
  });

  it("asks the pipeline to resume every batch being watched", async () => {
    bankStore({ ids: [NEWEST, OLDER] });

    await post({ token: TOKEN });

    expect(mockResume).toHaveBeenCalledWith(NEWEST);
    expect(mockResume).toHaveBeenCalledWith(OLDER);
  });

  it("restarted is true when ANY batch's resume actually dispatched, not only the last one checked", async () => {
    bankStore({ ids: [NEWEST, OLDER] });
    mockResume.mockImplementation((id: string) =>
      Promise.resolve(
        id === NEWEST
          ? { kind: "dispatched", hop: 1 }
          : { kind: "idle", reason: "too_soon" },
      ),
    );

    const body = (await (await post({ token: TOKEN })).json()) as {
      progress: { restarted: boolean };
    };

    expect(body.progress.restarted).toBe(true);
  });

  it("answers progress null when an OLDER batch's read fails, even though the newest one succeeded", async () => {
    // Pins Ruling B4: skipping the bad batch and reporting the newest one alone
    // would be a SHORT list, which is the same lie as a zeroed one.
    const getBatch = vi.fn((id: string) =>
      Promise.resolve(id === NEWEST ? defaultBatch : null),
    );
    bankStore({ ids: [NEWEST, OLDER], getBatch });

    await expect((await post({ token: TOKEN })).json()).resolves.toEqual({
      ok: true,
      progress: null,
    });
  });

  it("answers progress null when an OLDER batch's PARSE STATE cannot be read", async () => {
    // Ruling B4 names both per-batch reads, and the `getBatch` case above leaves
    // this one unguarded: an implementation that skipped a batch whose parsed
    // rows were unreadable, while still refusing one whose row was, would pass
    // that test and silently shorten the list here.
    bankStore({ ids: [NEWEST, OLDER] });
    mockParsed.mockImplementation((id: string) =>
      Promise.resolve(id === NEWEST ? [] : null),
    );

    await expect((await post({ token: TOKEN })).json()).resolves.toEqual({
      ok: true,
      progress: null,
    });
  });

  it("says it restarted the batch only when a hop was actually dispatched", async () => {
    mockResume.mockResolvedValue({ kind: "dispatched", hop: 5 });

    const body = (await (await post({ token: TOKEN })).json()) as {
      progress: { restarted: boolean };
    };

    expect(body.progress.restarted).toBe(true);
  });

  it("claims no restart when the resume was blocked at the ceiling", async () => {
    // Nothing automatic is coming, so "we've picked it back up" would be false. Ops
    // has been alerted by resumeBatch; the screen shows the files as they are.
    mockResume.mockResolvedValue({ kind: "blocked", reason: "hop_ceiling" });

    const body = (await (await post({ token: TOKEN })).json()) as {
      progress: { restarted: boolean };
    };

    expect(body.progress.restarted).toBe(false);
  });

  it("claims no restart when the transport is not configured", async () => {
    mockResume.mockResolvedValue({ kind: "idle", reason: "not_configured" });

    const body = (await (await post({ token: TOKEN })).json()) as {
      progress: { restarted: boolean };
    };

    expect(body.progress.restarted).toBe(false);
  });

  it("answers an unknown token exactly as a lead with no batches", async () => {
    cisStore(null);
    const unknown = await (await post({ token: TOKEN })).json();

    cisStore(LEAD);
    bankStore({ ids: [] });
    const noBatches = await (await post({ token: TOKEN })).json();

    expect(unknown).toEqual({ ok: true, progress: null });
    expect(noBatches).toEqual(unknown);
  });

  it("never resumes anything for a token it will not vouch for", async () => {
    cisStore(null);

    await post({ token: TOKEN });

    expect(mockResume).not.toHaveBeenCalled();
  });

  it("answers progress null when the batch list could not be read", async () => {
    bankStore({ ids: null });

    await expect((await post({ token: TOKEN })).json()).resolves.toEqual({
      ok: true,
      progress: null,
    });
  });

  it("answers progress null when the parse state cannot be read", async () => {
    // NEVER zeros. A zeroed list would tell someone whose statements were read that
    // nothing has happened.
    mockParsed.mockResolvedValue(null);

    await expect((await post({ token: TOKEN })).json()).resolves.toEqual({
      ok: true,
      progress: null,
    });
  });

  it("answers progress null when the batch itself cannot be read", async () => {
    bankStore({ batch: null });

    await expect((await post({ token: TOKEN })).json()).resolves.toEqual({
      ok: true,
      progress: null,
    });
  });

  it("answers progress null for a body with no usable token", async () => {
    // No distinct refusal for a missing or malformed token: Task 8 removed the
    // leadId fallback this route used to accept, so there is no longer a
    // second credential shape to fall back to or to 400 against. Every one of
    // these now answers exactly like an unknown token.
    for (const body of [{}, { token: "" }, { token: "   " }, { token: 7 }]) {
      const res = await post(body);
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({ ok: true, progress: null });
    }
    expect(mockResume).not.toHaveBeenCalled();
  });

  it("refuses a bare lead id", async () => {
    // A lead id is not a credential. It used to survive in sessionStorage,
    // which is how a previous session stayed readable with no token in the
    // URL; the refusal must be indistinguishable from any other missing or
    // unknown token, never a distinct shape, status or message.
    const res = await post({ leadId: LEAD });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, progress: null });
    expect(mockResume).not.toHaveBeenCalled();
  });

  describe("the categorise stage", () => {
    it.each([
      { count: 1, state: "queued", complete: false },
      { count: 2, state: "done", complete: true },
    ])(
      "reports $state when $count of two remaining merchants have reused categories",
      async ({ count, state, complete }) => {
        const parsed = parseBankStatementResponse(
          JSON.stringify({
            statementCurrency: "GBP",
            accountLabel: "Bank",
            accountNumberLast4: "1234",
            periodStart: "2025-04-01",
            periodEnd: "2025-04-30",
            openingBalance: "100.00",
            closingBalance: "90.00",
            transactions: [
              {
                date: "2025-04-10",
                description: "Screwfix",
                moneyIn: null,
                moneyOut: "5.00",
              },
              {
                date: "2025-04-11",
                description: "Shell",
                moneyIn: null,
                moneyOut: "5.00",
              },
            ],
            unreadable: [],
          }),
        );
        if (!parsed.ok) throw new Error("Bad fixture");
        mockParsed.mockResolvedValue([
          {
            batchId: NEWEST,
            leadId: LEAD,
            filePath: `${NEWEST}/march.pdf`,
            outcome: "reconciled",
            reconCode: null,
            sourceType: "bank",
            detail: null,
            parsed: parsed.value,
            model: "original",
            usage: null,
            parsedAt: "2026-10-01",
          },
        ]);
        mockProposals.mockResolvedValue(
          ["screwfix", "shell"].slice(0, count).map((merchantKey) => ({
            batchId: NEWEST,
            leadId: LEAD,
            taxYear: "2025/26",
            merchantKey,
            outcome: "proposed",
            category: "tools_and_equipment",
            confidence: "high",
            reason: "Tools.",
            matched: null,
            model: "original",
            usage: null,
            proposedAt: "2026-10-01",
            proposedBy: null,
            reusedFromProposalId: "original-proposal",
          })),
        );
        mockCisArrival.mockResolvedValue({
          files: [{ name: "cis.pdf", state: "reconciled" }],
          receivedAt: "2026-10-01",
        });
        const body = await (await post({ token: TOKEN })).json();
        expect(body.progress.categorised).toBe(state);
        expect(body.progress.reviewComplete).toBe(complete);
      },
    );

    it("waits for unread statements even when a proposal row exists", async () => {
      mockProposals.mockResolvedValue([
        { batchId: NEWEST },
      ] as unknown as Awaited<ReturnType<typeof getProposalsForBatch>>);

      const body = (await (await post({ token: TOKEN })).json()) as {
        progress: { categorised: string };
      };

      expect(body.progress.categorised).toBe("pending");
    });

    it("keeps unread statements pending when the proposal table cannot be read", async () => {
      mockProposals.mockResolvedValue(null);

      const body = (await (await post({ token: TOKEN })).json()) as {
        progress: { categorised: string };
      };

      expect(body.progress.categorised).toBe("pending");
    });

    it("still reports the per-file list when only the proposals fail", async () => {
      // ⚠️ IT DEGRADES TO NO LINE, NEVER TO NO PROGRESS. The parse list is the point
      // of this screen and is entirely trustworthy when a different table is down.
      mockProposals.mockResolvedValue(null);

      const body = (await (await post({ token: TOKEN })).json()) as {
        progress: { files: unknown[] } | null;
      };

      expect(body.progress?.files).toEqual([
        {
          name: "march.pdf",
          fileRef: holdReference(TOKEN, NEWEST, 0),
          openRef: holdReference(TOKEN, NEWEST, 0),
          removeRef: documentRemovalReference(
            TOKEN,
            NEWEST,
            `${NEWEST}/march.pdf`,
          ),
          state: "waiting",
          reason: null,
          family: "bank",
        },
      ]);
    });

    it("waits for unread statements in every batch despite proposals", async () => {
      // A POSITIVE CONTROL ONLY, and named as one. Both batches answer the same
      // non-empty rows (the mock is shared), so it survives a newest-only, a
      // last-wins and an OR implementation alike and pins none of them. The AND
      // is pinned by the next test, which is built to fail against exactly those.
      bankStore({ ids: [NEWEST, OLDER] });
      mockProposals.mockResolvedValue([
        { batchId: NEWEST },
      ] as unknown as Awaited<ReturnType<typeof getProposalsForBatch>>);

      const body = (await (await post({ token: TOKEN })).json()) as {
        progress: { categorised: string };
      };

      expect(body.progress.categorised).toBe("pending");
    });

    it("is not done while one account of several is still awaiting categorisation", async () => {
      // Deliberately the NEWEST batch (read FIRST) that has NO proposal and the
      // OLDER one (read LAST) that has one — a wrong implementation that only
      // remembers the LAST batch checked, rather than ANDing across all of
      // them, would report "done" here.
      bankStore({ ids: [NEWEST, OLDER] });
      mockProposals.mockImplementation((batchId: string) =>
        Promise.resolve(
          batchId === OLDER
            ? ([{ batchId: OLDER }] as unknown as Awaited<
                ReturnType<typeof getProposalsForBatch>
              >)
            : [],
        ),
      );

      const body = (await (await post({ token: TOKEN })).json()) as {
        progress: { categorised: string };
      };

      expect(body.progress.categorised).not.toBe("done");
    });

    it("keeps unread batches pending when a proposal read fails", async () => {
      // The screen claims the payments have been sorted; one unreadable account
      // makes that claim unsafe to make at all — null, never a stale boolean.
      bankStore({ ids: [NEWEST, OLDER] });
      mockProposals.mockImplementation((batchId: string) =>
        Promise.resolve(
          batchId === NEWEST
            ? ([{ batchId: NEWEST }] as unknown as Awaited<
                ReturnType<typeof getProposalsForBatch>
              >)
            : null,
        ),
      );

      const body = (await (await post({ token: TOKEN })).json()) as {
        progress: { categorised: string };
      };

      expect(body.progress.categorised).toBe("pending");
    });
  });

  it("refuses a body that is not JSON", async () => {
    // Unparseable JSON is a client error, not a credential claim: it cannot
    // distinguish any lead from any other, so folding it into the
    // non-enumerating 200 would only hide a client sending garbage on a route
    // the browser polls every 4 seconds.
    const res = await POST(
      new Request("https://quibo.co.uk/api/upload/parse-status", {
        method: "POST",
        body: "{",
      }),
    );

    expect(res.status).toBe(400);
  });

  it("never reads a lead id from the request body", async () => {
    // The lead is resolved server-side from the token alone; the route's body
    // type no longer even has a `leadId` field, so a stray one alongside a
    // valid token must be silently ignored rather than acted on.
    const findLead = vi.fn().mockResolvedValue(LEAD);
    mockCis.mockReturnValue({
      findLeadForUnexpiredToken: findLead,
    } as unknown as ReturnType<typeof getCisDocumentStore>);

    await post({ token: TOKEN, leadId: "attacker-chosen" });

    expect(findLead).toHaveBeenCalledWith(TOKEN);
    const store = mockBank.mock.results[0]?.value as {
      listBatchIdsForLead: ReturnType<typeof vi.fn>;
    };
    expect(store.listBatchIdsForLead).toHaveBeenCalledWith(LEAD);
    expect(store.listBatchIdsForLead).not.toHaveBeenCalledWith(
      "attacker-chosen",
    );
  });

  it("never returns a storage path, a recon code or an operator detail", async () => {
    mockParsed.mockResolvedValue([
      {
        batchId: NEWEST,
        leadId: LEAD,
        filePath: `${NEWEST}/march.pdf`,
        outcome: "failed",
        sourceType: "bank",
        reconCode: "closing_mismatch",
        detail: "closing 918342 vs 918000",
        parsed: null,
        model: "m",
        usage: null,
        parsedAt: "2026-09-09T11:00:00.000Z",
      },
    ] as never);

    const text = await (await post({ token: TOKEN })).text();

    expect(text).not.toContain(NEWEST);
    expect(text).not.toContain("closing_mismatch");
    expect(text).not.toContain("918342");
  });

  describe("the CIS half", () => {
    const ARRIVED = {
      files: [
        { name: "cis-april.pdf", path: `${LEAD}/tok_secret/cis-april.pdf` },
      ],
      receivedAt: "2026-09-10T09:00:00.000Z",
    };

    it("reports CIS statements for a lead with no bank batch at all", async () => {
      // The whole point: a subbie who has sent only their CIS statements used to get
      // `progress: null` and a screen that said nothing.
      bankStore({ ids: [] });
      mockCisArrival.mockResolvedValue(ARRIVED);

      const body = await (await post({ token: TOKEN })).json();

      expect(body.progress.cis).toEqual({
        files: [{ name: "cis-april.pdf" }],
        receivedAt: "2026-09-10T09:00:00.000Z",
      });
      // Nothing invented about the half that genuinely has nothing in it.
      expect(body.progress.files).toEqual([]);
      expect(body.progress.restarted).toBe(false);
    });

    it("reports CIS beside the bank statements when both exist", async () => {
      mockCisArrival.mockResolvedValue(ARRIVED);

      const body = await (await post({ token: TOKEN })).json();

      expect(body.progress.cis.files).toEqual([{ name: "cis-april.pdf" }]);
      expect(body.progress.files).toHaveLength(1);
    });

    it("still reports CIS when the bank half cannot be read", async () => {
      // Three separate failures of the bank half, each of which used to take the
      // whole response down to null. The CIS arrival is not in doubt in any of them.
      mockCisArrival.mockResolvedValue(ARRIVED);

      bankStore({ ids: null });
      const listFailed = await (await post({ token: TOKEN })).json();

      bankStore({ batch: null });
      const batchFailed = await (await post({ token: TOKEN })).json();

      bankStore();
      mockParsed.mockResolvedValue(null);
      const parseFailed = await (await post({ token: TOKEN })).json();

      for (const body of [listFailed, batchFailed, parseFailed]) {
        expect(body.progress.cis.receivedAt).toBe("2026-09-10T09:00:00.000Z");
        expect(body.progress.files).toEqual([]);
      }
    });

    it("answers null when neither half has anything", async () => {
      bankStore({ ids: [] });

      await expect((await post({ token: TOKEN })).json()).resolves.toEqual({
        ok: true,
        progress: null,
      });
    });

    it("never looks for CIS under a token it will not vouch for", async () => {
      // The no-enumeration contract: an unknown token resolves no lead, so nothing
      // about any lead's documents may be read on its behalf.
      cisStore(null);

      const body = await (await post({ token: TOKEN })).json();

      expect(mockCisArrival).not.toHaveBeenCalled();
      expect(body).toEqual({ ok: true, progress: null });
    });

    it("never returns the storage path or the upload token", async () => {
      bankStore({ ids: [] });
      mockCisArrival.mockResolvedValue(ARRIVED);

      const text = await (await post({ token: TOKEN })).text();

      expect(text).toContain("cis-april.pdf");
      expect(text).not.toContain("tok_secret");
      expect(text).not.toContain("path");
    });
  });
});

const sessionState = vi.hoisted(() => ({
  email: "owner@example.com",
  allowed: true,
}));
vi.mock("@/config/customer-dashboard", () => ({
  CUSTOMER_DASHBOARD_ENABLED: true,
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () => ({
    status: "ok",
    profile: { id: "profile-1", email: sessionState.email },
  }),
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () =>
    sessionState.allowed
      ? [{ leadId: "66666666-6666-6666-6666-666666666666" }]
      : [],
}));
it("shows the same processing files for a verified account without an upload token", async () => {
  const response = await post({ ownership: { kind: "session", leadId: LEAD } });
  const body = await response.json();
  expect(
    body.progress.files.map((file: { name: string }) => file.name),
  ).toEqual(["march.pdf"]);
  expect(body.progress.files[0].openRef).toBe(holdReference(LEAD, NEWEST, 0));
  expect(mockCis().findLeadForUnexpiredToken).not.toHaveBeenCalled();
});
it("does not expose progress for another account's case", async () => {
  const response = await post({
    ownership: { kind: "session", leadId: "foreign" },
  });
  expect(await response.json()).toEqual({ ok: true, progress: null });
  expect(mockBank().listBatchIdsForLead).not.toHaveBeenCalled();
});

it("keeps a first failed document in Retrying state with an opaque action reference", async () => {
  cisStore(LEAD);
  bankStore();
  mockParsed.mockResolvedValue([
    {
      sourceType: "bank",
      filePath: defaultBatch.files[0].path,
      outcome: "failed",
      reconCode: "transport_failed",
      parsed: null,
      parsedAt: "2026-10-20T12:00:00Z",
    },
  ] as never);
  retryPaths.mockResolvedValueOnce(new Set([defaultBatch.files[0].path]));
  const response = await post({ token: TOKEN });
  const result = await response.json();
  expect(result.progress.files[0]).toMatchObject({
    state: "waiting",
    automaticRetryRef: documentRemovalReference(
      TOKEN,
      LEAD,
      defaultBatch.files[0].path,
    ),
  });
  expect(result.progress.files[0].reason).toBeNull();
  expect(JSON.stringify(result)).not.toContain(defaultBatch.files[0].path);
});
