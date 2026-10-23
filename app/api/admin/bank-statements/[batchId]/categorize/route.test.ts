import type { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The gate, both flags, the env reader, the audit writer, the admin lead-row
 * reader, the transport, the persistence layer, the store, the parsed-file and
 * proposal summarisers, and the pure categorise library are all mocked. That's
 * the whole handler's surface — what's left under test is the route's OWN
 * twelve-step ordering and fail-closed contract. Mirrors parse/route.test.ts's
 * mocking approach.
 *
 * NOTE ON @/lib/admin/data vs @/lib/leads/store: the implementation brief named
 * `getLeadStore` for reading the lead's tax year, but `LeadStore` exposes only
 * `save()` — it is the customer capture seam, not an admin reader. This route
 * reads through `fetchById` in @/lib/admin/data, matching every other admin
 * surface (lib/admin/lead-detail.ts), so that module is mocked here instead.
 */
const state = vi.hoisted(() => ({
  gateOk: true,
  categoriseEnabled: true,
  taxonomySignedOff: true,
  apiKey: "sk-ant-test" as string | undefined,
  recorded: true,
}));

const PROFILE = { id: "u-1", email: "gabriel@move37.fun", role: "admin" };

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.gateOk
      ? { ok: true, session: { userId: PROFILE.id, profile: PROFILE } }
      : { ok: false, response: new Response("forbidden", { status: 403 }) },
}));

vi.mock("@/config/expense-categorize", () => ({
  get EXPENSE_CATEGORIZE_ENABLED() {
    return state.categoriseEnabled;
  },
}));

vi.mock("@/config/expense-categories", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/expense-categories")>()),
  get EXPENSE_TAXONOMY_SIGNED_OFF() {
    return state.taxonomySignedOff;
  },
}));

/**
 * HOISTED, not a plain module-scope const. `vi.mock` factories are hoisted above
 * ordinary declarations and run during module-graph evaluation, so a factory closing
 * over a plain `const` hits its temporal dead zone the moment anything in the graph
 * calls the real `readEnv` at import time. Nothing here used to: every config module
 * that reads env at import was mocked in this file. lib/bank-statements/pipeline.ts
 * now also imports `@/config/ai-parse` (for `runParseFile`), which this file does NOT
 * mock, so its real body runs and calls this mock. Same shape as
 * lib/bank-statements/pipeline.test.ts's env mock.
 */
const readEnvMock = vi.hoisted(() =>
  vi.fn((key: string) =>
    key === "ANTHROPIC_API_KEY" ? state.apiKey : undefined,
  ),
);
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => readEnvMock(key),
}));

const logAdminAction = vi.fn(async (_entry: unknown) => state.recorded);
vi.mock("@/lib/ai-testing/prompts", () => ({
  resolveLivePromptVersion: async (kind: string) => ({
    id: kind,
    kind,
    text: "synthetic prompt",
    status: "published",
  }),
}));
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

const fetchById = vi.fn();
vi.mock("@/lib/admin/data", () => ({
  fetchById: (table: string, id: string, select?: string) =>
    fetchById(table, id, select),
}));

const getBatch = vi.fn();
const listBatchIdsForLead = vi.fn();
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({ getBatch, listBatchIdsForLead }),
}));

const getParsedStatementsForBatch = vi.fn();
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: (id: string) => getParsedStatementsForBatch(id),
}));

const summarizeParsedFiles = vi.fn();
const assessBatchForGrouping = vi.fn();
vi.mock("@/lib/bank-statements/parsed-status", () => ({
  summarizeParsedFiles: (paths: unknown, rows: unknown) =>
    summarizeParsedFiles(paths, rows),
  // The batch-grouping verdict — "every file reconciled AND the run joins up" —
  // is a single shared derivation (lib/bank-statements/parsed-status.ts), so it is
  // mocked here exactly like summarizeParsedFiles. Its own gap/overlap behaviour
  // is unit-tested against the real reconcileBankBatch in that module's test; what
  // is under test HERE is which verdict maps to which refusal.
  assessBatchForGrouping: (statuses: unknown) =>
    assessBatchForGrouping(statuses),
}));

