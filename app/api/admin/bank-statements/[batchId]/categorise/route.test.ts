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

vi.mock("@/config/expense-categorise", () => ({
  get EXPENSE_CATEGORISE_ENABLED() {
    return state.categoriseEnabled;
  },
}));

vi.mock("@/config/expense-categories", () => ({
  get EXPENSE_TAXONOMY_SIGNED_OFF() {
    return state.taxonomySignedOff;
  },
}));

const readEnvMock = vi.fn((key: string) =>
  key === "ANTHROPIC_API_KEY" ? state.apiKey : undefined,
);
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => readEnvMock(key),
}));

const logAdminAction = vi.fn(async (_entry: unknown) => state.recorded);
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

const fetchById = vi.fn();
vi.mock("@/lib/admin/data", () => ({
  fetchById: (table: string, id: string, select?: string) =>
    fetchById(table, id, select),
}));

const getBatch = vi.fn();
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({ getBatch }),
}));

const getParsedStatementsForBatch = vi.fn();
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: (id: string) => getParsedStatementsForBatch(id),
}));

const summariseParsedFiles = vi.fn();
vi.mock("@/lib/bank-statements/parsed-status", () => ({
  summariseParsedFiles: (paths: unknown, rows: unknown) =>
    summariseParsedFiles(paths, rows),
}));

const getProposalsForBatch = vi.fn();
const recordProposals = vi.fn();
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: (id: string) => getProposalsForBatch(id),
  recordProposals: (rows: unknown) => recordProposals(rows),
}));

const summariseProposals = vi.fn();
vi.mock("@/lib/bank-statements/proposal-status", () => ({
  summariseProposals: (groups: unknown, rows: unknown) =>
    summariseProposals(groups, rows),
}));

const groupMoneyOut = vi.fn();
vi.mock("@/lib/expense-categorise/merchant", () => ({
  groupMoneyOut: (statements: unknown) => groupMoneyOut(statements),
}));

const categoriseGroups = vi.fn();
vi.mock("@/lib/expense-categorise/categorise", () => ({
  categoriseGroups: (groups: unknown, raw: string) =>
    categoriseGroups(groups, raw),
}));

const sendGroupsForCategorise = vi.fn();
vi.mock("@/lib/anthropic/categorise-groups", () => ({
  // A fixed test value distinct from the real CATEGORISE_MODEL — matches the
  // parse test's PARSE_MODEL convention.
  CATEGORISE_MODEL: "claude-opus-5-test",
  sendGroupsForCategorise: (input: unknown) => sendGroupsForCategorise(input),
}));

import { POST } from "@/app/api/admin/bank-statements/[batchId]/categorise/route";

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
    `http://localhost/api/admin/bank-statements/${batchId}/categorise`,
    { method: "POST", body },
  ) as unknown as NextRequest;
  return POST(req, {
    params: Promise.resolve({ batchId }),
  }) as unknown as Promise<Response>;
}

/** A statement opaque to every mock here — groupMoneyOut is mocked directly,
 * so nothing ever inspects its shape. */
const RECONCILED_STATEMENT = { sentinel: "reconciled-statement" };

const GROUP = {
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX DIRECT",
  lines: [],
  totalPence: 1000,
};

const PROPOSED_PROPOSAL = {
  group: GROUP,
  outcome: {
    kind: "proposed" as const,
    category: "materials" as const,
    confidence: "high" as const,
    reason: "Sells building materials.",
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

  getParsedStatementsForBatch.mockReset();
  getParsedStatementsForBatch.mockResolvedValue([]);

  summariseParsedFiles.mockReset();
  summariseParsedFiles.mockReturnValue([
    { kind: "reconciled", statement: RECONCILED_STATEMENT },
  ]);

  getProposalsForBatch.mockReset();
  getProposalsForBatch.mockResolvedValue([]);

  recordProposals.mockReset();
  recordProposals.mockResolvedValue(true);

  summariseProposals.mockReset();
  summariseProposals.mockReturnValue({
    proposals: [],
    missingMerchantKeys: [],
    attempted: false,
  });

  groupMoneyOut.mockReset();
  groupMoneyOut.mockReturnValue([GROUP]);

  categoriseGroups.mockReset();
  categoriseGroups.mockReturnValue({ ok: true, value: [PROPOSED_PROPOSAL] });

  sendGroupsForCategorise.mockReset();
  sendGroupsForCategorise.mockResolvedValue({
    ok: true,
    text: "raw-text",
    usage: { inputTokens: 1, outputTokens: 1 },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("POST /api/admin/bank-statements/[batchId]/categorise", () => {
  it("404s while EXPENSE_CATEGORISE_ENABLED is false, before reading anything", async () => {
    // The gate is the thing that makes "no bank data is transmitted" true
    // regardless of how the route is reached.
    state.categoriseEnabled = false;

    const res = await callPost();

    expect(res.status).toBe(404);
    expect(getBatch).not.toHaveBeenCalled();
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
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

  it("409s lead_missing_tax_year rather than defaulting to the current year", async () => {
    // A subbie can claim four years back and the UI never shows the year, so a
    // guessed year is an invisible misattribution. NEVER add a fallback.
    fetchById.mockResolvedValue({ tax_year: null });

    const res = await callPost();

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: "lead_missing_tax_year",
    });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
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
    summariseParsedFiles.mockReturnValue([
      { kind: "reconciled", statement: RECONCILED_STATEMENT },
      { kind: "unparsed" },
    ]);

    const res = await callPost();

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("batch_incomplete");
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  it("503s read_failed when the parsed_statements read itself fails", async () => {
    // Distinct from "no rows yet". Collapsing them would let a transient blip
    // authorise re-transmitting data that was already stored.
    getParsedStatementsForBatch.mockResolvedValue(null);

    const res = await callPost();

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ error: "read_failed" });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  it("409s already_categorised without force, and writes a denied audit row", async () => {
    summariseProposals.mockReturnValue({
      proposals: [],
      missingMerchantKeys: [],
      attempted: true,
    });

    const res = await callPost();

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({ error: "already_categorised" });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "categorise_proposed",
        outcome: "denied",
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
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  it("audits BEFORE transmitting", async () => {
    // Assert call ordering, not just that both happened.
    await callPost();

    expect(logAdminAction).toHaveBeenCalledTimes(1);
    expect(sendGroupsForCategorise).toHaveBeenCalledTimes(1);
    expect(logAdminAction.mock.invocationCallOrder[0]).toBeLessThan(
      sendGroupsForCategorise.mock.invocationCallOrder[0],
    );
  });

  it("puts NO merchant key, narrative or amount in the audit metadata", async () => {
    // merchant_key is transcribed customer narrative. Assert the metadata object
    // contains only the group count and the model.
    await callPost();

    const entry = logAdminAction.mock.calls[0][0] as { metadata: unknown };
    expect(entry.metadata).toEqual({
      merchants: 1,
      model: "claude-opus-5-test",
    });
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
    groupMoneyOut.mockReturnValue([
      GROUP,
      unplaceable.group,
      neverAllowable.group,
    ]);
    categoriseGroups.mockReturnValue({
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
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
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

  it("503s proposals_read_failed when the categorise_proposals read itself fails", async () => {
    // Same null-vs-[] contract as getParsedStatementsForBatch. Required for
    // correctness (not named in the brief): without this, a transient read
    // failure here would either crash summariseProposals or be mistaken for
    // "never attempted" and authorise a fresh transmission.
    getProposalsForBatch.mockResolvedValue(null);

    const res = await callPost();

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({
      error: "proposals_read_failed",
    });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });
});
