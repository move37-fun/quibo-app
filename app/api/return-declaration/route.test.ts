/**
 * `POST /api/return-declaration` writes a legal attestation — "I confirm this
 * return is accurate and I am personally responsible" — so who may write one,
 * and against which case, is the only thing in this file that really matters.
 *
 * Until 16 Sep 2026 the route read `leadId` straight off the request body with
 * no session and no token behind it. Anyone who could POST could record that
 * attestation against any lead id they liked, and a forged row is
 * indistinguishable from a real one afterwards: `return_declarations` is
 * append-only evidence, so nothing later contradicts it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({
  email: null as string | null,
  caseIds: [] as string[],
}));
vi.mock("@/lib/admin/session", () => ({
  getCurrentProfile: async () =>
    authState.email ? { id: "profile_1", email: authState.email } : null,
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () =>
    authState.caseIds.map((leadId) => ({ leadId })),
}));

/**
 * The token seam.
 *
 * ⚠️ `findLeadForUnexpiredToken` is the real store's own collapse of unknown,
 * expired and revoked into ONE null, which is what the non-enumeration test
 * below relies on. The map here models a store that knows the difference and
 * still refuses to say — the same shape the real one has.
 */
const tokenState = vi.hoisted(() => ({
  leads: new Map<string, string>(),
}));
/** Spied, so a gate can be shown to refuse BEFORE the token is ever read. */
const findLeadForUnexpiredToken = vi.hoisted(() =>
  vi.fn(async (_token: string) => null as string | null),
);
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findLeadForUnexpiredToken }),
}));

/**
 * The stepped-journey flag, which gates the TOKEN branch only.
 *
 * A getter rather than a literal: the route reads the constant at call time,
 * so a plain value would freeze whatever it held when the module first loaded.
 */
const journeyState = vi.hoisted(() => ({ stepped: true }));
vi.mock("@/config/token-journey", () => ({
  get TOKEN_JOURNEY_STEPPED() {
    return journeyState.stepped;
  },
}));

/** Every save, so a refusal can be shown to have written nothing. */
const save = vi.hoisted(() =>
  vi.fn(async (_declaration: { leadId?: string }) => ({
    ok: true,
    id: "decl_1",
  })),
);
vi.mock("@/lib/declarations/store", () => ({
  getDeclarationStore: () => ({ save }),
}));

import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_VERSION,
} from "@/config/declaration";
import { POST } from "./route";

const OWNED_LEAD = "11111111-1111-4111-8111-111111111111";
const OTHER_LEAD = "22222222-2222-4222-8222-222222222222";

/** Every statement confirmed — the only set that may be saved (Aaron). */
const confirmations = Object.fromEntries(
  DECLARATION_STATEMENT_IDS.map((id) => [id, true]),
);

