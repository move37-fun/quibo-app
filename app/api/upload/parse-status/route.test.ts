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
// `proposalsAttempted` is left REAL — it is `rows.length > 0`, so mocking it would
// only let this suite disagree with the module it is meant to be exercising.
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: vi.fn(),
}));
vi.mock("@/lib/upload/cis-arrival", () => ({ loadCisArrival: vi.fn() }));

import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { loadCisArrival } from "@/lib/upload/cis-arrival";
import { POST } from "./route";

const mockCis = vi.mocked(getCisDocumentStore);
const mockBank = vi.mocked(getBankStatementStore);
const mockParsed = vi.mocked(getParsedStatementsForBatch);
const mockResume = vi.mocked(resumeBatch);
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
  mockProposals.mockResolvedValue([]);
  // No CIS statements by default, so every case above this addition keeps meaning
  // exactly what it did: "nothing uploaded" stays nothing uploaded.
  mockCisArrival.mockResolvedValue(null);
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
        // One file still unparsed, so grouping cannot be ready and categorising
        // cannot have started.
        categorised: "pending",
        // No CIS statements in this fixture, so the screen draws no CIS section.
        cis: null,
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

  it("refuses a body with no usable credential", async () => {
    for (const body of [{}, { token: "" }, { token: "   " }, { token: 7 }]) {
      const res = await post(body);
      expect(res.status).toBe(400);
    }
    expect(mockResume).not.toHaveBeenCalled();
  });

  describe("the lead id credential", () => {
    it("reports progress for a lead id with no token at all", async () => {
      // THE RELOAD CASE. The calculator's done screen cannot produce a token —
      // resume.ts excludes it from sessionStorage as a credential — so the lead id
      // is the only proof that survives, and this list is useless there without it.
      const res = await post({ leadId: LEAD });

      expect(res.status).toBe(200);
      const store = mockBank.mock.results[0]?.value as {
        listBatchIdsForLead: ReturnType<typeof vi.fn>;
      };
      expect(store.listBatchIdsForLead).toHaveBeenCalledWith(LEAD);
    });

    it("never consults the token store when no token was sent", async () => {
      const findLead = vi.fn().mockResolvedValue(LEAD);
      mockCis.mockReturnValue({
        findLeadForUnexpiredToken: findLead,
      } as unknown as ReturnType<typeof getCisDocumentStore>);

      await post({ leadId: LEAD });

      expect(findLead).not.toHaveBeenCalled();
    });

    it("answers an unknown lead id exactly as an unknown token", async () => {
      // NO ENUMERATION, and the property is what makes the weaker credential safe
      // to accept: neither response distinguishes a real case from an invented one.
      cisStore(null);
      const unknownToken = await (await post({ token: TOKEN })).json();

      bankStore({ ids: [] });
      const unknownLead = await (
        await post({ leadId: "12345678-1234-1234-1234-123456789abc" })
      ).json();

      expect(unknownToken).toEqual({ ok: true, progress: null });
      expect(unknownLead).toEqual(unknownToken);
    });

    it("refuses a lead id that is not a uuid, rather than ignoring it", async () => {
      // A malformed id would reach a Supabase .eq() filter and come back as a query
      // error, which this route answers as `progress: null` — indistinguishable
      // from "nothing uploaded yet". /api/case/progress 400s on the same shape.
      for (const leadId of ["attacker-chosen", "", 7, null]) {
        const res = await post({ leadId });
        expect(res.status).toBe(400);
      }
      expect(mockResume).not.toHaveBeenCalled();
    });

    it("prefers the token when both are sent", async () => {
      // Already asserted for the resolution path above; this pins that a MALFORMED
      // lead id cannot turn a perfectly good token request into a 400.
      const res = await post({ token: TOKEN, leadId: "not-a-uuid" });

      expect(res.status).toBe(200);
    });
  });

  describe("the categorise stage", () => {
    it("reports it as done once a proposal row exists", async () => {
      mockProposals.mockResolvedValue([
        { batchId: NEWEST },
      ] as unknown as Awaited<ReturnType<typeof getProposalsForBatch>>);

      const body = (await (await post({ token: TOKEN })).json()) as {
        progress: { categorised: string };
      };

      expect(body.progress.categorised).toBe("done");
    });

    it("reports it as unknown when the proposal table cannot be read", async () => {
      mockProposals.mockResolvedValue(null);

      const body = (await (await post({ token: TOKEN })).json()) as {
        progress: { categorised: string };
      };

      expect(body.progress.categorised).toBe("unknown");
    });

    it("still reports the per-file list when only the proposals fail", async () => {
      // ⚠️ IT DEGRADES TO NO LINE, NEVER TO NO PROGRESS. The parse list is the point
      // of this screen and is entirely trustworthy when a different table is down.
      mockProposals.mockResolvedValue(null);

      const body = (await (await post({ token: TOKEN })).json()) as {
        progress: { files: unknown[] } | null;
      };

      expect(body.progress?.files).toEqual([
        { name: "march.pdf", state: "waiting" },
      ]);
    });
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
