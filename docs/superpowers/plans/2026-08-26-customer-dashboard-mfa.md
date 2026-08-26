# Customer-dashboard MFA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give `/dashboard` a real second factor — TOTP enrolment, a challenge at sign-in, app-layer enforcement and an audited recovery path — optional by default, so no customer's journey changes until one flag is flipped.

**Architecture:** One pure, exhaustively-tested decision function (`customerGateDecision`) is applied at the customer surface's single existing choke point. Enforcement is **app-layer, not RLS**: every table has RLS enabled with no policies and all reads go through the service-role client, so an `aal2` RLS policy would be inert while looking like a control. A verified factor is enforced regardless of the flags — otherwise "optional MFA" means the factor exists and protects nothing.

**Tech Stack:** Next.js 16 (App Router, RSC), React 19, TypeScript strict, `@supabase/ssr` 0.12 + `@supabase/supabase-js` 2.108 (`auth.mfa.*`, `auth.getClaims()`, `auth.admin.mfa.deleteFactor`), Vitest, Tailwind v4 + shadcn `base-nova`.

**Spec:** [`docs/superpowers/specs/2026-08-26-customer-dashboard-mfa-design.md`](../specs/2026-08-26-customer-dashboard-mfa-design.md)

## Global Constraints

- **Branch:** `feature/customer-dashboard-mfa`. Never commit to `develop`/`main` — a PreToolUse hook blocks it. One commit per task.
- **British English in prose and in names we own** (`enrolment`, `behaviour`, `authorise`, `unenrol`). **Never respell an external name:** the Supabase API is `enroll` / `unenroll` / `listFactors` / `factorId`, and those spellings stay exactly as the SDK defines them. This is the repo rule in `CLAUDE.md` → Naming, and it deliberately overrides the global American-English default.
- **Comment on what you change** (`~/.claude/rules/comment-on-changes.md`): new modules get a header explaining *why*, and any comment you invalidate gets fixed in the same commit.
- **`getCurrentProfile()`'s behaviour must not change.** It is shared with `/admin`. Task 3 extracts a helper out of it; that extraction must be behaviour-preserving and its existing tests must pass untouched.
- **Two gotchas that will bite you, both recorded from real sessions:**
  - A PostToolUse quality hook **typechecks every `.ts`/`.tsx` edit**, so you cannot sit in a red-compile state. When a step says "run the test and watch it fail", the hook's own error on the *test* file is that failure signal. Do not try to silence it; create the module in the next step.
  - `next build` will fail in this worktree until you run `npm ci` here. `npm test`, `npm run typecheck` and `npm run lint` resolve from the parent checkout and work without it.
- **Per-task verification:** `npx vitest run <file>`. **Before the PR:** `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.
- **No new Supabase schema.** Supabase owns `auth.mfa_factors`. Task 7 adds one **comment-only** migration. Let CI apply it — hand-applying to the shared `quibo-test` project is what causes migration-history drift.
- **Do not attest Plaid item 4.** `CUSTOMER_MFA_REQUIRED` ships `false`; see the spec's "What this does not let us claim".

---

### Task 1: Config gates

**Files:**
- Create: `config/mfa.ts`
- Modify: `lib/env.ts` — declare `CUSTOMER_MFA_ENABLED` and `CUSTOMER_MFA_REQUIRED` on `AppEnv`
- Test: `config/mfa.test.ts`

**Interfaces:**
- Consumes: `readEnv` from `@/lib/env`.

> `readEnv` takes `keyof AppEnv`, not `string`, so **both vars must be declared on the `AppEnv` interface in `lib/env.ts` or this task does not typecheck** (`TS2345: not assignable to parameter of type 'keyof AppEnv'`). The unit test mocks `@/lib/env`, so it passes green without them — the failure only surfaces at `npm run typecheck`. Declare them with the same doc-comment style as `CUSTOMER_DASHBOARD_ENABLED`.
- Produces: `CUSTOMER_MFA_ENABLED: boolean`, `CUSTOMER_MFA_REQUIRED: boolean`.

- [ ] **Step 1: Write the failing test**

`config/mfa.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";

// Both flags are module-level constants computed ONCE from readEnv at import
// time, so exercising combinations needs a fresh module registry per test via a
// dynamic import — same reason as config/customer-dashboard.test.ts.
const state = vi.hoisted(() => ({
  enabled: undefined as string | undefined,
  required: undefined as string | undefined,
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => {
    if (key === "CUSTOMER_MFA_ENABLED") return state.enabled;
    if (key === "CUSTOMER_MFA_REQUIRED") return state.required;
    return undefined;
  },
}));

afterEach(() => {
  state.enabled = undefined;
  state.required = undefined;
  vi.resetModules();
});

describe("CUSTOMER_MFA_ENABLED", () => {
  it("defaults off when unset", async () => {
    const { CUSTOMER_MFA_ENABLED } = await import("./mfa");
    expect(CUSTOMER_MFA_ENABLED).toBe(false);
  });

  it('turns on only for the exact string "true"', async () => {
    state.enabled = "true";
    const { CUSTOMER_MFA_ENABLED } = await import("./mfa");
    expect(CUSTOMER_MFA_ENABLED).toBe(true);
  });

  it("stays off for a truthy-looking typo", async () => {
    state.enabled = "1";
    const { CUSTOMER_MFA_ENABLED } = await import("./mfa");
    expect(CUSTOMER_MFA_ENABLED).toBe(false);
  });
});

