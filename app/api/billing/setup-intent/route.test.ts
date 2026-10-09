/**
 * POST /api/billing/setup-intent — the session gate and the server-resolved email.
 *
 * THIS FILE DID NOT EXIST until 21 Aug 2026, which is a large part of how the
 * route shipped with no session check of any kind. Every assertion here is about
 * a caller NOT getting to name something the server should own.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  feeToChargePence,
  PAID_COHORT,
  QUIBO_FEE_AMOUNT,
  QUIBO_FEE_LOWER_BAND_AMOUNT,
} from "@/config/billing";

/**
 * `TOKEN_JOURNEY_STEPPED`, which gates the TOKEN branch and nothing else.
 * Defaults TRUE so every pre-existing token test here keeps testing what it was
 * written to test; the gate's own tests turn it off by name.
 */
const flags = vi.hoisted(() => ({ tokenJourneyStepped: true }));
const consent = vi.hoisted(() => ({ recorded: true }));
vi.mock("@/lib/declarations/store", () => ({
  getDeclarationStore: () => ({
    hasCurrentForLead: async () => consent.recorded,
  }),
}));
vi.mock("@/config/token-journey", () => ({
  get TOKEN_JOURNEY_STEPPED() {
    return flags.tokenJourneyStepped;
  },
}));

const state = vi.hoisted(() => ({
  profile: null as { id: string; email: string | null } | null,
  /**
   * The adoptable cases this session's verified email matches.
   *
   * ⚠️ CARRIES THE TAX CONTEXT, because the session branch reads its year and
   * region off the matched case rather than off the lead row — the same source
   * `POST /api/dashboard/authorize` uses for the authorisation this mandate is
   * saved against.
   */
  cases: [] as {
    leadId: string;
    taxYear: string | null;
    taxRegion: "rest_of_uk" | "scotland" | null;
  }[],
  /** The lead an upload token resolves to, or null for unknown/expired/revoked. */
  tokenLead: null as string | null,
  /**
   * The refund this case computes to, in pence — the ONLY thing the fee band is
   * allowed to be chosen from since 16 Sep 2026.
   *
   * The default sits ABOVE `FEE_BAND_BOUNDARY_PENCE` so the band a test is
   * asserting is never the same as the band a zeroed body would have produced.
   */
  overpaidPence: 500_000,
  authorization: null as { overpaidPence: number } | null,
  pending: false,
}));

vi.mock("@/lib/admin/session", () => ({
  getCurrentProfile: async () => state.profile,
}));

const findAdoptableCases = vi.fn(async (_email: string) => state.cases);
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: (email: string) => findAdoptableCases(email),
}));

/**
 * What `findLeadForUnexpiredToken` resolves the token to. Null is the store's
 * ONE answer for unknown, expired and revoked alike, which is what the
 * non-enumeration test below leans on.
 */
const findLeadForUnexpiredToken = vi.fn(
  async (_token: string): Promise<string | null> => state.tokenLead,
);
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: (token: string) =>
      findLeadForUnexpiredToken(token),
  }),
}));

/**
 * The case's OWN computed figure, which is what the fee band is chosen from
 * since 16 Sep 2026. `overpaidPence` is the refund; everything else on the
 * result is irrelevant to this route.
 */
const loadCaseFigure = vi.fn(
  // `unknown` so a refusal outcome can be stubbed without casting at every call
  // site. The route is still typed against the real module; only this stub is
  // loose, which is the same latitude `vi.mock`'s own factory has.
  async (_subject: unknown): Promise<unknown> => ({
    kind: "figure",
    taxYear: "2025/26",
    figure: { kind: "ready", result: { overpaidPence: state.overpaidPence } },
  }),
);
vi.mock("@/lib/recompute/load-case-figure", () => ({
  // ⚠️ THE WHOLE SUBJECT, not just its lead id. WHICH artefacts and WHICH tax
  // context the fee basis is derived from is what this argument decides, and a
  // spy that forgot the rest of it could not tell the two proofs apart.
  loadCaseFigure: (subject: unknown) => loadCaseFigure(subject),
}));

vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({
    latestForLead: async () => state.authorization,
  }),
}));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    successfulPaymentForLead: async () => null,
    pendingPaymentForLead: async () =>
      state.pending ? { id: "pending" } : null,
  }),
}));

const createMandate = vi.fn(async (_i: unknown) => ({
  ok: true as const,
  clientSecret: "seti_1_secret",
  customerId: "cus_1",
  paymentId: "pay_1",
  publishableKey: "pk_test_1",
  amountPence: 1_000,
}));
vi.mock("@/lib/billing/mandate", () => ({
  createMandate: (i: unknown) => createMandate(i),
}));

import { POST } from "./route";

function post(body: unknown): Request {
  return new Request("http://localhost/api/billing/setup-intent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const VALID = { leadId: "lead-1", claimPence: 82_900 };

beforeEach(() => {
  consent.recorded = true;
  flags.tokenJourneyStepped = true;
  state.profile = { id: "profile-1", email: "subbie@example.com" };
  state.cases = [
    { leadId: "lead-1", taxYear: "2025/26", taxRegion: "rest_of_uk" },
  ];
  state.tokenLead = "lead-from-token";
  state.overpaidPence = 500_000;
  state.authorization = null;
  state.pending = false;
  createMandate.mockClear();
  findAdoptableCases.mockClear();
  findLeadForUnexpiredToken.mockClear();
  loadCaseFigure.mockClear();
  loadCaseFigure.mockImplementation(async () => ({
    kind: "figure",
    taxYear: "2025/26",
    figure: { kind: "ready", result: { overpaidPence: state.overpaidPence } },
  }));
});

it.each(["token", "session"])(
  "blocks direct Stripe setup without recorded consent for %s",
  async (kind) => {
    consent.recorded = false;
    const response = await POST(
      post({
        ownership:
          kind === "token"
            ? { kind, token: "valid" }
            : { kind, leadId: "lead-1" },
        claimPence: 1,
        confirmations: {
          accurate: true,
          personally_responsible: true,
          checked_income_expenses: true,
          nothing_omitted: true,
        },
      }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error:
        "Please confirm all four declarations before continuing to payment.",
    });
    expect(createMandate).not.toHaveBeenCalled();
  },
);

describe("POST /api/billing/setup-intent — the session gate", () => {
  it("401s with no session, and creates NOTHING", async () => {
    // The hole as it shipped: a lead id was the only thing between an anonymous
    // request and a Stripe Customer + SetupIntent + payments row on someone
    // else's case. Lead ids travel in `?case=` URLs, so they are not secret.
    state.profile = null;

    const res = await POST(post(VALID));

    expect(res.status).toBe(401);
    expect(createMandate).not.toHaveBeenCalled();
  });

  it("404s for a lead this session does not own", async () => {
    // 404, not 403: answering "forbidden" would confirm that someone else's lead
    // exists. Same answer the authorise route gives for the same reason.
    state.cases = [
      {
        leadId: "someone-elses-lead",
        taxYear: "2025/26",
        taxRegion: "rest_of_uk",
      },
    ];

    const res = await POST(post(VALID));

    expect(res.status).toBe(404);
    expect(createMandate).not.toHaveBeenCalled();
  });

  it("re-derives ownership from the VERIFIED session email, not the body", async () => {
    await POST(post({ ...VALID, email: "attacker@example.com" }));
    expect(findAdoptableCases).toHaveBeenCalledWith("subbie@example.com");
  });

  it("404s a session with no email at all rather than looking anything up", async () => {
    // A profile with a null email can own nothing, because adoption is BY email.
    state.profile = { id: "profile-1", email: null };

    const res = await POST(post(VALID));

    expect(res.status).toBe(404);
    expect(findAdoptableCases).not.toHaveBeenCalled();
    expect(createMandate).not.toHaveBeenCalled();
  });
});

describe("POST /api/billing/setup-intent — the email on the Stripe Customer", () => {
  it("sends the session's email", async () => {
    await POST(post(VALID));
    expect(createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ email: "subbie@example.com" }),
    );
  });

  it("IGNORES an email in the body", async () => {
    // The whole point. Before this, the address on a live Stripe Customer was
    // whatever the client typed — and since nothing typed one, every customer was
    // created anonymous, which is how the gap was noticed at all.
    await POST(post({ ...VALID, email: "attacker@example.com" }));

    const [args] = createMandate.mock.calls[0] as [{ email?: string }];
    expect(args.email).toBe("subbie@example.com");
  });

  it("never lets the body name the lead that gets the mandate", async () => {
    // `leadId` is still read from the body — it has to be — but only after it has
    // been checked against this session's own lookup, so it can only ever be a
    // lead the caller already owns.
    await POST(post(VALID));
    expect(createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ leadId: "lead-1" }),
    );
  });
});

