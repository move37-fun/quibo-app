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
        // `family` crosses too, added 15 Sep 2026 so the client can GROUP the
        // list by document type instead of inferring it from a filename. This
        // assertion stays exact rather than becoming a subset match: it is the
        // privacy boundary, so a new key appearing here must be a conscious act
        // rather than something a loosened test absorbs. It carries no new
        // information (the batch already knew each file's `sourceType`) and it
        // is still names and states only, never a path, a recon code, a figure
        // or `detail`.
        files: [
          { name: "march.pdf", state: "waiting", reason: null, family: "bank" },
        ],
        read: 0,
        total: 1,
        spendLines: 0,
        merchants: 0,
        // One file still unparsed, so grouping cannot be ready and categorising
        // cannot have started.
        categorised: "pending",
        // Nothing chained yet either way — nothing to name as blocked.
        blockedFamilies: [],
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
        { name: "march.pdf", state: "waiting", reason: null, family: "bank" },
      ]);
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