describe("CUSTOMER_MFA_REQUIRED", () => {
  it("is on only when both flags are set", async () => {
    state.enabled = "true";
    state.required = "true";
    const { CUSTOMER_MFA_REQUIRED } = await import("./mfa");
    expect(CUSTOMER_MFA_REQUIRED).toBe(true);
  });

  it("defaults off when only the surface is enabled", async () => {
    state.enabled = "true";
    const { CUSTOMER_MFA_REQUIRED } = await import("./mfa");
    expect(CUSTOMER_MFA_REQUIRED).toBe(false);
  });

  // The load-bearing degradation: REQUIRED without ENABLED would demand a
  // factor from every customer while offering no page on which to enrol one,
  // locking everyone out of their own refund. It degrades to "not required".
  it("degrades to false when required is set but the surface is dark", async () => {
    state.required = "true";
    const { CUSTOMER_MFA_REQUIRED } = await import("./mfa");
    expect(CUSTOMER_MFA_REQUIRED).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run config/mfa.test.ts`
Expected: FAIL — cannot resolve `./mfa`.

- [ ] **Step 3: Write the implementation**

`config/mfa.ts`:

```ts
/**
 * ============================================================================
 *  CUSTOMER MFA — TWO GATES, ONE OF THEM A FUNNEL DECISION
 * ============================================================================
 *
 *  Env-driven, unset ⇒ false, mirroring CUSTOMER_DASHBOARD_ENABLED
 *  (config/customer-dashboard.ts): non-secret Worker vars, so "on for staging"
 *  and "on for production" stay separate decisions.
 *
 *  WHY TWO. They answer different questions and must not be collapsed:
 *
 *   - CUSTOMER_MFA_ENABLED — does the enrolment surface exist here at all?
 *     Lets this ship dark and light staging before production, and is the
 *     retreat if lockout support load proves worse than the risk it removes.
 *
 *   - CUSTOMER_MFA_REQUIRED — must EVERY customer hold a factor? This is the
 *     one that changes the funnel: mandatory TOTP in front of a subbie who
 *     wants a tax refund is real signup friction on a self-serve journey about
 *     to take paid traffic. It is deliberately NOT ours to flip on our own —
 *     it waits on what Plaid actually requires for attestation 4. It is also
 *     the ONLY thing that makes that attestation tickable; see the spec.
 *
 *  NEITHER FLAG GATES PER-USER ENFORCEMENT. A customer holding a verified
 *  factor is challenged regardless — see lib/auth/mfa-gate.ts. Switching
 *  CUSTOMER_MFA_ENABLED back off withdraws the enrolment UI; it must never
 *  silently downgrade someone who already relies on the factor they enrolled.
 *
 *  SERVER-SIDE ONLY, like every flag in config/.
 * ============================================================================
 */

import { readEnv } from "@/lib/env";

/** Whether the customer MFA enrolment surface exists in this environment. */
export const CUSTOMER_MFA_ENABLED = readEnv("CUSTOMER_MFA_ENABLED") === "true";

const REQUIRED_REQUESTED = readEnv("CUSTOMER_MFA_REQUIRED") === "true";

/**
 * Whether every customer must hold a factor. DERIVED, and deliberately so:
 * REQUIRED without ENABLED would demand a factor while offering no route to
 * enrol one, so it degrades to false rather than bricking the dashboard. Same
 * fail-toward-answerable choice incomeTaxBandsFor makes for a closed rates
 * gate — and note the direction: failing "closed" here would lock every
 * customer out of their own refund, which is an outage, not a control.
 */
export const CUSTOMER_MFA_REQUIRED = REQUIRED_REQUESTED && CUSTOMER_MFA_ENABLED;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run config/mfa.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add config/mfa.ts config/mfa.test.ts
git commit -m "feat(mfa): add the two customer MFA gates, both default-closed"
```

---

### Task 2: The pure decision function

**Files:**
- Create: `lib/auth/mfa-gate.ts`
- Test: `lib/auth/mfa-gate.test.ts`

**Interfaces:**
- Consumes: nothing. **This module imports no Supabase and does no I/O** — that is the point of it.
- Produces:
  - `type AssuranceLevel = "aal1" | "aal2"`
  - `type GateDecision = "allow" | "challenge" | "enrol"`
  - `interface FactorLike { readonly status: string }`
  - `hasVerifiedFactor(factors: readonly FactorLike[] | null | undefined): boolean`
  - `assuranceLevelFrom(claim: unknown): AssuranceLevel`
  - `customerGateDecision(input: { enrolled: boolean; level: AssuranceLevel; required: boolean }): GateDecision`

- [ ] **Step 1: Write the failing test**

`lib/auth/mfa-gate.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  assuranceLevelFrom,
  customerGateDecision,
  hasVerifiedFactor,
} from "./mfa-gate";

describe("hasVerifiedFactor", () => {
  it("is false with no factors at all", () => {
    expect(hasVerifiedFactor([])).toBe(false);
    expect(hasVerifiedFactor(undefined)).toBe(false);
    expect(hasVerifiedFactor(null)).toBe(false);
  });

  it("is true for a verified factor", () => {
    expect(hasVerifiedFactor([{ status: "verified" }])).toBe(true);
  });

  // THE LOCKOUT GUARD. A customer who opened the QR code and closed the tab
  // holds an unverified factor. Counting it as enrolled would challenge them
  // for a code no authenticator app is generating — locking them out of their
  // own tax return with no way back.
  it("ignores an unverified factor", () => {
    expect(hasVerifiedFactor([{ status: "unverified" }])).toBe(false);
  });

  it("is true when a verified factor sits alongside an unverified one", () => {
    expect(
      hasVerifiedFactor([{ status: "unverified" }, { status: "verified" }]),
    ).toBe(true);
  });
});

describe("assuranceLevelFrom", () => {
  it("reads aal2", () => {
    expect(assuranceLevelFrom("aal2")).toBe("aal2");
  });

  // Supabase's own rule: a JWT with no aal claim is aal1. Anything we do not
  // recognise degrades the same way, which fails safe — an unrecognised value
  // means an enrolled customer is challenged rather than waved through.
  it("treats a missing or unrecognised claim as aal1", () => {
    expect(assuranceLevelFrom(undefined)).toBe("aal1");
    expect(assuranceLevelFrom(null)).toBe("aal1");
    expect(assuranceLevelFrom("aal1")).toBe("aal1");
    expect(assuranceLevelFrom("aal3")).toBe("aal1");
    expect(assuranceLevelFrom(2)).toBe("aal1");
  });
});

describe("customerGateDecision", () => {
  it("allows an unenrolled customer when MFA is optional — today's behaviour", () => {
    expect(
      customerGateDecision({ enrolled: false, level: "aal1", required: false }),
    ).toBe("allow");
  });

  it("routes an unenrolled customer to enrolment when MFA is mandatory", () => {
    expect(
      customerGateDecision({ enrolled: false, level: "aal1", required: true }),
    ).toBe("enrol");
  });

  // THE LOAD-BEARING ROW. A verified factor is enforced whether or not MFA is
  // mandatory. Without this, "optional MFA" means the factor exists and
  // protects nothing — the exact failure the task note warned about.
  it("challenges an enrolled customer at aal1 even when MFA is optional", () => {
    expect(
      customerGateDecision({ enrolled: true, level: "aal1", required: false }),
    ).toBe("challenge");
  });

  it("challenges an enrolled customer at aal1 when MFA is mandatory", () => {
    expect(
      customerGateDecision({ enrolled: true, level: "aal1", required: true }),
    ).toBe("challenge");
  });

  it("allows an enrolled customer who has presented the second factor", () => {
    expect(
      customerGateDecision({ enrolled: true, level: "aal2", required: false }),
    ).toBe("allow");
    expect(
      customerGateDecision({ enrolled: true, level: "aal2", required: true }),
    ).toBe("allow");
  });

  // aal2 WITHOUT a factor is reachable, not hypothetical: enrol, reach aal2,
  // then unenrol. The session keeps the assurance level it earned while the
  // factor it earned it with is gone.
  //
  // So the level must not be read as evidence of a factor. Under mandatory MFA
  // that customer owes a new one — answering "allow" here would let them sit
  // indefinitely with no factor, which is the hole in mandatory mode.
  it("asks a customer who unenrolled mid-session to enrol again when mandatory", () => {
    expect(
      customerGateDecision({ enrolled: false, level: "aal2", required: true }),
    ).toBe("enrol");
  });

  it("allows a customer who unenrolled mid-session while MFA is optional", () => {
    expect(
      customerGateDecision({ enrolled: false, level: "aal2", required: false }),
    ).toBe("allow");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/auth/mfa-gate.test.ts`
Expected: FAIL — cannot resolve `./mfa-gate`.

- [ ] **Step 3: Write the implementation**

`lib/auth/mfa-gate.ts`:

```ts
/**
 * The customer MFA decision — PURE, no I/O, no Supabase import.
 *
 * Three inputs in, one of three answers out. It lives apart from the code that
 * reads those inputs so the rule can be asserted exhaustively without a network
 * or a session, the same way isSupportedTaxRegion and allowanceTreatment are
 * kept separate from their callers.
 *
 * ENFORCEMENT IS APP-LAYER HERE, NOT RLS, and that is not a shortcut. The
 * standard Supabase advice is a restrictive policy keyed on the aal claim, but
 * every table in this project has RLS enabled with NO policies and all reads go
 * through the service-role client (lib/supabase/server.ts), which bypasses RLS
 * entirely. Such a policy would protect nothing while looking exactly like the
 * control an attestation describes.
 */

/** The two assurance levels Supabase recognises. */
export type AssuranceLevel = "aal1" | "aal2";

/**
 * What the caller should do:
 *  - allow      — serve the request
 *  - challenge  — a verified factor exists but has not been presented
 *  - enrol      — MFA is mandatory and this customer holds no factor yet
 */
export type GateDecision = "allow" | "challenge" | "enrol";

/** The one field of Supabase's `Factor` this decision depends on. */
export interface FactorLike {
  readonly status: string;
}

/**
 * Whether the user holds a factor we should enforce.
 *
 * VERIFIED ONLY. An abandoned enrolment leaves an `unverified` factor behind,
 * and treating that as enrolled would challenge someone for a code nothing is
 * generating — locking them out of their own return with no self-service way
 * back. Factor type is deliberately not filtered: any verified second factor
 * is a second factor.
 */
export function hasVerifiedFactor(
  factors: readonly FactorLike[] | null | undefined,
): boolean {
  return (factors ?? []).some((factor) => factor.status === "verified");
}

/**
 * Normalise the JWT's `aal` claim. Supabase's rule is that a JWT without the
 * claim is aal1; anything unrecognised degrades the same way, which fails safe
 * — an enrolled customer gets challenged rather than waved through.
 */
export function assuranceLevelFrom(claim: unknown): AssuranceLevel {
  return claim === "aal2" ? "aal2" : "aal1";
}

/**
 * The rule. Note the ordering: enrolment is checked BEFORE `required`, because
 * a customer who opted in must be protected even while MFA is optional for
 * everyone else. Reversing these two lines is what turns this feature into
 * security theatre.
 */
export function customerGateDecision({
  enrolled,
  level,
  required,
}: {
  enrolled: boolean;
  level: AssuranceLevel;
  required: boolean;
}): GateDecision {
  if (enrolled) return level === "aal2" ? "allow" : "challenge";
  return required ? "enrol" : "allow";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/auth/mfa-gate.test.ts`
Expected: PASS (12 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/auth/mfa-gate.ts lib/auth/mfa-gate.test.ts
git commit -m "feat(mfa): add the pure customer MFA gate decision"
```

---

### Task 3: Server-side gates

**Files:**
- Modify: `lib/admin/session.ts` — extract `profileForUserId` out of `getCurrentProfile` (behaviour-preserving).
- Create: `lib/auth/customer-session.ts`
- Test: `lib/auth/customer-session.test.ts`

**Interfaces:**
- Consumes: `CUSTOMER_MFA_REQUIRED` (Task 1); `customerGateDecision`, `hasVerifiedFactor`, `assuranceLevelFrom`, `GateDecision` (Task 2); `Profile`, `profileForUserId` (this task); `createAuthServerClient`.
- Produces:
  - `type CustomerGate = { signedIn: false } | { signedIn: true; profile: Profile; decision: GateDecision }`
  - `readCustomerGate(): Promise<CustomerGate>`
  - `requireCustomerSession(): Promise<Profile>` — redirects; for Server Components.
  - `type CustomerApiGate = { ok: true; profile: Profile } | { ok: false; response: NextResponse }`
  - `requireCustomerApiSession(): Promise<CustomerApiGate>` — 401/403; for Route Handlers.
  - From `lib/admin/session.ts`: `profileForUserId(user: { id: string; email?: string | null }): Promise<Profile | null>`

- [ ] **Step 1: Extract `profileForUserId`, keeping `getCurrentProfile` identical**

In `lib/admin/session.ts`, replace the body of `getCurrentProfile` so the profile lookup lives in its own exported function. Nothing about the observable behaviour changes — same service-role read, same least-privilege fallback:

```ts
/**
 * Resolve a Profile for an already-authenticated auth user.
 *
 * Extracted from getCurrentProfile so the customer MFA gate
 * (lib/auth/customer-session.ts) can reuse the role lookup without a SECOND
 * getUser() round trip — it needs the raw user anyway, for `factors`. Returns
 * null only when the service-role client is unconfigured; a missing profiles
 * row falls back to the least-privilege `user` role exactly as before.
 */
export async function profileForUserId(user: {
  id: string;
  email?: string | null;
}): Promise<Profile | null> {
  const svc = getServiceSupabase();
  if (!svc) return null;

  const { data } = await svc
    .from("profiles")
    .select("id, email, role, display_name, avatar_url")
    .eq("id", user.id)
    .single();

  if (!data) {
    // Safe default: authenticated but no profile row ⇒ least privilege.
    return {
      id: user.id,
      email: user.email ?? null,
      role: "user",
      display_name: null,
      avatar_url: null,
    };
  }
  return {
    id: data.id,
    email: data.email,
    role: data.role as AppRole,
    display_name: data.display_name,
    avatar_url: data.avatar_url,
  };
}

export async function getCurrentProfile(): Promise<Profile | null> {
  const auth = await createAuthServerClient();
  if (!auth) return null;

  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return null;

  return profileForUserId(user);
}
```

- [ ] **Step 2: Prove the extraction changed nothing**

Run: `npx vitest run lib/admin app/dashboard app/api/dashboard app/auth`
Expected: PASS, with **no test file edited**. If anything fails, the extraction was not behaviour-preserving — revert and redo it rather than adjusting a test.

- [ ] **Step 3: Write the failing test for the gates**

`lib/auth/customer-session.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

// The gate reads three things: the auth user (identity + factors), the verified
// aal claim, and the profile. All three are mocked so the decision wiring is
// what is under test — the decision itself is already covered exhaustively in
// lib/auth/mfa-gate.test.ts.
const state = vi.hoisted(() => ({
  user: null as { id: string; email: string; factors?: { status: string }[] } | null,
  aal: "aal1" as string | undefined,
  required: false,
  redirectedTo: null as string | null,
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    state.redirectedTo = path;
    // The real redirect() throws to halt rendering; mimic that so code after a
    // redirect does not run in the test either.
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));

vi.mock("@/config/mfa", () => ({
  get CUSTOMER_MFA_REQUIRED() {
    return state.required;
  },
}));

vi.mock("@/lib/supabase/auth-server", () => ({
  createAuthServerClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user } }),
      getClaims: async () => ({ data: { claims: { aal: state.aal } } }),
    },
  }),
}));

vi.mock("@/lib/admin/session", () => ({
  profileForUserId: async (user: { id: string; email: string }) => ({
    id: user.id,
    email: user.email,
    role: "user",
    display_name: null,
    avatar_url: null,
  }),
}));

beforeEach(() => {
  state.user = null;
  state.aal = "aal1";
  state.required = false;
  state.redirectedTo = null;
});

const SIGNED_IN = { id: "u1", email: "subbie@example.com" };

describe("readCustomerGate", () => {
  it("reports not signed in when there is no user", async () => {
    const { readCustomerGate } = await import("./customer-session");
    expect(await readCustomerGate()).toEqual({ signedIn: false });
  });

  it("allows an unenrolled customer while MFA is optional", async () => {
    state.user = { ...SIGNED_IN, factors: [] };
    const { readCustomerGate } = await import("./customer-session");
    const gate = await readCustomerGate();
    expect(gate.signedIn && gate.decision).toBe("allow");
  });

  it("challenges an enrolled customer sitting at aal1", async () => {
    state.user = { ...SIGNED_IN, factors: [{ status: "verified" }] };
    const { readCustomerGate } = await import("./customer-session");
    const gate = await readCustomerGate();
    expect(gate.signedIn && gate.decision).toBe("challenge");
  });

  it("allows an enrolled customer who reached aal2", async () => {
    state.user = { ...SIGNED_IN, factors: [{ status: "verified" }] };
    state.aal = "aal2";
    const { readCustomerGate } = await import("./customer-session");
    const gate = await readCustomerGate();
    expect(gate.signedIn && gate.decision).toBe("allow");
  });

  it("asks an unenrolled customer to enrol when MFA is mandatory", async () => {
    state.user = { ...SIGNED_IN, factors: [] };
    state.required = true;
    const { readCustomerGate } = await import("./customer-session");
    const gate = await readCustomerGate();
    expect(gate.signedIn && gate.decision).toBe("enrol");
  });
});

describe("requireCustomerSession", () => {
  it("sends a signed-out visitor to /login", async () => {
    const { requireCustomerSession } = await import("./customer-session");
    await expect(requireCustomerSession()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(state.redirectedTo).toBe("/login");
  });

  it("sends an enrolled customer at aal1 to the challenge", async () => {
    state.user = { ...SIGNED_IN, factors: [{ status: "verified" }] };
    const { requireCustomerSession } = await import("./customer-session");
    await expect(requireCustomerSession()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(state.redirectedTo).toBe("/login/verify");
  });

  it("sends a customer owing enrolment to the security page", async () => {
    state.user = { ...SIGNED_IN, factors: [] };
    state.required = true;
    const { requireCustomerSession } = await import("./customer-session");
    await expect(requireCustomerSession()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(state.redirectedTo).toBe("/dashboard/security");
  });

  it("returns the profile when the gate allows", async () => {
    state.user = { ...SIGNED_IN, factors: [] };
    const { requireCustomerSession } = await import("./customer-session");
    const profile = await requireCustomerSession();
    expect(profile.email).toBe("subbie@example.com");
    expect(state.redirectedTo).toBeNull();
  });
});

describe("requireCustomerApiSession", () => {
  it("401s a signed-out caller", async () => {
    const { requireCustomerApiSession } = await import("./customer-session");
    const gate = await requireCustomerApiSession();
    expect(gate.ok).toBe(false);
    if (!gate.ok) {
      expect(gate.response.status).toBe(401);
      await expect(gate.response.json()).resolves.toEqual({
        error: "unauthenticated",
      });
    }
  });

  // A route must never redirect — an XHR would follow it and get HTML.
  it("403s an enrolled caller who has not presented the factor", async () => {
    state.user = { ...SIGNED_IN, factors: [{ status: "verified" }] };
    const { requireCustomerApiSession } = await import("./customer-session");
    const gate = await requireCustomerApiSession();
    expect(gate.ok).toBe(false);
    if (!gate.ok) {
      expect(gate.response.status).toBe(403);
      await expect(gate.response.json()).resolves.toEqual({
        error: "mfa_required",
      });
    }
    expect(state.redirectedTo).toBeNull();
  });

  it("passes an allowed caller through with their profile", async () => {
    state.user = { ...SIGNED_IN, factors: [] };
    const { requireCustomerApiSession } = await import("./customer-session");
    const gate = await requireCustomerApiSession();
    expect(gate.ok).toBe(true);
    if (gate.ok) expect(gate.profile.email).toBe("subbie@example.com");
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npx vitest run lib/auth/customer-session.test.ts`
Expected: FAIL — cannot resolve `./customer-session`.

- [ ] **Step 5: Write the implementation**

`lib/auth/customer-session.ts`:

```ts
/**
 * The customer surface's access gate — identity AND assurance level.
 *
 * WHY THIS IS NOT getCurrentProfile(). That function is shared with /admin, and
 * teaching it about MFA would change staff behaviour as a side effect of a
 * customer feature. This composes it instead: one getUser() for identity and
 * `factors`, one getClaims() for a VERIFIED aal, then the pure decision.
 *
 * WHY getClaims() RATHER THAN mfa.getAuthenticatorAssuranceLevel(). The latter
 * avoids a call by decoding the local session, and would very probably be safe
 * here because getUser() has already validated that same token. getClaims()
 * verifies the JWT itself (locally via WebCrypto on asymmetric signing keys),
 * and an auth gate should read a verified claim rather than depend on a chain
 * of reasoning about why an unverified decode happens to be sound.
 *
 * TWO WRAPPERS, because pages and routes must fail differently: a Server
 * Component redirects, a Route Handler returns a status. A route that
 * redirected would hand an XHR caller HTML for its JSON.
 *
 * ENFORCEMENT LIVES ONLY HERE. /auth/callback deliberately still redirects to
 * signedInHomePath() and lets the destination's gate bounce an enrolled
 * customer to the challenge — one hop for a single enforcement point, the same
 * reasoning that route already records for writing `signed_in` in exactly one
 * place, "or the two copies drift".
 */

import "server-only";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { CUSTOMER_MFA_REQUIRED } from "@/config/mfa";
import { type Profile, profileForUserId } from "@/lib/admin/session";
import {
  assuranceLevelFrom,
  customerGateDecision,
  type GateDecision,
  hasVerifiedFactor,
} from "@/lib/auth/mfa-gate";
import { createAuthServerClient } from "@/lib/supabase/auth-server";

export type CustomerGate =
  | { signedIn: false }
  | { signedIn: true; profile: Profile; decision: GateDecision };

/**
 * Resolve who this is and what they still owe. A discriminated union rather
 * than a nullable profile plus a decision, so no caller can read a decision
 * that was never about anybody.
 */
export async function readCustomerGate(): Promise<CustomerGate> {
  const auth = await createAuthServerClient();
  if (!auth) return { signedIn: false };

  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return { signedIn: false };

  const profile = await profileForUserId(user);
  // Unconfigured service role. Signed-out is the safe reading: it sends the
  // visitor to /login rather than serving a page whose role we cannot resolve.
  if (!profile) return { signedIn: false };

  const { data: claimsData } = await auth.auth.getClaims();
  const level = assuranceLevelFrom(
    (claimsData?.claims as { aal?: unknown } | undefined)?.aal,
  );

  return {
    signedIn: true,
    profile,
    decision: customerGateDecision({
      enrolled: hasVerifiedFactor(user.factors),
      level,
      required: CUSTOMER_MFA_REQUIRED,
    }),
  };
}

/** Gate a customer Server Component. Redirects; returns the profile on allow. */
export async function requireCustomerSession(): Promise<Profile> {
  const gate = await readCustomerGate();
  if (!gate.signedIn) redirect("/login");
  if (gate.decision === "challenge") redirect("/login/verify");
  if (gate.decision === "enrol") redirect("/dashboard/security");
  return gate.profile;
}

export type CustomerApiGate =
  | { ok: true; profile: Profile }
  | { ok: false; response: NextResponse };

/**
 * Gate a customer Route Handler. Mirrors requireAdminApi's shape so call sites
 * read the same: `if (!gate.ok) return gate.response;`.
 */
export async function requireCustomerApiSession(): Promise<CustomerApiGate> {
  const gate = await readCustomerGate();
  if (!gate.signedIn) {
    return {
      ok: false,
      response: NextResponse.json({ error: "unauthenticated" }, { status: 401 }),
    };
  }
  if (gate.decision !== "allow") {
    // 403, not 401: they ARE authenticated, they just have not presented the
    // factor. A 401 would invite the client to re-run sign-in, which would
    // land them back here at aal1.
    return {
      ok: false,
      response: NextResponse.json({ error: "mfa_required" }, { status: 403 }),
    };
  }
  return { ok: true, profile: gate.profile };
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run lib/auth/customer-session.test.ts`
Expected: PASS (12 tests).

- [ ] **Step 7: Commit**

```bash
git add lib/admin/session.ts lib/auth/customer-session.ts lib/auth/customer-session.test.ts
git commit -m "feat(mfa): add the customer session gate for pages and routes"
```

---

### Task 4: The challenge step at sign-in

Built **before** the gate is wired (Task 6) so its redirect target exists the moment enforcement turns on.

**Files:**
- Create: `app/login/verify/page.tsx`
- Create: `components/auth/MfaChallengeForm.tsx`
- Test: `components/auth/MfaChallengeForm.test.tsx`

**Interfaces:**
- Consumes: `readCustomerGate` (Task 3); `AUTH_SURFACE_ENABLED`; `getSupabaseAnonConfig`; `signedInHomePath`; `createAuthBrowserClient`.
- Produces: `MfaChallengeForm({ url, anonKey }: { url: string; anonKey: string })`.

- [ ] **Step 1: Write the failing component test**

`components/auth/MfaChallengeForm.test.tsx`:

```tsx
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MfaChallengeForm } from "./MfaChallengeForm";

const state = vi.hoisted(() => ({
  factors: { totp: [{ id: "factor-1" }] } as { totp: { id: string }[] },
  verifyError: null as { message: string } | null,
  replacedWith: null as string | null,
  challengeArgs: null as { factorId: string; code: string } | null,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: (path: string) => {
      state.replacedWith = path;
    },
    refresh: () => {},
  }),
}));

vi.mock("@/lib/supabase/auth-browser", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      mfa: {
        listFactors: async () => ({ data: state.factors, error: null }),
        challengeAndVerify: async (args: {
          factorId: string;
          code: string;
        }) => {
          state.challengeArgs = args;
          return { data: null, error: state.verifyError };
        },
      },
    },
  }),
}));

vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));

beforeEach(() => {
  state.factors = { totp: [{ id: "factor-1" }] };
  state.verifyError = null;
  state.replacedWith = null;
  state.challengeArgs = null;
});

describe("MfaChallengeForm", () => {
  it("verifies the code against the enrolled factor and lands on the dashboard", async () => {
    render(<MfaChallengeForm url="https://x.supabase.co" anonKey="anon" />);
    await userEvent.type(screen.getByLabelText(/code/i), "123456");
    await userEvent.click(screen.getByRole("button", { name: /verify/i }));

    await waitFor(() => {
      expect(state.challengeArgs).toEqual({
        factorId: "factor-1",
        code: "123456",
      });
    });
    expect(state.replacedWith).toBe("/dashboard");
  });

  it("keeps the customer on the form and explains a wrong code", async () => {
    state.verifyError = { message: "Invalid TOTP code entered" };
    render(<MfaChallengeForm url="https://x.supabase.co" anonKey="anon" />);
    await userEvent.type(screen.getByLabelText(/code/i), "000000");
    await userEvent.click(screen.getByRole("button", { name: /verify/i }));

    expect(await screen.findByText(/didn't match/i)).toBeInTheDocument();
    expect(state.replacedWith).toBeNull();
  });

  // The recovery signpost. Someone whose factor has vanished must be told where
  // to go, not left retyping codes into a form that cannot succeed.
  it("points a customer with no factor at support", async () => {
    state.factors = { totp: [] };
    render(<MfaChallengeForm url="https://x.supabase.co" anonKey="anon" />);
    await userEvent.type(screen.getByLabelText(/code/i), "123456");
    await userEvent.click(screen.getByRole("button", { name: /verify/i }));

    expect(await screen.findByText(/get in touch/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/auth/MfaChallengeForm.test.tsx`
Expected: FAIL — cannot resolve `./MfaChallengeForm`.

- [ ] **Step 3: Write the component**

`components/auth/MfaChallengeForm.tsx`:

```tsx
"use client";

/**
 * The second-factor challenge. Shown only when the gate says `challenge` —
 * i.e. this customer holds a verified factor and is still at aal1.
 *
 * It runs on the BROWSER client on purpose. challengeAndVerify rewrites the
 * session cookie with an aal2 token, and it has to be the cookie the browser
 * holds, because that is what the server reads on the next request. This is the
 * same mechanism LoginForm already relies on for the magic-link session.
 *
 * The factor id is looked up rather than passed in: the server knows the
 * customer is enrolled, but the id is not secret and fetching it here keeps the
 * page from having to thread one more prop through for no gain.
 */

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { track } from "@/lib/analytics/track";
import { createAuthBrowserClient } from "@/lib/supabase/auth-browser";

type Status = "idle" | "verifying" | "error";

export function MfaChallengeForm({
  url,
  anonKey,
}: {
  url: string;
  anonKey: string;
}) {
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const router = useRouter();

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setStatus("verifying");
    setMessage(null);

    const supabase = createAuthBrowserClient(url, anonKey);
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const factorId = factors?.totp?.[0]?.id;

    if (!factorId) {
      // Nothing to challenge against. Recovery is a human step — Supabase
      // returns no recovery codes, so an admin must clear the factor.
      setStatus("error");
      setMessage(
        "We can't find your authenticator app. Please get in touch and we'll get you back in.",
      );
      return;
    }

    const { error } = await supabase.auth.mfa.challengeAndVerify({
      factorId,
      code: code.trim(),
    });

    if (error) {
      setStatus("error");
      setMessage(
        "That code didn't match. Codes change every 30 seconds, so try the one showing now.",
      );
      void track("mfa_challenge_failed");
      return;
    }

    // The refreshed aal2 cookie is written; replace() re-renders the dashboard
    // server-side so its gate reads the new level.
    router.replace("/dashboard");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <div className="space-y-2">
        <h2 className="text-2xl font-semibold tracking-tight">
          Enter your code
        </h2>
        <p className="text-sm text-muted-foreground">
          Open your authenticator app and enter the 6-digit code for Quibo.
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="mfa-code">6-digit code</Label>
        <Input
          id="mfa-code"
          name="code"
          // Numeric keypad on mobile; most subbies are on a phone.
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      </div>
      {message ? (
        <p className="text-sm text-destructive" role="alert">
          {message}
        </p>
      ) : null}
      <Button type="submit" disabled={status === "verifying" || code.length < 6}>
        {status === "verifying" ? "Verifying…" : "Verify"}
      </Button>
    </form>
  );
}
```

- [ ] **Step 4: Write the page**

`app/login/verify/page.tsx`:

```tsx
/**
 * The challenge screen. Sits under /login rather than /dashboard because it is
 * part of signing in — the customer is authenticated but not yet assured, and
 * /dashboard's own gate is what sent them here.
 *
 * It refuses to render in any other state: someone already at aal2 would be
 * staring at a form that cannot advance them, and an unenrolled visitor has no
 * code to type. Both go to their home instead.
 */

import { notFound, redirect } from "next/navigation";
import { MfaChallengeForm } from "@/components/auth/MfaChallengeForm";
import { AUTH_SURFACE_ENABLED } from "@/config/auth-surface";
import { signedInHomePath } from "@/lib/auth/home-path";
import { readCustomerGate } from "@/lib/auth/customer-session";
import { getSupabaseAnonConfig } from "@/lib/supabase/auth-server";

// Auth state is per-request; never cache this page.
export const dynamic = "force-dynamic";

export default async function VerifyPage() {
  if (!AUTH_SURFACE_ENABLED) notFound();

  const gate = await readCustomerGate();
  if (!gate.signedIn) redirect("/login");
  if (gate.decision !== "challenge") {
    redirect(signedInHomePath(gate.profile.role));
  }

  const cfg = getSupabaseAnonConfig();

  return (
    <main className="flex min-h-svh items-center justify-center p-6 sm:p-10">
      <div className="w-full max-w-sm">
        {cfg ? (
          <MfaChallengeForm url={cfg.url} anonKey={cfg.anonKey} />
        ) : (
          <p className="text-sm text-destructive">
            Sign-in is not configured in this environment.
          </p>
        )}
      </div>
    </main>
  );
}
```

- [ ] **Step 5: Run tests and typecheck**

Run: `npx vitest run components/auth/MfaChallengeForm.test.tsx`
Expected: PASS (3 tests).
Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add app/login/verify/page.tsx components/auth/MfaChallengeForm.tsx components/auth/MfaChallengeForm.test.tsx
git commit -m "feat(mfa): add the second-factor challenge step at sign-in"
```

---

### Task 5: The enrolment surface

**Files:**
- Create: `app/dashboard/security/page.tsx`
- Create: `components/dashboard/MfaEnrolment.tsx`
- Test: `components/dashboard/MfaEnrolment.test.tsx`

**Interfaces:**
- Consumes: `readCustomerGate` (Task 3); `CUSTOMER_MFA_ENABLED` (Task 1); `CUSTOMER_DASHBOARD_ENABLED`; `getSupabaseAnonConfig`; `createAuthBrowserClient`.
- Produces: `MfaEnrolment({ url, anonKey }: { url: string; anonKey: string })`.

- [ ] **Step 1: Write the failing component test**

`components/dashboard/MfaEnrolment.test.tsx`:

```tsx
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MfaEnrolment } from "./MfaEnrolment";

const state = vi.hoisted(() => ({
  totp: [] as { id: string; friendly_name?: string }[],
  verifyError: null as { message: string } | null,
  unenrolled: null as string | null,
  refreshed: false,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: () => {
      state.refreshed = true;
    },
  }),
}));

vi.mock("@/lib/supabase/auth-browser", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      mfa: {
        listFactors: async () => ({ data: { totp: state.totp }, error: null }),
        enroll: async () => ({
          data: {
            id: "factor-new",
            totp: {
              qr_code: "<svg role='img' aria-label='QR code'></svg>",
              secret: "JBSWY3DPEHPK3PXP",
            },
          },
          error: null,
        }),
        challengeAndVerify: async () => ({
          data: null,
          error: state.verifyError,
        }),
        unenroll: async ({ factorId }: { factorId: string }) => {
          state.unenrolled = factorId;
          return { data: null, error: null };
        },
      },
    },
  }),
}));

vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));

beforeEach(() => {
  state.totp = [];
  state.verifyError = null;
  state.unenrolled = null;
  state.refreshed = false;
});

describe("MfaEnrolment", () => {
  it("walks an unenrolled customer through the QR code and a verified code", async () => {
    render(<MfaEnrolment url="https://x.supabase.co" anonKey="anon" />);

    await userEvent.click(
      await screen.findByRole("button", { name: /set up/i }),
    );

    // The manual-entry secret must be shown too: plenty of subbies scan on the
    // same phone they are browsing on, where there is no second camera.
    expect(await screen.findByText(/JBSWY3DPEHPK3PXP/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/code/i), "123456");
    await userEvent.click(screen.getByRole("button", { name: /confirm/i }));

    await waitFor(() => expect(state.refreshed).toBe(true));
  });

  it("explains a wrong code without discarding the enrolment in progress", async () => {
    state.verifyError = { message: "Invalid TOTP code entered" };
    render(<MfaEnrolment url="https://x.supabase.co" anonKey="anon" />);

    await userEvent.click(
      await screen.findByRole("button", { name: /set up/i }),
    );
    await userEvent.type(await screen.findByLabelText(/code/i), "000000");
    await userEvent.click(screen.getByRole("button", { name: /confirm/i }));

    expect(await screen.findByText(/didn't match/i)).toBeInTheDocument();
    // Still on the verify step, secret still visible — a mistyped digit must
    // not mean starting the whole enrolment again.
    expect(screen.getByText(/JBSWY3DPEHPK3PXP/)).toBeInTheDocument();
  });

  it("warns about lockout before the customer commits", async () => {
    render(<MfaEnrolment url="https://x.supabase.co" anonKey="anon" />);
    expect(
      await screen.findByText(/lose access to your authenticator/i),
    ).toBeInTheDocument();
  });

  it("lets an enrolled customer remove their factor", async () => {
    state.totp = [{ id: "factor-1", friendly_name: "Phone" }];
    render(<MfaEnrolment url="https://x.supabase.co" anonKey="anon" />);

    await userEvent.click(await screen.findByRole("button", { name: /remove/i }));
    await waitFor(() => expect(state.unenrolled).toBe("factor-1"));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/dashboard/MfaEnrolment.test.tsx`
Expected: FAIL — cannot resolve `./MfaEnrolment`.

- [ ] **Step 3: Write the component**

`components/dashboard/MfaEnrolment.tsx`:

```tsx
"use client";

/**
 * TOTP enrolment and removal for a customer.
 *
 * Three states: nothing enrolled (offer setup), mid-enrolment (QR + secret +
 * confirm), enrolled (list + remove). Kept in one component because they are
 * one conversation with the customer, and splitting them would mean lifting the
 * in-progress factor id out to a parent that has no other use for it.
 *
 * THE LOCKOUT WARNING IS NOT BOILERPLATE. Supabase returns no recovery codes,
 * and sign-in here is magic-link only, so there is no password-reset path
 * either: a lost authenticator means an admin has to clear the factor by hand
 * (POST /api/admin/customers/mfa/unenrol). Saying so before someone commits is
 * the difference between a support request and a person who thinks they have
 * lost their tax refund.
 *
 * A SECOND factor is offered rather than required. Registering two
 * authenticator apps is the only self-service recovery Supabase supports, and
 * it is realistic for some subbies and not for most.
 */

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { track } from "@/lib/analytics/track";
import { createAuthBrowserClient } from "@/lib/supabase/auth-browser";

interface EnrolledFactor {
  id: string;
  friendly_name?: string;
}

interface PendingEnrolment {
  factorId: string;
  qrCode: string;
  secret: string;
}

export function MfaEnrolment({
  url,
  anonKey,
}: {
  url: string;
  anonKey: string;
}) {
  const [factors, setFactors] = useState<EnrolledFactor[]>([]);
  const [pending, setPending] = useState<PendingEnrolment | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const router = useRouter();

  const client = useCallback(
    () => createAuthBrowserClient(url, anonKey),
    [url, anonKey],
  );

  const loadFactors = useCallback(async () => {
    const { data } = await client().auth.mfa.listFactors();
    setFactors(data?.totp ?? []);
  }, [client]);

  useEffect(() => {
    void loadFactors();
  }, [loadFactors]);

  async function startEnrolment() {
    setBusy(true);
    setMessage(null);
    const { data, error } = await client().auth.mfa.enroll({
      factorType: "totp",
      friendlyName: `Authenticator ${factors.length + 1}`,
    });
    setBusy(false);
    if (error || !data) {
      setMessage("We couldn't start setup just now. Please try again.");
      return;
    }
    setPending({
      factorId: data.id,
      qrCode: data.totp.qr_code,
      secret: data.totp.secret,
    });
  }

  async function confirmEnrolment(event: React.FormEvent) {
    event.preventDefault();
    if (!pending) return;
    setBusy(true);
    setMessage(null);
    const { error } = await client().auth.mfa.challengeAndVerify({
      factorId: pending.factorId,
      code: code.trim(),
    });
    setBusy(false);
    if (error) {
      // Deliberately keep `pending` — a mistyped digit must not throw away the
      // QR code the customer has already scanned.
      setMessage(
        "That code didn't match. Codes change every 30 seconds, so try the one showing now.",
      );
      return;
    }
    setPending(null);
    setCode("");
    void track("mfa_enrolled");
    await loadFactors();
    // The session is now aal2; re-render the server components that gate on it.
    router.refresh();
  }

  async function remove(factorId: string) {
    setBusy(true);
    setMessage(null);
    const { error } = await client().auth.mfa.unenroll({ factorId });
    setBusy(false);
    if (error) {
      setMessage("We couldn't remove that just now. Please try again.");
      return;
    }
    void track("mfa_unenrolled");
    await loadFactors();
    router.refresh();
  }

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          Two-step sign-in
        </h1>
        <p className="text-sm text-muted-foreground">
          Add a code from an authenticator app on top of your email link. It
          means an email in the wrong hands isn&apos;t enough to open your
          claim.
        </p>
        <p className="text-sm text-muted-foreground">
          If you lose access to your authenticator app, get in touch — we&apos;ll
          check who you are and reset it. There are no printable backup codes,
          so the other option is adding a second app on a different device.
        </p>
      </div>

      {factors.length > 0 ? (
        <ul className="space-y-3">
          {factors.map((factor) => (
            <li
              key={factor.id}
              className="flex items-center justify-between gap-4 rounded-lg border p-4"
            >
              <span className="text-sm">
                {factor.friendly_name ?? "Authenticator app"}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void remove(factor.id)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {pending ? (
        <form onSubmit={confirmEnrolment} className="space-y-4">
          <p className="text-sm">
            Scan this with your authenticator app, then enter the code it shows.
          </p>
          {/* Supabase returns the QR as an SVG string. It is generated by the
              SDK from the enrolment response, not fetched from anywhere, so
              there is no third-party request and nothing to inline-block. */}
          <div
            className="max-w-[200px]"
            // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG built locally by the Supabase SDK from the enrol response
            dangerouslySetInnerHTML={{ __html: pending.qrCode }}
          />
          <p className="text-sm text-muted-foreground">
            Can&apos;t scan it? Enter this key by hand:{" "}
            <code className="font-mono">{pending.secret}</code>
          </p>
          <div className="space-y-2">
            <Label htmlFor="enrol-code">6-digit code</Label>
            <Input
              id="enrol-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
          <Button type="submit" disabled={busy || code.length < 6}>
            {busy ? "Checking…" : "Confirm"}
          </Button>
        </form>
      ) : (
        <Button type="button" disabled={busy} onClick={() => void startEnrolment()}>
          {factors.length > 0 ? "Set up another app" : "Set up two-step sign-in"}
        </Button>
      )}

      {message ? (
        <p className="text-sm text-destructive" role="alert">
          {message}
        </p>
      ) : null}
    </div>
  );
}
```

- [ ] **Step 4: Write the page**

`app/dashboard/security/page.tsx`:

```tsx
/**
 * Customer security settings — the enrolment surface, gated by
 * CUSTOMER_MFA_ENABLED so this whole feature can ship dark.
 *
 * NOTE WHAT IT DOES *NOT* REDIRECT ON. A `challenge` decision goes to
 * /login/verify as everywhere else, but an `enrol` decision must be served
 * here: this IS the page that resolves it, and redirecting on it would loop.
 *
 * That pairs with the flag derivation in config/mfa.ts to give the invariant
 * that keeps the two flags safe together: `enrol` is only reachable when
 * CUSTOMER_MFA_REQUIRED is true, which requires CUSTOMER_MFA_ENABLED, which is
 * what renders this page — so the gate can never send a customer to a 404.
 */

import { notFound, redirect } from "next/navigation";
import { MfaEnrolment } from "@/components/dashboard/MfaEnrolment";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { CUSTOMER_MFA_ENABLED } from "@/config/mfa";
import { readCustomerGate } from "@/lib/auth/customer-session";
import { getSupabaseAnonConfig } from "@/lib/supabase/auth-server";

export const dynamic = "force-dynamic";

export default async function SecurityPage() {
  if (!CUSTOMER_DASHBOARD_ENABLED) notFound();
  if (!CUSTOMER_MFA_ENABLED) notFound();

  const gate = await readCustomerGate();
  if (!gate.signedIn) redirect("/login");
  if (gate.decision === "challenge") redirect("/login/verify");

  const cfg = getSupabaseAnonConfig();

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col p-6 sm:p-10">
      {cfg ? (
        <MfaEnrolment url={cfg.url} anonKey={cfg.anonKey} />
      ) : (
        <p className="text-sm text-destructive">
          Two-step sign-in is not configured in this environment.
        </p>
      )}
    </main>
  );
}
```

- [ ] **Step 5: Run tests and typecheck**

Run: `npx vitest run components/dashboard/MfaEnrolment.test.tsx`
Expected: PASS (4 tests).
Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add app/dashboard/security/page.tsx components/dashboard/MfaEnrolment.tsx components/dashboard/MfaEnrolment.test.tsx
git commit -m "feat(mfa): add customer TOTP enrolment with a lockout warning"
```

---

### Task 6: Wire the gate into the customer surfaces

Both redirect targets now exist, so enforcement can turn on.

**Files:**
- Modify: `app/dashboard/page.tsx`, `app/dashboard/questions/page.tsx`, `app/dashboard/return/page.tsx`
- Modify: `app/api/dashboard/answers/route.ts`, `app/api/dashboard/authorise/route.ts`, `app/api/dashboard/bank-statements/submit/route.ts`
- Test: the existing `*.test.ts(x)` beside each of the above

**Interfaces:**
- Consumes: `requireCustomerSession`, `requireCustomerApiSession` (Task 3).
- Produces: no new exports. Behaviour change only.

- [ ] **Step 1: Read the six current guards and write down what they do**

For each of the three routes, record the exact signed-out response (status **and** body). Do not change any of them in this step.

The gate returns `401 { error: "unauthenticated" }`. If a route currently returns something different, **keep that route's own signed-out branch** and use the gate only for the MFA decision — a customer API's error contract is not ours to change inside an MFA task. Note any divergence in the PR body.

- [ ] **Step 2: Add the failing test to one route first**

In `app/api/dashboard/authorise/route.test.ts`, add a case pinning the new refusal.

Read the file first: it currently mocks `@/lib/admin/session` for `getCurrentProfile`, and after Step 4 the route will call `requireCustomerApiSession` from `@/lib/auth/customer-session` instead — so the mock target moves. Reuse this file's own request-building helper and lead-id fixture rather than the illustrative names below; the assertion is the part that is fixed:

```ts
it("403s a caller who owes a second factor", async () => {
  // Signed in, holds a verified factor, session still at aal1 — i.e. the gate
  // returns { ok: false } with the mfa_required response.
  const response = await POST(/* this file's usual signed-in request */);
  expect(response.status).toBe(403);
  await expect(response.json()).resolves.toEqual({ error: "mfa_required" });
});
```

The simplest arrangement is to mock `@/lib/auth/customer-session` directly and have `requireCustomerApiSession` return the refusal — the decision itself is already covered exhaustively by Tasks 2 and 3, so re-deriving it from fake factors here would test the same rule twice.

- [ ] **Step 3: Run it and watch it fail**

Run: `npx vitest run app/api/dashboard/authorise/route.test.ts`
Expected: FAIL — the route still returns 200/400, because nothing consults the gate yet.

- [ ] **Step 4: Swap the guard in that one route**

Replace the profile fetch with the gate. Before:

```ts
const profile = await getCurrentProfile();
```

After:

```ts
const gate = await requireCustomerApiSession();
if (!gate.ok) return gate.response;
const { profile } = gate;
```

Delete the now-dead signed-out branch **only if** Step 1 found it identical to the gate's 401. Remove the `getCurrentProfile` import if nothing else in the file uses it. Update the route's header comment: it currently says "Session-gated customer endpoint (Supabase auth cookie via getCurrentProfile…)" and that would now be wrong.

- [ ] **Step 5: Run it and watch it pass**

Run: `npx vitest run app/api/dashboard/authorise/route.test.ts`
Expected: PASS, including every pre-existing test in the file.

- [ ] **Step 6: Repeat Steps 2–5 for the two remaining routes**

`app/api/dashboard/answers/route.ts` and `app/api/dashboard/bank-statements/submit/route.ts`. Same test, same swap. The submit route takes `FormData` rather than JSON — build its request the way its own tests already do.

- [ ] **Step 7: Swap the three pages**

In each of `app/dashboard/page.tsx`, `app/dashboard/questions/page.tsx` and `app/dashboard/return/page.tsx`, replace:

```ts
const profile = await getCurrentProfile();
if (!profile) redirect("/login");
```

with:

```ts
const profile = await requireCustomerSession();
```

Leave every flag check (`CUSTOMER_DASHBOARD_ENABLED`, `EXPENSE_TAXONOMY_SIGNED_OFF`) exactly where it is — those must still run *before* the gate, so a dark environment 404s rather than redirecting to a login it does not have.

- [ ] **Step 8: Run the full suite**

Run: `npm test`
Expected: PASS. Then `npm run typecheck` and `npm run lint`.

- [ ] **Step 9: Commit**

```bash
git add app/dashboard app/api/dashboard
git commit -m "feat(mfa): enforce the customer MFA gate on every dashboard surface"
```

---

### Task 7: Admin-assisted recovery

The only way back for a customer who has lost their authenticator, because Supabase issues no recovery codes.

**Files:**
- Modify: `lib/admin/audit.ts` — add `customer_mfa_unenrolled` to `AuditAction`
- Create: `supabase/migrations/20260826120000_audit_customer_mfa_vocabulary.sql`
- Create: `app/api/admin/customers/mfa/unenrol/route.ts`
- Test: `app/api/admin/customers/mfa/unenrol/route.test.ts`

**Interfaces:**
- Consumes: `requireAdminApi` (`@/lib/admin/api-guard`), `logAdminAction` (`@/lib/admin/audit`), `isUuid` (`@/lib/admin/audit-fields`), `getServiceSupabase` (`@/lib/supabase/server`).
- Produces: `POST` handler. Request `{ userId: string, factorId: string }`. Responses: `200 { removed: true }`, `400 bad_request`, `404 not_found`, `503 audit_unavailable`, plus whatever `requireAdminApi` returns.

- [ ] **Step 1: Add the audit action**

In `lib/admin/audit.ts`, append to the `AuditAction` union, with a comment in the style of its neighbours:

```ts
  /**
   * An admin cleared a customer's MFA factor. Recorded because it is an MFA
   * BYPASS: after this, an emailed magic link alone opens that person's claim
   * again. That is the same class of event as login_link_generated — a way in
   * was created — which is why this route is fail-closed on the audit row.
   */
  | "customer_mfa_unenrolled";
```

- [ ] **Step 2: Write the comment-only migration**

`supabase/migrations/20260826120000_audit_customer_mfa_vocabulary.sql`. `comment on` is **last-writer-wins and cannot append**, so the list must be the full superset — the 16 in force plus the new one. Dropping one silently erases it from the deployed comment:

```sql
-- ---------------------------------------------------------------------------
-- Audit vocabulary: + customer_mfa_unenrolled
-- ---------------------------------------------------------------------------
--
-- An admin can now clear a customer's MFA factor
-- (POST /api/admin/customers/mfa/unenrol). Supabase issues no recovery codes
-- and customer sign-in is magic-link only, so this is the only route back for
-- someone who has lost their authenticator — and it is an MFA bypass, which is
-- why the route is fail-closed on this row.
--
-- COMMENT ONLY — no schema change, no runtime effect. admin_audit_log.action is
-- bare `text` with no CHECK constraint (a vocabulary drift would take
-- fail-closed file access down), so extending the vocabulary means restating
-- this comment and nothing else.
--
-- `comment on` is last-writer-wins and CANNOT append. This file sorts last, so
-- it decides the final comment: the list below is the full SUPERSET, being the
-- 16 restated by 20260818120000_whatsapp_thread_handled.sql plus this one.
comment on column public.admin_audit_log.action is
  'What happened: file_opened | message_sent | admin_invited | admin_role_changed | profile_updated | lead_status_changed | lead_owner_changed | lead_note_added | table_exported | signed_in | signed_out | login_link_generated | upload_link_generated | statements_parsed | categorise_proposed | thread_handled | customer_mfa_unenrolled. No CHECK constraint on purpose — see lib/admin/audit.ts.';
```

- [ ] **Step 3: Write the failing route test**

`app/api/admin/customers/mfa/unenrol/route.test.ts`, following the shape of `app/api/admin/login-link/route.test.ts`:

```ts
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  adminOk: true,
  auditOk: true,
  deleteError: null as { message: string } | null,
  deleted: null as { id: string; userId: string } | null,
  logged: null as { action: string; subjectId?: string } | null,
}));

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.adminOk
      ? {
          ok: true,
          session: {
            profile: { id: "admin-1", email: "staff@quibo.co.uk", role: "admin" },
          },
        }
      : {
          ok: false,
          response: new Response(JSON.stringify({ error: "forbidden" }), {
            status: 403,
          }),
        },
}));

vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: async (entry: { action: string; subjectId?: string }) => {
    state.logged = entry;
    return state.auditOk;
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    auth: {
      admin: {
        mfa: {
          deleteFactor: async (args: { id: string; userId: string }) => {
            state.deleted = args;
            return { data: null, error: state.deleteError };
          },
        },
      },
    },
  }),
}));

const USER_ID = "11111111-1111-1111-1111-111111111111";
const FACTOR_ID = "22222222-2222-2222-2222-222222222222";

function post(body: unknown) {
  return new NextRequest("https://quibo.co.uk/api/admin/customers/mfa/unenrol", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  state.adminOk = true;
  state.auditOk = true;
  state.deleteError = null;
  state.deleted = null;
  state.logged = null;
});

describe("POST /api/admin/customers/mfa/unenrol", () => {
  it("refuses a non-admin before doing anything", async () => {
    state.adminOk = false;
    const { POST } = await import("./route");
    const response = await POST(post({ userId: USER_ID, factorId: FACTOR_ID }));
    expect(response.status).toBe(403);
    expect(state.deleted).toBeNull();
  });

  it("400s a malformed id rather than losing the audit row to 22P02", async () => {
    const { POST } = await import("./route");
    const response = await POST(post({ userId: "not-a-uuid", factorId: FACTOR_ID }));
    expect(response.status).toBe(400);
    expect(state.deleted).toBeNull();
  });

  it("clears the factor and records who did it", async () => {
    const { POST } = await import("./route");
    const response = await POST(post({ userId: USER_ID, factorId: FACTOR_ID }));
    expect(response.status).toBe(200);
    expect(state.deleted).toEqual({ id: FACTOR_ID, userId: USER_ID });
    expect(state.logged?.action).toBe("customer_mfa_unenrolled");
    expect(state.logged?.subjectId).toBe(USER_ID);
  });

  // FAIL-CLOSED, like file-url and login-link. This route re-opens an account
  // to an emailed link alone; an untraced one must not exist.
  it("withholds the unenrolment when the audit row cannot be written", async () => {
    state.auditOk = false;
    const { POST } = await import("./route");
    const response = await POST(post({ userId: USER_ID, factorId: FACTOR_ID }));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "audit_unavailable" });
    expect(state.deleted).toBeNull();
  });

  it("404s when Supabase does not know that factor", async () => {
    state.deleteError = { message: "Factor not found" };
    const { POST } = await import("./route");
    const response = await POST(post({ userId: USER_ID, factorId: FACTOR_ID }));
    expect(response.status).toBe(404);
  });
});
```

- [ ] **Step 4: Run it and watch it fail**

Run: `npx vitest run app/api/admin/customers/mfa/unenrol/route.test.ts`
Expected: FAIL — cannot resolve `./route`.

- [ ] **Step 5: Write the route**

`app/api/admin/customers/mfa/unenrol/route.ts`:

```ts
/**
 * Admin-only: clear a customer's MFA factor.
 *
 * WHY THIS EXISTS. Supabase returns no recovery codes, and customer sign-in is
 * magic-link only, so there is no password-reset path either. Without this
 * route, a subbie who loses their phone is permanently locked out of their own
 * tax refund mid-claim — which would make shipping MFA worse than not shipping
 * it. The self-service alternative is a second authenticator, offered at
 * enrolment and taken up by few.
 *
 * ---------------------------------------------------------------------------
 * Fail-closed, like POST /api/admin/file-url and POST /api/admin/login-link.
 * ---------------------------------------------------------------------------
 * This route is an MFA BYPASS: afterwards, an emailed magic link on its own
 * opens that person's claim again. So the audit row is a precondition, not a
 * side effect — if it cannot be written, the factor is not cleared.
 *
 * ORDER INVERTS login-link's, deliberately. That route mints first because a
 * withheld link costs nothing to re-mint. Here the action is DESTRUCTIVE and
 * cannot be undone (the customer must re-enrol), so we log first and only then
 * delete: a row describing a removal that was then blocked is recoverable
 * confusion, whereas a removal with no row is the untraceable bypass this
 * policy exists to prevent.
 *
 * IDENTITY CHECKING IS NOT AUTOMATED and is not meant to be. Confirming the
 * caller really is the account holder is a human step; this route records WHICH
 * admin vouched for it, which is what makes that judgement auditable.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { isUuid } from "@/lib/admin/audit-fields";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    userId?: unknown;
    factorId?: unknown;
  } | null;

  // Read both out BEFORE the guard so isUuid's type predicate narrows them to
  // string — narrowing `body?.userId` in place would leave `body` possibly-null
  // as far as TypeScript is concerned, and the later reads would not compile.
  //
  // Guard before any work: a non-uuid would fail the audit insert with 22P02
  // and lose the row silently — the same reason login-link checks up front.
  const userId = body?.userId;
  const factorId = body?.factorId;
  if (!isUuid(userId) || !isUuid(factorId)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const svc = getServiceSupabase();
  if (!svc) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  // metadata carries the factor id and nothing else — never the customer's
  // email or any session material.
  const recorded = await logAdminAction({
    action: "customer_mfa_unenrolled",
    actor: profile,
    subjectType: "profile",
    subjectId: userId,
    metadata: { factorId },
  });

  if (!recorded) {
    console.error(
      "[audit] customer MFA unenrolment withheld — audit row could not be written",
      { actor: profile.email, target: userId },
    );
    return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  }

  const { error } = await svc.auth.admin.mfa.deleteFactor({
    id: factorId,
    userId,
  });
  if (error) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  return NextResponse.json({ removed: true });
}
```

- [ ] **Step 6: Run it and watch it pass**

Run: `npx vitest run app/api/admin/customers/mfa/unenrol/route.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 7: Commit**

```bash
git add lib/admin/audit.ts supabase/migrations/20260826120000_audit_customer_mfa_vocabulary.sql app/api/admin/customers/mfa/unenrol
git commit -m "feat(mfa): add audited admin recovery for a lost authenticator"
```

---

### Task 8: Analytics — DONE INSIDE TASK 4

> **Pulled forward during execution.** The three `track(...)` call sites are written in Tasks 4 and
> 5, so leaving the union extension until here meant a knowingly-red `npm run typecheck` at two
> intermediate commits — which the repo's **no green, no commit** rule forbids. The union was
> therefore extended in Task 4 and committed with it. The steps below are the record of what was
> done, not work still outstanding.

**Files:**
- Modify: `lib/analytics/track.ts` — extend `TrackEvent`
- Test: whichever test file in `lib/analytics/` covers the union; if none asserts on event names, no new test is needed here and the component tests from Tasks 4–5 already assert the calls.

**Interfaces:**
- Consumes: nothing new.
- Produces: three new `TrackEvent` members: `"mfa_enrolled"`, `"mfa_unenrolled"`, `"mfa_challenge_failed"`.

- [ ] **Step 1: Extend the union**

In `lib/analytics/track.ts`, add to `TrackEvent`, commented in the style of its neighbours:

```ts
  /**
   * A customer turned two-step sign-in on / off, and a failed challenge.
   *
   * These three exist to answer ONE question: what share of customers actually
   * enrol when MFA is optional. That adoption rate is the input to the deferred
   * mandatory-vs-optional decision (config/mfa.ts), so measuring it is what
   * makes that call answerable with data instead of a guess.
   *
   * No payload. The events carry nothing beyond the fact and whatever context
   * track() already stamps — a factor id would be session material and an
   * enrolment count is derivable from the rows.
   */
  | "mfa_enrolled"
  | "mfa_unenrolled"
  | "mfa_challenge_failed";
```

- [ ] **Step 2: Confirm the call sites typecheck**

The three `track(...)` calls were written in Tasks 4 and 5 and will have been failing the union until now.

Run: `npm run typecheck`
Expected: no errors.
Run: `npx vitest run components/auth/MfaChallengeForm.test.tsx components/dashboard/MfaEnrolment.test.tsx`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add lib/analytics/track.ts
git commit -m "feat(mfa): track enrolment, removal and failed challenges"
```

---

### Task 9: Documentation and the enablement runbook

**Files:**
- Modify: `CLAUDE.md` — a new section
- Modify: `docs/superpowers/specs/2026-08-26-customer-dashboard-mfa-design.md` — status line
- Create: `docs/customer-mfa-enablement.md`

- [ ] **Step 1: Add the CLAUDE.md section**

Place it after "Cookie Consent & the Meta Pixel" and before "Document Intake", matching the house style — status first, the trap that bites, and a pointer:

```markdown
## Customer MFA (TOTP) — built, default OFF

A second factor on `/dashboard`, so an intercepted magic link is not on its own
enough to open a subbie's claim. Supabase-native TOTP: enrol and remove at
`/dashboard/security`, challenge at `/login/verify`.

**Two flags** ([config/mfa.ts](config/mfa.ts)), both env-driven and unset ⇒ false:
`CUSTOMER_MFA_ENABLED` (does the enrolment surface exist here) and
`CUSTOMER_MFA_REQUIRED` (must every customer hold a factor). The second is
DERIVED as `REQUIRED && ENABLED`, so a config that demands a factor while
offering no page to enrol one degrades to "not required" instead of locking
every customer out of their own refund.

⚠ **ENFORCEMENT IS APP-LAYER, AND AN `aal2` RLS POLICY WOULD BE INERT HERE.**
The standard Supabase advice is a restrictive policy keyed on the `aal` claim,
and it is wrong for this repo: every table has RLS enabled with no policies and
all reads go through the service-role client, which bypasses RLS. Such a policy
would protect nothing while looking exactly like the control an attestation
describes. The rule lives in one pure function
([lib/auth/mfa-gate.ts](lib/auth/mfa-gate.ts)) applied at one choke point
([lib/auth/customer-session.ts](lib/auth/customer-session.ts)).

⚠ **A VERIFIED FACTOR IS ENFORCED REGARDLESS OF EITHER FLAG.** "Optional" means
optional to *enrol*, never optional to *present* — the alternative is a factor
that exists and protects nothing. Conversely an **unverified** factor is ignored
entirely, so an abandoned enrolment cannot lock anyone out.

⛔ **THIS DOES NOT CLOSE PLAID ATTESTATION 4 while `CUSTOMER_MFA_REQUIRED` is
false.** The wording is that the application "has implemented" MFA, and optional
MFA very likely does not meet it. Do not tick that row — the project's one rule
is that a false attestation is worse than an open gap. Note also that
attestation 4 is the CUSTOMER login and attestation 8 (closed 26 Aug 2026) is
internal systems; they read almost identically.

**Recovery is a human step and there is no way around it:** Supabase returns no
recovery codes and sign-in is magic-link only, so a lost authenticator needs
`POST /api/admin/customers/mfa/unenrol` — admin-only and **fail-closed on
audit**, because it is an MFA bypass.

> Enablement order, and the Supabase console setting that must be on first →
> [docs/customer-mfa-enablement.md](docs/customer-mfa-enablement.md).
```

- [ ] **Step 2: Write the enablement runbook**

`docs/customer-mfa-enablement.md`, covering in order:

1. **The console prerequisite.** Supabase gates the Enrollment / Challenge / Verify APIs at project level; `Verification Disabled` breaks challenge and verify. Enable on `quibo-test` **and** `quibo-live` **separately** — it is per-project, exactly like every secret here, and a staging pass transfers nothing to production. Verify behaviourally in each.
2. **Staging first:** add `"CUSTOMER_MFA_ENABLED": "true"` to the `preview` env `vars` in `wrangler.jsonc`, deploy, enrol a real authenticator end to end, then sign out and back in to confirm the challenge fires.
3. **Production:** the same var on the production env.
4. **Only then consider `CUSTOMER_MFA_REQUIRED`** — and not before Plaid has said what it requires, because it changes the funnel.
5. **The rollback:** drop `CUSTOMER_MFA_ENABLED`. Note what that does and does not do — it withdraws the enrolment surface, and customers who already enrolled are **still challenged** and must use the admin recovery route to get out. That is deliberate, not a bug.

- [ ] **Step 3: Flip the spec's status line**

Change `**Status:** design, awaiting review` to `**Status:** implemented (both flags default-closed)`.

- [ ] **Step 4: Full pre-PR gauntlet**

```bash
npm ci          # required in this worktree before next build
npm test
npm run typecheck
npm run lint
npm run build
```

Expected: all green. This touches server code and adds routes, so also run `npm run preview` to validate the Worker bundle.

- [ ] **Step 5: Commit and open the PR**

```bash
git add CLAUDE.md docs/customer-mfa-enablement.md docs/superpowers/specs/2026-08-26-customer-dashboard-mfa-design.md
git commit -m "docs(mfa): document the gates, the RLS trap and the enablement order"
```

Open the PR into `develop` with the Conventional-Commit title — it becomes the squashed commit:

`feat(mfa): add optional TOTP two-step sign-in to the customer dashboard`

The PR body must state plainly that **Plaid attestation 4 is not closed by this** while `CUSTOMER_MFA_REQUIRED` is false, and that both flags ship default-closed, so no customer's journey changes on merge.