describe("POST /api/billing/setup-intent — the profile", () => {
  it("passes the SESSION's profile id", async () => {
    await POST(post(VALID));
    expect(createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ profileId: "profile-1" }),
    );
  });

  it("IGNORES a profileId in the body", async () => {
    // Same rule as cohort, campaign, consentMethod and email: a caller must not
    // name the value that decides whose Stripe Customer a card is attached to.
    await POST(post({ ...VALID, profileId: "someone-else" }));

    const [args] = createMandate.mock.calls[0] as [{ profileId?: string }];
    expect(args.profileId).toBe("profile-1");
  });
});

describe("POST /api/billing/setup-intent — validation still applies", () => {
  it("400s a missing leadId", async () => {
    const res = await POST(post({ claimPence: 1_000 }));
    expect(res.status).toBe(400);
  });

  it("400s a missing or malformed claim rather than pricing a guess", async () => {
    expect((await POST(post({ leadId: "lead-1" }))).status).toBe(400);
    expect(
      (await POST(post({ leadId: "lead-1", claimPence: -5 }))).status,
    ).toBe(400);
    expect(
      (await POST(post({ leadId: "lead-1", claimPence: 12.5 }))).status,
    ).toBe(400);
  });

  it("returns the client secret and the fee on the happy path", async () => {
    const res = await POST(post(VALID));
    // 201, not 200 — the request creates a Stripe Customer and a payments row.
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      clientSecret: "seti_1_secret",
      amountPence: 1_000,
    });
  });
});

/**
 * Stage 4: the holder of an upload link saves a card without ever signing in.
 *
 * The body shape is ADDITIVE, and stays that way even though
 * `components/billing/CardMandateForm.tsx` now posts `ownership` explicitly
 * (16 Sep 2026): a tab loaded before that deploy still posts a bare
 * `{ leadId, claimPence }`, and it must keep working rather than leave a
 * customer mid-payment unable to save a card. That is the property the first
 * test here exists to keep.
 */
