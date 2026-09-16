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
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: async (token: string) =>
      tokenState.leads.get(token) ?? null,
  }),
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
});

describe("POST /api/return-declaration — the session branch", () => {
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
