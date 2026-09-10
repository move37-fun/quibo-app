import { beforeEach, describe, expect, it, vi } from "vitest";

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

import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { POST } from "./route";

const mockCis = vi.mocked(getCisDocumentStore);
const mockBank = vi.mocked(getBankStatementStore);
const mockParsed = vi.mocked(getParsedStatementsForBatch);
const mockResume = vi.mocked(resumeBatch);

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

const bankStore = (
  opts: {
    ids?: string[] | null;
    batch?: unknown;
    getBatch?: ReturnType<typeof vi.fn>;
  } = {},
) =>
  mockBank.mockReturnValue({
    listBatchIdsForLead: vi
      .fn()
      .mockResolvedValue(opts.ids === undefined ? [NEWEST, OLDER] : opts.ids),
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
  cisStore(LEAD);
  bankStore();
  mockParsed.mockResolvedValue([]);
  mockResume.mockResolvedValue({ kind: "idle", reason: "too_soon" });
});

describe("POST /api/upload/parse-status", () => {
  it("reports the newest batch's per-file state", async () => {
    const res = await post({ token: TOKEN });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      progress: {
        files: [{ name: "march.pdf", state: "waiting" }],
        read: 0,
        total: 1,
        spendLines: 0,
        merchants: 0,
        restarted: false,
      },
    });
  });

  it("reads the NEWEST batch, never an earlier one", async () => {
    const getBatch = vi.fn().mockResolvedValue(defaultBatch);
    bankStore({ getBatch });

    await post({ token: TOKEN });

    // listBatchIdsForLead is documented as newest-first, and a re-upload supersedes
    // an earlier attempt — the categorise route refuses an older batch outright.
    expect(getBatch).toHaveBeenCalledWith(NEWEST);
    expect(getBatch).not.toHaveBeenCalledWith(OLDER);
  });

  it("asks the pipeline to resume the batch being watched", async () => {
    await post({ token: TOKEN });

    expect(mockResume).toHaveBeenCalledWith(NEWEST);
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

  it("refuses a body with no usable token", async () => {
    for (const body of [{}, { token: "" }, { token: "   " }, { token: 7 }]) {
      const res = await post(body);
      expect(res.status).toBe(400);
    }
    expect(mockResume).not.toHaveBeenCalled();
  });

  it("refuses a body that is not JSON", async () => {
    const res = await POST(
      new Request("https://quibo.co.uk/api/upload/parse-status", {
        method: "POST",
        body: "{",
      }),
    );

    expect(res.status).toBe(400);
  });

  it("never reads a lead id from the request body", async () => {
    // The rule that keeps this from becoming a case-enumeration door: the lead is
    // resolved server-side from the token, so a body-supplied id is ignored.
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
});