describe("POST /api/billing/setup-intent — the two ownership proofs", () => {
  it("still accepts the dashboard's current body shape", async () => {
    // ⛔ C1. This is the body a tab loaded before the 16 Sep 2026 deploy still
    // sends. Making `ownership` required would break the live dashboard's card
    // step for anyone who had that page open, with no way for them to pay.
    const res = await POST(post({ leadId: "lead-1", claimPence: 82_900 }));

    expect(res.status).toBe(201);
    expect(createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ leadId: "lead-1", profileId: "profile-1" }),
    );
  });

  it("treats an explicit session ownership exactly like the bare leadId", async () => {
    await POST(
      post({
        ownership: { kind: "session", leadId: "lead-1" },
        claimPence: 82_900,
      }),
    );

    // Same lookup, same profile, same lead: the explicit form is the legacy
    // form spelled out, not a second code path.
    expect(findAdoptableCases).toHaveBeenCalledWith("subbie@example.com");
    expect(createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ leadId: "lead-1", profileId: "profile-1" }),
    );
  });

  it("resolves the lead from the TOKEN and ignores a leadId sent beside it", async () => {
    // No session at all: the token is the whole proof, and requiring a session
    // here would reintroduce the email round-trip this surface exists to remove.
    state.profile = null;

    const res = await POST(
      post({
        // ⛔ THE ATTACK, in BOTH the places a lead id can be written. The
        // top-level one is the shape that matters: the route reads `body.leadId`
        // for its own legacy session fallback, so a token branch that consulted
        // it would hand an attacker-chosen case a Stripe Customer, a SetupIntent
        // and a `payments` row with no check in between. The nested one is
        // dropped by `parseCaseOwnership`, which is why asserting only against
        // that one proves nothing — a mutation reading `body.leadId` survived it.
        leadId: "someone-elses-lead",
        ownership: {
          kind: "token",
          token: "tok_live",
          leadId: "someone-elses-lead",
        },
        claimPence: 82_900,
      }),
    );

    expect(res.status).toBe(201);
    expect(findLeadForUnexpiredToken).toHaveBeenCalledWith("tok_live");
    const [args] = createMandate.mock.calls[0] as [
      { leadId: string; profileId: string | null },
    ];
    expect(args.leadId).toBe("lead-from-token");
    // ⛔ NULL, never a profile resolved from the lead's (never verified) email:
    // `createCustomerAccount` reports success for an account that already
    // exists, so one mistyped address would bind a stranger's card record here.
    expect(args.profileId).toBeNull();
    // And no session lookup happened, so nothing about the caller's identity
    // was consulted or needed.
    expect(findAdoptableCases).not.toHaveBeenCalled();
  });

  it("refuses an unresolvable token with the SAME answer as a lead the session does not own", async () => {
    // ⛔ NON-ENUMERATION. `findLeadForUnexpiredToken` already collapses unknown,
    // expired and revoked into one null; this keeps that property at the HTTP
    // edge, and pins it against the route's other refusal too, so a prober
    // cannot tell "no such token" from "not your case".
    state.tokenLead = null;
    const tokenRes = await POST(
      post({
        ownership: { kind: "token", token: "tok_unknown" },
        claimPence: 82_900,
      }),
    );

    state.cases = [
      {
        leadId: "someone-elses-lead",
        taxYear: "2025/26",
        taxRegion: "rest_of_uk",
      },
    ];
    const unownedRes = await POST(post(VALID));

    expect(tokenRes.status).toBe(404);
    expect(unownedRes.status).toBe(404);
    // Compared on the PARSED BODY, not on the status alone: two 404s carrying
    // different wording would still tell a prober which one happened.
    const tokenBody = await tokenRes.json();
    expect(tokenBody).toEqual(await unownedRes.json());
    expect(tokenBody).toEqual({ ok: false, error: "Not found." });
    expect(createMandate).not.toHaveBeenCalled();
  });

  it("400s a token branch with no claim, before the token is looked at", async () => {
    // The claim validation is shared and runs BEFORE the ownership switch, so a
    // 400 here says only that the body was malformed. If it ran after, the
    // 400-vs-404 split would itself become an oracle for "that token was real".
    state.tokenLead = null;

    const res = await POST(
      post({ ownership: { kind: "token", token: "tok_unknown" } }),
    );

    expect(res.status).toBe(400);
    expect(findLeadForUnexpiredToken).not.toHaveBeenCalled();
  });

  it("400s a body offering no usable proof at all", async () => {
    // An `ownership` the parser rejects and no legacy leadId to fall back on.
    const res = await POST(
      post({ ownership: { kind: "token" }, claimPence: 82_900 }),
    );

    expect(res.status).toBe(400);
    expect(createMandate).not.toHaveBeenCalled();
  });
});

/**
 * ⛔ THE FEE BASIS, AND THE REVENUE HOLE IT CLOSES (16 Sep 2026).
 *
 * `claimPence` used to travel from the request body straight into
 * `createMandate` → `feeToChargePence` → `bandedFeePence`, which prices at £99
 * at or above `FEE_BAND_BOUNDARY_PENCE` and £49 below it. Nothing compared it
 * with the case. So a caller posting `claimPence: 0` against a £5,000 refund was
 * priced at £49 — and since the resolved amount is snapshotted onto the payment
 * row and `chargeFilingFee` deliberately never re-derives a price, the wrong
 * band is what actually gets charged. It was reachable by a verified session
 * over its own lead before Stage 4; the token proof widens that to anyone
 * holding the link.
 */