const getProposalsForBatch = vi.fn();
const recordProposals = vi.fn();
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: (id: string) => getProposalsForBatch(id),
  recordProposals: (rows: unknown) => recordProposals(rows),
}));

const summarizeProposals = vi.fn();
vi.mock("@/lib/bank-statements/proposal-status", () => ({
  summarizeProposals: (groups: unknown, rows: unknown) =>
    summarizeProposals(groups, rows),
}));

const candidateLinesForVerdict = vi.fn();
vi.mock("@/lib/expense-categorize/candidate-lines", () => ({
  candidateLinesForVerdict: (verdict: unknown, resolveSourceIndex: unknown) =>
    candidateLinesForVerdict(verdict, resolveSourceIndex),
}));

const groupCandidates = vi.fn();
vi.mock("@/lib/expense-categorize/merchant", () => ({
  groupCandidates: (lines: unknown) => groupCandidates(lines),
}));

const categorizeGroups = vi.fn();
vi.mock("@/lib/expense-categorize/categorize", () => ({
  categorizeGroups: (groups: unknown, raw: string) => {
    const result = categorizeGroups(groups, raw);
    if (!result?.ok || result.modelAssignments) return result;
    return {
      ...result,
      modelAssignments: result.value.map(
        (proposal: {
          group: { merchantKey: string };
          outcome: {
            kind: string;
            category?: string;
            confidence?: string;
            reason?: string;
            personalReason?: string | null;
          };
        }) => ({
          merchantKey: proposal.group.merchantKey,
          category:
            proposal.outcome.category ??
            (proposal.outcome.kind === "personal" ? "personal" : "unknown"),
          confidence: proposal.outcome.confidence ?? "low",
          reason: proposal.outcome.reason ?? "",
          personalReason: proposal.outcome.personalReason ?? null,
        }),
      ),
    };
  },
}));

const sendGroupsForCategorize = vi.fn();
vi.mock("@/lib/anthropic/categorize-groups", () => ({
  // A fixed test value distinct from the real CATEGORIZE_MODEL — matches the
  // parse test's PARSE_MODEL convention.
  CATEGORIZE_MODEL: "claude-opus-5-test",
  sendGroupsForCategorize: (input: unknown) => sendGroupsForCategorize(input),
}));

import { POST } from "@/app/api/admin/bank-statements/[batchId]/categorize/route";

/** One batch file, defaulting to a plausible PDF unless overridden. */
function makeFile(path: string, size = 100, type = "application/pdf") {
  return { name: path.split("/").pop() as string, type, size, path };
}

/** POST with a JSON body — the common case for most tests. */
function callPost(
  body: Record<string, unknown> = {},
  batchId = "batch-1",
): Promise<Response> {
  return callPostRaw(JSON.stringify(body), batchId);
}

/** POST with an arbitrary raw body, for the validation tests that need a body
 * shape callPost's signature can't express. */
function callPostRaw(
  body: string | undefined,
  batchId = "batch-1",
): Promise<Response> {
  const req = new Request(
    `http://localhost/api/admin/bank-statements/${batchId}/categorize`,
    { method: "POST", body },
  ) as unknown as NextRequest;
  return POST(req, {
    params: Promise.resolve({ batchId }),
  }) as unknown as Promise<Response>;
}

/** A statement opaque to every mock here — candidateLinesForVerdict/groupCandidates
 * are mocked directly, so nothing ever inspects its shape. */
const RECONCILED_STATEMENT = { sentinel: "reconciled-statement" };

/** A "ready" verdict wrapping one bank chain holding the given statements —
 * the shape every test that needs a groupable batch builds. */
function readyVerdict(statements: unknown[]) {
  return { kind: "ready", chains: [{ source: "bank", statements }] };
}

/**
 * Sentinels distinct from `[]`, mirroring parse/route.test.ts's ROWS_FIXTURE.
 * Asserting the route forwards THESE references (not a fresh array it
 * invented) is what catches an argument swap — e.g.
 * `summarizeProposals([], proposalRows)` — which `[]` as a default would
 * silently let pass.
 */