function post(body: unknown): Request {
  return new Request("http://localhost/api/return-declaration", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Status plus the PARSED body, so a refusal is compared whole. */
async function read(res: Response) {
  return { status: res.status, body: (await res.json()) as unknown };
}

beforeEach(() => {
  authState.email = null;
  authState.caseIds = [];
  tokenState.leads = new Map([["tok_live", OWNED_LEAD]]);
  findLeadForUnexpiredToken.mockImplementation(
    async (token: string) => tokenState.leads.get(token) ?? null,
  );
  findLeadForUnexpiredToken.mockClear();
  journeyState.stepped = true;
  save.mockClear();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/return-declaration — the unauthenticated write, closed", () => {
  // ⛔ THE SECURITY FIX. This body SUCCEEDED before 16 Sep 2026 and wrote a
  // declaration against `OTHER_LEAD` for anyone who sent it.
  it("refuses a bare leadId with no proof of ownership", async () => {
    const res = await POST(post({ confirmations, leadId: OTHER_LEAD }));

    expect(await read(res)).toEqual({
      status: 400,
      body: { ok: false, error: "Invalid request." },
    });
    // The refusal has to be a refusal to WRITE, not merely a refusal to answer.
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses a body with no ownership at all", async () => {
    const res = await POST(post({ confirmations }));

    expect((await read(res)).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses an ownership shape it does not recognise", async () => {
    const res = await POST(
      post({ confirmations, ownership: { kind: "admin", leadId: OTHER_LEAD } }),
    );

    expect((await read(res)).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("POST /api/return-declaration — the token branch", () => {
  it("records the declaration against the lead the TOKEN resolves to", async () => {
    const res = await POST(
      post({ confirmations, ownership: { kind: "token", token: "tok_live" } }),
    );

    expect(res.status).toBe(201);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]).toMatchObject({
      leadId: OWNED_LEAD,
      declarationVersion: DECLARATION_VERSION,
    });
  });

  // ⛔ THE ATTACK THIS BRANCH MUST NOT REOPEN. A token holder POSTing somebody
  // else's lead id alongside their own token must have it ignored entirely, not
  // preferred and not merged.
  it("ignores a lead id posted alongside the token", async () => {
    await POST(
      post({
        confirmations,
        leadId: OTHER_LEAD,
        ownership: { kind: "token", token: "tok_live" },
      }),
    );

    expect(save.mock.calls[0][0].leadId).toBe(OWNED_LEAD);
  });

  it("refuses a token that resolves to no lead, writing nothing", async () => {
    const res = await POST(
      post({ confirmations, ownership: { kind: "token", token: "tok_bogus" } }),
    );

    expect((await read(res)).status).toBe(404);
    expect(save).not.toHaveBeenCalled();
  });

  // ⛔ NON-ENUMERATION. A difference of ANY kind between these two — status,
  // error string, an extra field — turns the route into an oracle for which
  // tokens were ever real.
  it("answers an unknown token and an expired one identically", async () => {
    // `tok_expired` is absent from the map for the same reason the real store
    // returns null for it: an expired row resolves to no lead.
    const unknown = await read(
      await POST(
        post({
          confirmations,
          ownership: { kind: "token", token: "tok_never_existed" },
        }),
      ),
    );
    const expired = await read(
      await POST(
        post({
          confirmations,
          ownership: { kind: "token", token: "tok_expired" },
        }),
      ),
    );

    expect(unknown).toEqual(expired);
    expect(unknown.status).toBe(404);
  });

  // The confirmations gate must not run FIRST: a caller who cannot prove
  // ownership would otherwise learn, from the difference between a 400 and a
  // 404, whether their token was real.
  it("refuses a bad token the same way whether or not the statements are ticked", async () => {
    const ticked = await read(
      await POST(
        post({
          confirmations,
          ownership: { kind: "token", token: "tok_bogus" },
        }),
      ),
    );
    const unticked = await read(
      await POST(
        post({
          confirmations: {},
          ownership: { kind: "token", token: "tok_bogus" },
        }),
      ),
    );

    expect(ticked).toEqual(unticked);
  });

  /**
   * ⛔ THE PRODUCTION-REACHABILITY GATE, 16 Sep 2026. This route carries no flag
   * of its own, and the only screen offering a token holder the declaration is
   * `/upload/<token>/return`, which needs `TOKEN_JOURNEY_STEPPED` — deliberately
   * absent from production. Without this gate the page was dark in production
   * while this branch stayed live, so anyone holding a production upload link
   * could record a legal attestation with no page and no sign-in.
   *
   * ⚠️ THE PROBE USES A TOKEN THAT RESOLVES. With a bogus one the route would
   * 404 either way and the test would pass against no gate at all.
   */
  it("refuses a LIVE token exactly as it refuses an unknown one while the stepped journey is off", async () => {
    journeyState.stepped = false;

    const live = await read(
      await POST(
        post({
          confirmations,
          ownership: { kind: "token", token: "tok_live" },
        }),
      ),
    );

    journeyState.stepped = true;
    const unknown = await read(
      await POST(
        post({
          confirmations,
          ownership: { kind: "token", token: "tok_bogus" },
        }),
      ),
    );

    // Whole-body equality: a refusal that merely shared a status could still
    // name the flag and become an oracle for which tokens are real.
    expect(live).toEqual(unknown);
  });

  it("never reads the token or writes a declaration while the stepped journey is off", async () => {
    journeyState.stepped = false;

    await POST(
      post({ confirmations, ownership: { kind: "token", token: "tok_live" } }),
    );

    expect(findLeadForUnexpiredToken).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
});

describe("POST /api/return-declaration — the session branch", () => {
  /**
   * ⛔ THE COUNTER-TEST TO THE GATE ABOVE, and the reason it is worth having:
   * `TOKEN_JOURNEY_STEPPED` is absent from production, where the paper-post
   * dashboard records declarations every day. Gating both branches instead of
   * one would take that live surface dark, and every token-branch test above
   * would still pass. This is what makes the pair mean something.
   */
  it("still records a declaration for a signed-in customer while the stepped journey is off", async () => {
    journeyState.stepped = false;
    authState.email = "subbie@example.com";
    authState.caseIds = [OWNED_LEAD];

    const res = await POST(
      post({
        confirmations,
        ownership: { kind: "session", leadId: OWNED_LEAD },
      }),
    );

    expect(res.status).toBe(201);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("records a declaration for a case this session owns", async () => {
    authState.email = "subbie@example.com";
    authState.caseIds = [OWNED_LEAD];

    const res = await POST(
      post({
        confirmations,
        ownership: { kind: "session", leadId: OWNED_LEAD },
        source: "dashboard",
      }),
    );

    expect(res.status).toBe(201);
    expect(save.mock.calls[0][0]).toMatchObject({
      leadId: OWNED_LEAD,
      source: "dashboard",
    });
  });

  // 404, not 403: the response must not confirm that someone else's lead exists.
  it("refuses a case this session does not own", async () => {
    authState.email = "someone.else@example.com";
    authState.caseIds = [OTHER_LEAD];

    const res = await POST(
      post({
        confirmations,
        ownership: { kind: "session", leadId: OWNED_LEAD },
      }),
    );

    expect((await read(res)).status).toBe(404);
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses when nobody is signed in", async () => {
    authState.email = null;

    const res = await POST(
      post({
        confirmations,
        ownership: { kind: "session", leadId: OWNED_LEAD },
      }),
    );

    expect((await read(res)).status).toBe(404);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("POST /api/return-declaration — the all-or-nothing gate still stands", () => {
  it("refuses when a single statement is missing, even with a valid proof", async () => {
    const partial = { ...confirmations };
    delete partial[DECLARATION_STATEMENT_IDS[0]];

    const res = await POST(
      post({
        confirmations: partial,
        ownership: { kind: "token", token: "tok_live" },
      }),
    );

    expect((await read(res)).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });
});

const revision = vi.hoisted(() => ({
  owner: true,
  status: "draft",
  leadId: "11111111-1111-4111-8111-111111111111",
  digest: "a".repeat(64),
  failure: null as string | null,
}));
vi.mock("@/lib/return-revisions/ownership", () => ({
  resolveRevisionOwnership: async () =>
    revision.owner
      ? {
          leadId: "11111111-1111-4111-8111-111111111111",
          taxYear: "2025-26",
          profileId: null,
        }
      : null,
}));
vi.mock("@/lib/return-revisions/store", () => ({
  getRevisionStore: () => ({
    getRevision: async () => ({
      id: "draft-a",
      leadId: revision.leadId,
      purchaseId: "purchase-a",
      status: revision.status,
    }),
  }),
}));
vi.mock("@/lib/return-revisions/purchase", () => ({
  resolvePaidPurchase: async () => ({
    id: "purchase-a",
    leadId: "11111111-1111-4111-8111-111111111111",
    taxYear: "2025-26",
  }),
}));
vi.mock("@/lib/return-revisions/candidate", () => ({
  loadRevisionCandidate: async () =>
    revision.failure
      ? { kind: "error", code: revision.failure }
      : { digest: revision.digest },
}));
describe("revision consent", () => {
  beforeEach(() => {
    revision.owner = true;
    revision.status = "draft";
    revision.leadId = OWNED_LEAD;
    revision.failure = null;
  });
  const body = () => ({
    ownership: { kind: "token", token: "tok_live" },
    revisionId: "draft-a",
    expectedFigureDigest: revision.digest,
    confirmations,
  });
  it("stores independently computed revision evidence", async () => {
    const res = await POST(post(body()));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      ok: true,
      id: "decl_1",
      figureDigest: revision.digest,
    });
    expect(save.mock.calls[0][0]).toMatchObject({
      leadId: OWNED_LEAD,
      revisionId: "draft-a",
      figureDigest: revision.digest,
    });
  });
  it("refuses consent when displayed figures have changed", async () => {
    const res = await POST(
      post({ ...body(), expectedFigureDigest: "b".repeat(64) }),
    );
    expect(res.status).toBe(409);
    expect(save).not.toHaveBeenCalled();
  });
  it("requires the displayed figure identity", async () => {
    const res = await POST(
      post({ ...body(), expectedFigureDigest: undefined }),
    );
    expect(res.status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });
  it.each(["published", "foreign", "mfa", "cis"])(
    "refuses %s without writing evidence",
    async (state) => {
      if (state === "published") revision.status = "published";
      if (state === "foreign") revision.leadId = OTHER_LEAD;
      if (state === "mfa") revision.owner = false;
      if (state === "cis") revision.failure = "cis_review_required";
      expect((await POST(post(body()))).status).toBe(
        state === "published" || state === "cis" ? 409 : 404,
      );
      expect(save).not.toHaveBeenCalled();
    },
  );
  it.each(DECLARATION_STATEMENT_IDS)(
    "requires fresh %s confirmation",
    async (id) => {
      expect(
        (
          await POST(
            post({
              ...body(),
              confirmations: { ...confirmations, [id]: false },
            }),
          )
        ).status,
      ).toBe(400);
      expect(save).not.toHaveBeenCalled();
    },
  );
});