describe("POST /api/billing/setup-intent — the fee basis comes from the CASE", () => {
  it("prices the HIGHER band from the real figure even when the body claims zero", async () => {
    // The attack, spelled out: a £5,000 refund with `claimPence: 0` beside it.
    state.overpaidPence = 500_000;
    state.authorization = null;
    state.pending = false;

    const res = await POST(post({ leadId: "lead-1", claimPence: 0 }));

    expect(res.status).toBe(201);
    const [args] = createMandate.mock.calls[0] as [{ claimPence: number }];
    // ⚠️ ASSERTED THROUGH THE REAL PRICING FUNCTION, not by re-stating the
    // band boundary here. What the route hands down must band at £99, and the
    // body's own value would have banded at £49 — which is what makes this
    // about the PRICE rather than about a field being copied.
    expect(feeToChargePence(PAID_COHORT, args.claimPence)).toBe(
      QUIBO_FEE_AMOUNT,
    );
    expect(feeToChargePence(PAID_COHORT, 0)).toBe(QUIBO_FEE_LOWER_BAND_AMOUNT);
  });

  it("ignores a body claiming MORE than the case is worth, too", async () => {
    // The hole runs both ways, and the direction that costs a customer money
    // rather than us is the one nobody would report.
    state.overpaidPence = 50_000;

    await POST(post({ leadId: "lead-1", claimPence: 10_000_000 }));

    const [args] = createMandate.mock.calls[0] as [{ claimPence: number }];
    expect(args.claimPence).toBe(50_000);
    expect(feeToChargePence(PAID_COHORT, args.claimPence)).toBe(
      QUIBO_FEE_LOWER_BAND_AMOUNT,
    );
  });

  it("derives the figure from the lead the TOKEN resolved, not from the body", async () => {
    state.profile = null;

    await POST(
      post({
        leadId: "someone-elses-lead",
        ownership: { kind: "token", token: "tok_live" },
        claimPence: 0,
      }),
    );

    // ⛔ LEAD-SCOPED, and the whole subject is asserted rather than just the id.
    // A token proves the CASE and never the PERSON, so there is no profile whose
    // vehicles and method locks could be read here.
    expect(loadCaseFigure).toHaveBeenCalledWith({
      kind: "lead",
      leadId: "lead-from-token",
    });
  });

  it("prices a SESSION's mandate from the profile's artefacts and the CASE's own tax context", async () => {
    // ⚠️ THE TWO HALVES DRIFT TOGETHER OR NOT AT ALL. `promoteLeadArtefacts`
    // MOVES vehicles and method locks off the lead the first time a verified
    // session adopts the case, so a lead-scoped read here would price the card
    // from a different artefact set than the authorisation this mandate is
    // saved against — and the band chosen is snapshotted into
    // `payments.amount_pence` and billed without being re-derived.
    state.cases = [
      { leadId: "lead-1", taxYear: "2024/25", taxRegion: "scotland" },
    ];

    await POST(post(VALID));

    expect(loadCaseFigure).toHaveBeenCalledWith({
      kind: "profile",
      leadId: "lead-1",
      profileId: "profile-1",
      taxYear: "2024/25",
      taxRegion: "scotland",
    });
  });

  it("REFUSES a mandate while questions are still outstanding", async () => {
    // A card saved against a figure we cannot compute is a card saved against
    // nothing — and the amount persisted here is the amount billed later
    // without re-derivation, so falling back to the body value or to a default
    // band would be exactly the hole this closes.
    loadCaseFigure.mockImplementation(async () => ({
      kind: "figure",
      taxYear: "2025/26",
      // The route reads `kind` and nothing else on a refusal, so the rest of
      // the outcome is deliberately not modelled here.
      figure: { kind: "outstanding" },
    }));

    const res = await POST(post(VALID));

    expect(res.status).toBe(409);
    expect(createMandate).not.toHaveBeenCalled();
  });

  it("REFUSES a mandate when the case could not be read at all", async () => {
    // Not a fallback in either direction: an outage must not produce a price.
    loadCaseFigure.mockImplementation(async () => ({ kind: "unreadable" }));

    const res = await POST(post(VALID));

    expect(res.status).toBe(409);
    expect(createMandate).not.toHaveBeenCalled();
  });
});