const PARSED_ROWS_FIXTURE = [{ sentinel: "parsed-rows-fixture" }] as unknown[];
const PROPOSAL_ROWS_FIXTURE = [
  { sentinel: "proposal-rows-fixture" },
] as unknown[];

const GROUP = {
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX DIRECT",
  lines: [],
  totalPence: 1000,
};

/** The normalised lines candidateLinesForVerdict hands to groupCandidates —
 * opaque and distinct-by-reference, since what those two functions actually do
 * with a statement is covered by their own suites. */
const LINES = [
  { date: "2025-06-01", description: "Screwfix", moneyOutPence: 100 },
];

const PROPOSED_PROPOSAL = {
  group: GROUP,
  outcome: {
    kind: "proposed" as const,
    category: "materials" as const,
    confidence: "high" as const,
    reason: "Sells building materials.",
  },
};

const PERSONAL_PROPOSAL = {
  group: GROUP,
  outcome: {
    kind: "personal" as const,
    confidence: "medium" as const,
    reason: "Streaming entertainment subscription.",
  },
};

beforeEach(() => {
  state.gateOk = true;
  state.categoriseEnabled = true;
  state.taxonomySignedOff = true;
  state.apiKey = "sk-ant-test";
  state.recorded = true;

  logAdminAction.mockClear();
  logAdminAction.mockImplementation(async () => state.recorded);
  readEnvMock.mockClear();

  fetchById.mockReset();
  fetchById.mockResolvedValue({ tax_year: "2025/26" });

  getBatch.mockReset();
  getBatch.mockResolvedValue({
    id: "batch-1",
    leadId: "lead-1",
    files: [makeFile("lead-1/batch-1/a.pdf")],
  });

  listBatchIdsForLead.mockReset();
  // Newest-first, and this batch IS the newest — the baseline every test but the
  // superseded ones needs.
  listBatchIdsForLead.mockResolvedValue(["batch-1"]);

  getParsedStatementsForBatch.mockReset();
  getParsedStatementsForBatch.mockResolvedValue(PARSED_ROWS_FIXTURE);

  summarizeParsedFiles.mockReset();
  summarizeParsedFiles.mockReturnValue([
    { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
  ]);

  assessBatchForGrouping.mockReset();
  assessBatchForGrouping.mockReturnValue(readyVerdict([RECONCILED_STATEMENT]));

  getProposalsForBatch.mockReset();
  getProposalsForBatch.mockResolvedValue(PROPOSAL_ROWS_FIXTURE);

  recordProposals.mockReset();
  recordProposals.mockResolvedValue(true);

  summarizeProposals.mockReset();
  summarizeProposals.mockReturnValue({
    proposals: [],
    missingMerchantKeys: [],
    attempted: false,
  });

  candidateLinesForVerdict.mockReset();
  candidateLinesForVerdict.mockReturnValue(LINES);

  groupCandidates.mockReset();
  groupCandidates.mockReturnValue([GROUP]);

  categorizeGroups.mockReset();
  categorizeGroups.mockReturnValue({ ok: true, value: [PROPOSED_PROPOSAL] });

  sendGroupsForCategorize.mockReset();
  sendGroupsForCategorize.mockResolvedValue({
    ok: true,
    text: "raw-text",
    usage: { inputTokens: 1, outputTokens: 1 },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("POST /api/admin/bank-statements/[batchId]/categorize", () => {
  it("404s while EXPENSE_CATEGORIZE_ENABLED is false, before reading anything", async () => {
    // The gate is the thing that makes "no bank data is transmitted" true
    // regardless of how the route is reached.
    state.categoriseEnabled = false;

    const res = await callPost();

    expect(res.status).toBe(404);
    expect(getBatch).not.toHaveBeenCalled();
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("404s while EXPENSE_TAXONOMY_SIGNED_OFF is false", async () => {
    // Proposing against an unsigned taxonomy generates regulated assertions we
    // cannot stand behind. Same rule as app/dashboard/questions/page.tsx.
    state.taxonomySignedOff = false;

    const res = await callPost();

    expect(res.status).toBe(404);
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("403s a non-admin session", async () => {
    state.gateOk = false;

    const res = await callPost();

    expect(res.status).toBe(403);
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("503s not_configured without a key, before reading the batch", async () => {
    // Same contract as the parse route: undefined covers both "never set" and the
    // empty-string secret a non-interactive `wrangler secret put` uploads, because
    // readEnv converts "" to undefined (lib/env.test.ts). Asserted here as well as
    // there because this is a SECOND, separately gated disclosure — the two routes must
    // both refuse, and neither should inherit the other's coverage.
    state.apiKey = undefined;

    const res = await callPost();

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not_configured" });
    expect(getBatch).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("404s not_found for an unknown batch once the key is present", async () => {
    getBatch.mockResolvedValue(null);

    const res = await callPost();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("409s lead_missing_tax_year rather than defaulting to the current year", async () => {
    // A subbie can claim four years back and the UI never shows the year, so a
    // guessed year is an invisible misattribution. NEVER add a fallback.
    fetchById.mockResolvedValue({ tax_year: null });

    const res = await callPost();

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: "lead_missing_tax_year",
    });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("409s batch_incomplete when any file is unreconciled or unparsed", async () => {
    // Grouping money-out is only meaningful over the whole year: a partial set
    // produces a box 20 total quietly missing months, reconciling against
    // nothing that would reveal it.
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [
        makeFile("lead-1/batch-1/a.pdf"),
        makeFile("lead-1/batch-1/b.pdf"),
      ],
    });
    const STATUSES = [
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      { kind: "unparsed" },
    ];
    summarizeParsedFiles.mockReturnValue(STATUSES);
    assessBatchForGrouping.mockReturnValue({
      kind: "incomplete",
      reconciled: 1,
      files: 2,
    });

    const res = await callPost();

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: "batch_incomplete",
      reconciled: 1,
      files: 2,
    });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
    // Fed the shared summariser's own output, not a second derivation — the drift
    // this single verdict exists to prevent.
    expect(assessBatchForGrouping).toHaveBeenCalledWith(STATUSES);
  });

  it("409s batch_unchained when every file reconciled but the batch does not join up", async () => {
    // A MISSING MONTH (April–June plus August–March passes every individual
    // balance gate while silently understating a year of trading) and an OVERLAP
    // (the same statement under two filenames, whose lines groupCandidates counts
    // twice) reach this route as the SAME `unchained` verdict — one under-claims,
    // one over-claims, and neither is safe to group. The two are told apart with
    // real statements where the rule lives, lib/bank-statements/parsed-status.test.ts;
    // what is pinned here is that this route refuses on the verdict rather than
    // re-implementing the weaker per-file half of it.
    assessBatchForGrouping.mockReturnValue({
      kind: "unchained",
      reason: "broken",
    });

    const res = await callPost();

    expect(res.status).toBe(409);
    // No detail in the body: a chain issue quotes a closing balance and carries a
    // discrepancy in pence, and this route's vocabulary is closed-set codes.
    await expect(res.json()).resolves.toEqual({ error: "batch_unchained" });
    expect(candidateLinesForVerdict).not.toHaveBeenCalled();
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("409s batch_period_unreadable — NOT batch_unchained — for a lone statement with no period dates", async () => {
    // The refusal is unchanged (without a period, nothing proves the statement
    // covers the year the return is for), but the CODE is what picks the operator's
    // copy, and "these statements don't join up" was a false lead: one statement
    // has no neighbour, so no join could have failed. Nothing is transmitted
    // either way, which is why this is a messaging fix and not a gate change.
    assessBatchForGrouping.mockReturnValue({
      kind: "unchained",
      reason: "period_unreadable",
    });

    const res = await callPost();

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: "batch_period_unreadable",
    });
    expect(candidateLinesForVerdict).not.toHaveBeenCalled();
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("groups the CHAIN-ORDERED statements the verdict returns, not the raw status list", async () => {
    // reconcileBankBatch sorts by period start, so the verdict's statements read
    // the run in the order it happened. Passing the unsorted flatMap instead
    // would work by accident today and stop being period-ordered the moment a
    // batch's files are uploaded out of order.
    const ORDERED = [{ sentinel: "period-ordered" }];
    assessBatchForGrouping.mockReturnValue(readyVerdict(ORDERED));

    const res = await callPost();

    expect(res.status).toBe(200);
    // No resolver: runCategorize never needs to point a line back at its file.
    expect(candidateLinesForVerdict).toHaveBeenCalledWith(
      readyVerdict(ORDERED),
      undefined,
    );
  });

  it("categorises a batch a newer one supersedes, rather than 409ing it", async () => {
    // This is the first account of every multi-account submit: one submit posts one
    // batch per account, so account 1 always reaches this route with account 2
    // already newest. It used to take a 409 every time, stranding that account's
    // spend as groups nobody could be asked about. `loadCaseProposals` now reads
    // every batch, so the transmission is necessary work rather than waste.
    listBatchIdsForLead.mockResolvedValue(["batch-newer", "batch-1"]);

    const res = await callPost();

    expect(res.status).toBe(200);
    // It reached the transmission rather than merely returning a different refusal.
    expect(sendGroupsForCategorize).toHaveBeenCalled();
  });

  it("never reads the lead's batch list at all", async () => {
    // The position check is gone at the source, not bypassed. Any re-added gate
    // would have to read this list first, so this is what fails if one comes back.
    await callPost();

    expect(listBatchIdsForLead).not.toHaveBeenCalled();
  });

  it("503s read_failed when the parsed_statements read itself fails", async () => {
    // Distinct from "no rows yet". Collapsing them would let a transient blip
    // authorise re-transmitting data that was already stored.
    getParsedStatementsForBatch.mockResolvedValue(null);

    const res = await callPost();

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ error: "read_failed" });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("409s already_categorised without force, and writes a denied audit row", async () => {
    summarizeProposals.mockReturnValue({
      proposals: [],
      missingMerchantKeys: [],
      attempted: true,
    });

    const res = await callPost();

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({ error: "already_categorised" });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "categorise_proposed",
        outcome: "denied",
        subjectId: "lead-1",
        metadata: {
          merchants: 1,
          model: "claude-opus-5-test",
          batchId: "batch-1",
        },
      }),
    );
  });

  it("400s when force is not a strict boolean", async () => {
    // A truthy string silently meaning "yes" turns a typo into a fresh
    // disclosure. The FilingTradingPeriod precedent.
    const res = await callPost({ force: "yes" });

    expect(res.status).toBe(400);
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("does NOT transmit when the audit row cannot be written (503)", async () => {
    // Fail closed: the transmission IS the disclosure and cannot be recalled.
    // Assert the transport spy was never called.
    state.recorded = false;

    const res = await callPost();

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ error: "audit_unavailable" });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("audits BEFORE transmitting", async () => {
    // Assert call ordering, not just that both happened.
    await callPost();

    expect(logAdminAction).toHaveBeenCalledTimes(1);
    expect(sendGroupsForCategorize).toHaveBeenCalledTimes(1);
    expect(logAdminAction.mock.invocationCallOrder[0]).toBeLessThan(
      sendGroupsForCategorize.mock.invocationCallOrder[0],
    );
  });

  it("puts NO merchant key, narrative or amount in the audit metadata", async () => {
    // merchant_key is transcribed customer narrative. Assert the metadata object
    // contains only the group count, the model, and the batch id (a uuid,
    // never a merchantKey/narrative/amount) — toEqual so an extra key fails.
    await callPost();

    const entry = logAdminAction.mock.calls[0][0] as {
      subjectId: unknown;
      metadata: unknown;
    };
    // subjectId must be the lead id itself, never a fallback to batchId — the
    // route proves leadId non-null before this call, so a `?? batchId` here
    // would be dead code masking the real subject.
    expect(entry.subjectId).toBe("lead-1");
    expect(entry.metadata).toEqual({
      merchants: 1,
      model: "claude-opus-5-test",
      batchId: "batch-1",
    });
  });

  it("passes the GROUPED merchants — never the raw reconciled statements — to every collaborator", async () => {
    // The one mistake this file must never make: a route that transmitted the
    // reconciled statements (amounts, balances) instead of the grouped
    // narratives, or a stale/empty group list, would pass every other test
    // here. Pin the exact arguments at each hand-off.
    await callPost();

    expect(fetchById).toHaveBeenCalledWith("leads", "lead-1", "tax_year");
    expect(summarizeParsedFiles).toHaveBeenCalledWith(
      ["lead-1/batch-1/a.pdf"],
      PARSED_ROWS_FIXTURE,
    );
    expect(candidateLinesForVerdict).toHaveBeenCalledWith(
      readyVerdict([RECONCILED_STATEMENT]),
      undefined,
    );
    expect(groupCandidates).toHaveBeenCalledWith(LINES);
    expect(summarizeProposals).toHaveBeenCalledWith(
      [GROUP],
      PROPOSAL_ROWS_FIXTURE,
    );
    expect(sendGroupsForCategorize).toHaveBeenCalledWith({
      groups: [GROUP],
      apiKey: "sk-ant-test",
      costContext: {
        leadId: "lead-1",
        batchId: "batch-1",
        testRunId: undefined,
      },
      promptVersion: expect.objectContaining({ kind: "merchant_category" }),
    });
    expect(categorizeGroups).toHaveBeenCalledWith([GROUP], "raw-text");
  });

  it("re-transmits when force is true, and writes no denied audit row", async () => {
    // force authorises a SECOND irreversible disclosure, so only its
    // rejection path being tested (above) is not enough.
    summarizeProposals.mockReturnValue({
      proposals: [],
      missingMerchantKeys: [],
      attempted: true,
    });

    const res = await callPost({ force: true });

    expect(res.status).toBe(200);
    expect(sendGroupsForCategorize).toHaveBeenCalledTimes(1);
    expect(logAdminAction).not.toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "denied" }),
    );
  });

  it("409s no_money_out when groupCandidates finds nothing, before any transmission", async () => {
    groupCandidates.mockReturnValue([]);

    const res = await callPost();

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({ error: "no_money_out" });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("502s transport_failed when the transport itself fails, and writes a failed audit row with no-narrative metadata", async () => {
    sendGroupsForCategorize.mockResolvedValue({
      ok: false,
      error: "network blip",
    });

    const res = await callPost();

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({ error: "transport_failed" });
    // Two logAdminAction calls: the pre-transmit success row, then this failed one.
    expect(logAdminAction).toHaveBeenCalledTimes(2);
    const failedEntry = logAdminAction.mock.calls[1][0] as {
      outcome: string;
      metadata: unknown;
    };
    expect(failedEntry.outcome).toBe("failed");
    expect(failedEntry.metadata).toEqual({
      merchants: 1,
      model: "claude-opus-5-test",
      batchId: "batch-1",
    });
  });

  it("502s invalid_response when categorizeGroups fails validation, and writes a failed audit row with no-narrative metadata", async () => {
    categorizeGroups.mockReturnValue({
      ok: false,
      error: "response omitted a merchant",
    });

    const res = await callPost();

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({ error: "invalid_response" });
    expect(logAdminAction).toHaveBeenCalledTimes(2);
    const failedEntry = logAdminAction.mock.calls[1][0] as {
      outcome: string;
      metadata: unknown;
    };
    expect(failedEntry.outcome).toBe("failed");
    expect(failedEntry.metadata).toEqual({
      merchants: 1,
      model: "claude-opus-5-test",
      batchId: "batch-1",
    });
  });

  it("reports stored: false when persistence fails after a successful categorise", async () => {
    // False means the work happened — and the narratives WERE transmitted —
    // but nothing persisted. Reporting the outcome without this would be a
    // success claim with no row behind it.
    recordProposals.mockResolvedValue(false);

    const res = await callPost();
    const body = (await res.json()) as { stored: boolean };

    expect(res.status).toBe(200);
    expect(body.stored).toBe(false);
  });

  it("stores one row per merchant and reports the counts", async () => {
    const unplaceable = {
      group: { ...GROUP, merchantKey: "unknown-merchant" },
      outcome: {
        kind: "unplaceable" as const,
        reason: "Not sure what this is.",
      },
    };
    const neverAllowable = {
      group: { ...GROUP, merchantKey: "hmrc-fine" },
      outcome: { kind: "never_allowable" as const, matched: "fine" },
    };
    groupCandidates.mockReturnValue([
      GROUP,
      unplaceable.group,
      neverAllowable.group,
    ]);
    categorizeGroups.mockReturnValue({
      ok: true,
      value: [PROPOSED_PROPOSAL, unplaceable, neverAllowable],
    });

    const res = await callPost();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      batchId: "batch-1",
      merchants: 3,
      proposed: 1,
      personal: 0,
      unplaceable: 1,
      neverAllowable: 1,
      stored: true,
    });
    expect(recordProposals).toHaveBeenCalledTimes(1);
    const rows = recordProposals.mock.calls[0][0] as Record<string, unknown>[];
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      batchId: "batch-1",
      leadId: "lead-1",
      taxYear: "2025/26",
      merchantKey: "screwfix",
      outcome: "proposed",
      category: "materials",
      confidence: "high",
      matched: null,
    });
    expect(rows[1]).toMatchObject({
      outcome: "unplaceable",
      category: null,
      confidence: null,
      matched: null,
    });
    expect(rows[2]).toMatchObject({
      outcome: "never_allowable",
      category: null,
      confidence: null,
      reason: null,
      matched: "fine",
    });
  });

  // --- Additions beyond the brief's twelve tests (see route.test.ts's report) ---

  it("503s lead_read_failed when the lead read throws, and transmits nothing", async () => {
    fetchById.mockRejectedValue(new Error("connection reset"));

    const res = await callPost();

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ error: "lead_read_failed" });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("409s lead_missing_tax_year when the batch has no lead, without calling fetchById", async () => {
    // Distinct from the row-exists-but-tax_year-is-null case above: a batch with
    // no lead cannot have a tax year, so it takes the same refusal rather than a
    // separate code, and must never look the lead up with a null id.
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: null,
      files: [makeFile("lead-1/batch-1/a.pdf")],
    });

    const res = await callPost();

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: "lead_missing_tax_year",
    });
    expect(fetchById).not.toHaveBeenCalled();
  });

  it("503s proposals_read_failed when the categorize_proposals read itself fails", async () => {
    // Same null-vs-[] contract as getParsedStatementsForBatch. Required for
    // correctness (not named in the brief): without this, a transient read
    // failure here would either crash summarizeProposals or be mistaken for
    // "never attempted" and authorise a fresh transmission.
    getProposalsForBatch.mockResolvedValue(null);

    const res = await callPost();

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({
      error: "proposals_read_failed",
    });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("counts and stores a personal outcome", async () => {
    categorizeGroups.mockReturnValue({ ok: true, value: [PERSONAL_PROPOSAL] });

    const res = await callPost();
    const report = await res.json();

    expect(res.status).toBe(200);
    expect(report.personal).toBe(1);
    expect(report.proposed).toBe(0);
    expect(report.neverAllowable).toBe(0);
  });

  it("stores a personal row with its confidence and no deny-list entry", async () => {
    categorizeGroups.mockReturnValue({ ok: true, value: [PERSONAL_PROPOSAL] });

    await callPost();

    // `matched` belongs to never_allowable alone: a personal outcome is the
    // classifier's reading that the CUSTOMER confirms, not a rule that fired.
    // `category` is null because `personal` is deliberately not an
    // ExpenseCategoryId — nothing here may resolve to a claimable category.
    expect(recordProposals).toHaveBeenCalledWith([
      expect.objectContaining({
        merchantKey: "screwfix",
        outcome: "personal",
        category: null,
        confidence: "medium",
        reason: "Streaming entertainment subscription.",
        matched: null,
      }),
    ]);
  });
});