/**
 * ⛔ THE TOKEN BRANCH IS GATED ON THE JOURNEY FLAG (16 Sep 2026).
 *
 * This file carried NO flag reference at all, while the route mints a Stripe
 * Customer, a SetupIntent and a `payments` row. The only screen offering a token
 * holder this route is `/upload/<token>/return`, which 404s unless
 * `TOKEN_JOURNEY_STEPPED` is on — and that flag is deliberately absent from
 * production, so the page was dark there while this route stayed live.
 */
describe("POST /api/billing/setup-intent — the stepped-journey gate", () => {
  const TOKEN = {
    ownership: { kind: "token", token: "tok_live" },
    claimPence: 0,
  };

  it("refuses a token EXACTLY as it refuses an unknown one, and before reading it", async () => {
    // ⚠️ The flag-off probe uses a token that RESOLVES (the default fixture), so
    // removing the gate makes this 201. A bogus token would 404 either way and
    // the test would pass against no gate at all.
    flags.tokenJourneyStepped = false;
    const gated = await POST(post(TOKEN));
    const gatedBody = await gated.json();

    flags.tokenJourneyStepped = true;
    state.tokenLead = null;
    const unknown = await POST(post(TOKEN));
    const unknownBody = await unknown.json();

    expect(gated.status).toBe(unknown.status);
    expect(gated.status).toBe(404);
    // Deep equality: a distinguishable body would be an enumeration oracle.
    expect(gatedBody).toEqual(unknownBody);
    expect(gatedBody).toEqual({ ok: false, error: "Not found." });
  });

  it("never reads the token, prices a figure or mints a mandate while the flag is off", async () => {
    flags.tokenJourneyStepped = false;

    const res = await POST(post(TOKEN));

    expect(res.status).toBe(404);
    expect(findLeadForUnexpiredToken).not.toHaveBeenCalled();
    expect(loadCaseFigure).not.toHaveBeenCalled();
    expect(createMandate).not.toHaveBeenCalled();
  });

  it("⛔ leaves the SESSION branch working with the flag off, so the live dashboard cannot take a card", async () => {
    // Production has this flag unset and a live dashboard card step. Gating the
    // whole route would have stopped it dead.
    flags.tokenJourneyStepped = false;

    const legacy = await POST(post(VALID));
    expect(legacy.status).toBe(201);

    createMandate.mockClear();
    const explicit = await POST(
      post({
        ownership: { kind: "session", leadId: "lead-1" },
        claimPence: 82_900,
      }),
    );
    expect(explicit.status).toBe(201);
    expect(createMandate).toHaveBeenCalledTimes(1);
  });
});

it("saves a replacement card against the frozen authorization despite an incomplete live case", async () => {
  state.tokenLead = "lead-frozen";
  state.authorization = { overpaidPence: 450000 };
  loadCaseFigure.mockResolvedValueOnce({ kind: "awaiting_processing" });
  const response = await POST(
    new Request("http://localhost/api/billing/setup-intent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ownership: { kind: "token", token: "valid" },
        claimPence: 1,
      }),
    }),
  );
  expect(response.status).toBe(201);
  expect(createMandate).toHaveBeenCalledWith(
    expect.objectContaining({ leadId: "lead-frozen", claimPence: 450000 }),
  );
  expect(loadCaseFigure).not.toHaveBeenCalled();
});
it("does not set up another card while an earlier payment is pending", async () => {
  state.tokenLead = "lead-pending";
  state.pending = true;
  const response = await POST(
    new Request("http://localhost/api/billing/setup-intent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ownership: { kind: "token", token: "valid" },
        claimPence: 1,
      }),
    }),
  );
  expect(response.status).toBe(409);
  expect(createMandate).not.toHaveBeenCalled();
});
