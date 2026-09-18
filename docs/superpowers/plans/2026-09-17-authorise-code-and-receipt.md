# Authorise code and receipt (stage 5a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Require a one-time 6-digit SMS code at the authorise tap on the tokenised journey, and send an SMS receipt on every successful authorise regardless of door.

**Architecture:** The code is minted and texted by a new `POST /api/upload/authorize-code`, which stores a per-lead salted SHA-256 hash, an expiry and an attempt counter on `leads`. `POST /api/dashboard/authorize` verifies it **inside `case "token":`** of the ownership switch, because that route holds an explicit invariant that nothing below the switch may consult `ownership` again. Verification therefore happens before the outstanding-questions check, before the snapshot and before `chargeFilingFee`, which is the order the spec demands. The receipt is sent from the shared path below the switch, so one call covers both doors. The client reuses `AuthorizationFlow`'s existing "post, get a 409, reveal a requirement, re-post" pattern rather than inventing a second one.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest (globals DISABLED), Supabase (service-role only), Twilio via `lib/whatsapp/send.ts`, Cloudflare Workers runtime.

**Spec:** `docs/superpowers/specs/2026-09-16-document-review-redesign-design.md`, sections 7.2, 7.3, 7.4, 7.5.

## Global Constraints

- **Identifiers are American English, unconditionally** — this is the one rule a repo `CLAUDE.md` cannot override, and `npm run check:american-identifiers` enforces it over declarations, import paths, Supabase table/column references and filenames. **The spec is wrong twice and this plan corrects it:** the route is `/api/upload/authorize-code` (not `authorise-code`) and the column is `last_authorize_code_sent_at` (not `last_authorise_code_sent_at`). Prose, comments, commits and PR bodies stay British (`authorise`, `organise`, `categorise`).
- **No em dashes (`—`) in user-facing copy.** `npm run check:no-em-dash` fails the build over strings and JSX prose under `app/ components/ config/ emails/ lib/`, outside comments, excluding test files. **Every SMS body in this plan is user-facing copy.** Use a colon, comma, parentheses or a full stop.
- **Vitest with `globals` DISABLED.** Every test file begins `import { beforeEach, describe, expect, it, vi } from "vitest";`.
- **Workers runtime: use `crypto.subtle` and `crypto.getRandomValues`, never `node:crypto`.** `lib/expense-form/scope.ts` imports `node:crypto` and is the exception, not the pattern.
- **`sendSmsMessage` NEVER throws.** It returns `{ ok: false, error }`. Check `result.ok`; a try/catch alone is not enough.
- **The mobile comes from the lead, never from the request body.** Same rule as `lib/leads/return-link.ts`.
- **Never consult `whatsapp_opt_in` for an SMS.** A WhatsApp refusal must not block a transactional security message.
- **Conventional Commits.** PR title is the squashed commit message.
- `Pence` is a plain `number` alias. No casts.
- ⚠️ RTK's vitest parser is unreliable in this repo. Verify suite results via `.vitest/json/output.json` or `rtk proxy npx vitest ...`, not a printed summary line.
- ⚠️ Phone fixtures must NOT use Ofcom's reserved `07700 900xxx` drama range: `normalizeE164` rejects it as invalid. Use `07412 345678`.

---

### Task 1: The migration

**Files:**
- Create: `supabase/migrations/20260917140000_leads_authorize_code.sql`

**Interfaces:**
- Produces: four nullable columns on `public.leads` — `authorize_code_hash text`, `authorize_code_expires_at timestamptz`, `authorize_code_attempts integer`, `last_authorize_code_sent_at timestamptz`.

⚠️ **Duplicate-version hazard.** Two migrations sharing a 14-digit prefix pass every local check and abort the *deploy*, skipping every later migration while the environment keeps serving stale code. Before creating the file, run `ls supabase/migrations/ | grep 20260917` and pick a free slot. `20260917120000` is taken by `transaction_dispositions`.

- [ ] **Step 1: Confirm the timestamp slot is free**

Run: `ls supabase/migrations/ | grep 20260917`
Expected: only `20260917120000_transaction_dispositions.sql`. If `20260917140000` appears, pick the next free `HHMMSS`.

- [ ] **Step 2: Write the migration**

```sql
-- A one-time code presented at the authorise tap on the tokenised journey.
--
-- WHY. `POST /api/dashboard/authorize` is simultaneously the consent-to-file
-- moment and the billing moment: it calls `chargeFilingFee`. On the token
-- branch nobody has signed in, so possession of an SMS link is today
-- sufficient to charge a card and commit a tax return, by a party whose
-- identity was never proved. `return_authorizations.profile_id` being NULL on
-- that row records exactly this: "authorised by the holder of the link". A
-- link can be forwarded, logged, or read off a lock screen. A code texted to
-- the mobile already on the lead proves possession of the PHONE, which is the
-- thing a forwarded link does not carry.
--
-- ⚠️ THE HASH IS SALTED WITH THE LEAD ID, never a bare digest of the code. A
-- 6-digit code has only a million values, so an unsalted SHA-256 column would
-- be a rainbow table lookup the moment the table leaked, and identical codes
-- issued to two leads would be visibly identical rows. `hashAuthorizeCode`
-- (lib/upload/authorize-code.ts) is the ONE writer and hashes
-- `${leadId}:${code}`.
--
-- ⚠️ `authorize_code_attempts` IS THE BRUTE-FORCE DEFENCE, not the hash. Five
-- wrong guesses burn the code by nulling the hash. The counter is incremented
-- with an optimistic-concurrency update (see the store) so parallel requests
-- cannot both read 4 and both proceed.
--
-- ⚠️ `last_authorize_code_sent_at` IS ITS OWN COLUMN, deliberately not
-- `last_return_link_sent_at` or `last_sign_in_link_sent_at`. Sharing one would
-- let either message silently suppress the other, which is the documented
-- reason those two are already separate. Unlike those two its window is SIXTY
-- SECONDS, not ten minutes: a link is idempotent and resending it changes
-- nothing, but a code that does not arrive is useless, and a ten-minute
-- lockout would strand a paying customer at the single irreversible moment in
-- the product.
--
-- NULL on every column means "no code outstanding" and must read as "may mint
-- one", never as "unknown, refuse".
--
-- Nullable and additive, so no backfill and no lock beyond the catalogue update.

alter table public.leads
  add column if not exists authorize_code_hash text,
  add column if not exists authorize_code_expires_at timestamptz,
  add column if not exists authorize_code_attempts integer,
  add column if not exists last_authorize_code_sent_at timestamptz;

comment on column public.leads.authorize_code_hash is
  'Salted SHA-256 of the outstanding authorise code, as hex of `${leadId}:${code}`. NULL means no code is outstanding, either because none was minted or because one was burned by five wrong attempts. The plaintext code is never stored.';
comment on column public.leads.authorize_code_expires_at is
  'When the outstanding authorise code stops being accepted. Compared in JS against Date.now(), matching cis_documents.token_expires_at. NULL means no code is outstanding.';
comment on column public.leads.authorize_code_attempts is
  'Wrong guesses against the outstanding code. Incremented with an optimistic-concurrency update so parallel requests cannot race past the limit. Reset to 0 when a new code is minted; at the limit the hash is nulled and the code is burned.';
comment on column public.leads.last_authorize_code_sent_at is
  'When an authorise code was last texted for this lead. Written only after a send actually succeeded. NULL = never sent. Its own throttle, independent of last_return_link_sent_at and last_sign_in_link_sent_at, which track different messages.';
```

- [ ] **Step 3: Verify the migration test still passes**

Run: `npx vitest run test/migrations.test.ts`
Expected: PASS (no duplicate 14-digit prefix).

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260917140000_leads_authorize_code.sql
git commit -m "feat(migrations): add the authorise code columns to leads"
```

---

### Task 2: The config flag and the constants

**Files:**
- Create: `config/authorize-code.ts`
- Test: `config/authorize-code.test.ts`

**Interfaces:**
- Produces: `AUTHORIZE_CODE_REQUIRED: boolean`, `AUTHORIZE_CODE_TTL_MS: number`, `AUTHORIZE_CODE_MAX_ATTEMPTS: number`, `AUTHORIZE_CODE_THROTTLE_MS: number`.

⛔ **The flag defaults CLOSED and that is the whole point of this task.** UK SMS geo-permission is an outstanding Twilio account step, so the SMS rail is built but does not yet deliver in the UK. Shipping a mandatory code before delivery is proven would lock every paying subbie out of the only screen that takes money. This mirrors `CUSTOMER_MFA_REQUIRED` in `config/mfa.ts`: optional to enrol, never optional to present.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import {
  AUTHORIZE_CODE_MAX_ATTEMPTS,
  AUTHORIZE_CODE_THROTTLE_MS,
  AUTHORIZE_CODE_TTL_MS,
} from "./authorize-code";

describe("authorise code config", () => {
  it("expires a code after ten minutes", () => {
    expect(AUTHORIZE_CODE_TTL_MS).toBe(10 * 60 * 1000);
  });

  it("burns a code after five wrong attempts", () => {
    expect(AUTHORIZE_CODE_MAX_ATTEMPTS).toBe(5);
  });

  it("throttles resends far below the code's own lifetime", () => {
    // A code that does not arrive is useless, so the resend window must not
    // approach the expiry the way the ten-minute link throttles do.
    expect(AUTHORIZE_CODE_THROTTLE_MS).toBe(60 * 1000);
    expect(AUTHORIZE_CODE_THROTTLE_MS).toBeLessThan(AUTHORIZE_CODE_TTL_MS);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run config/authorize-code.test.ts`
Expected: FAIL, cannot resolve `./authorize-code`.

- [ ] **Step 3: Write the config**

```ts
/**
 * The one-time code presented at the authorise tap on the tokenised journey.
 *
 * ⛔ `AUTHORIZE_CODE_REQUIRED` DEFAULTS CLOSED, and unset means false. UK SMS
 * geo-permission is an outstanding step on the Twilio account: the rail is
 * built and will not deliver until it is enabled. A mandatory code that cannot
 * arrive would lock every subbie out of `/upload/[token]/return`, which is the
 * only screen in the product that takes money. Turn this on only once a real
 * UK handset has received a real code from the target environment.
 *
 * ⚠️ Turning it OFF does not stop a code being minted or verified. The route
 * still accepts and checks a code when the client sends one; the flag governs
 * only whether a MISSING code refuses the authorise. That asymmetry is
 * deliberate, so the rail can be exercised end to end on staging before the
 * gate is armed.
 */
import { readEnv } from "@/lib/env";

/** Whether a missing code refuses an authorise on the token branch. */
export const AUTHORIZE_CODE_REQUIRED =
  readEnv("AUTHORIZE_CODE_REQUIRED") === "true";

/** How long a minted code stays acceptable. */
export const AUTHORIZE_CODE_TTL_MS = 10 * 60 * 1000;

/** Wrong guesses before the code is burned and a new one must be requested. */
export const AUTHORIZE_CODE_MAX_ATTEMPTS = 5;

/**
 * How long before another code may be texted.
 *
 * Deliberately a SEPARATE constant from `SIGN_IN_LINK_THROTTLE_MS` and
 * `RETURN_LINK_THROTTLE_MS`, matching the separate column behind it, and
 * deliberately much shorter than both: those two resend an idempotent LINK,
 * where a ten-minute lockout costs nothing, while a code that does not arrive
 * leaves a paying customer stuck with nothing to type.
 */
export const AUTHORIZE_CODE_THROTTLE_MS = 60 * 1000;
```

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run config/authorize-code.test.ts`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add config/authorize-code.ts config/authorize-code.test.ts
git commit -m "feat(config): add the authorise code flag and its windows"
```

---

### Task 3: The pure core

**Files:**
- Create: `lib/upload/authorize-code.ts`
- Test: `lib/upload/authorize-code.test.ts`

**Interfaces:**
- Consumes: `AUTHORIZE_CODE_MAX_ATTEMPTS`, `AUTHORIZE_CODE_TTL_MS` (Task 2); `timingSafeEqual` from `@/lib/crypto/timing-safe`.
- Produces:
  - `generateAuthorizeCode(): string` — six digits, zero-padded.
  - `hashAuthorizeCode(leadId: string, code: string): Promise<string>` — lowercase hex.
  - `type StoredAuthorizeCode = { hash: string | null; expiresAt: string | null; attempts: number | null }`
  - `type CodeCheck = { outcome: "ok" } | { outcome: "none" } | { outcome: "expired" } | { outcome: "burned" } | { outcome: "wrong"; attemptsRemaining: number }`
  - `checkAuthorizeCode(stored: StoredAuthorizeCode, presentedHash: string, now: number): CodeCheck`

`checkAuthorizeCode` is **pure**: it takes the already-computed hash of what the customer typed, so the test needs no crypto and no clock.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import {
  checkAuthorizeCode,
  generateAuthorizeCode,
  hashAuthorizeCode,
} from "./authorize-code";

const NOW = Date.parse("2026-09-17T12:00:00.000Z");
const LATER = new Date(NOW + 5 * 60 * 1000).toISOString();
const EARLIER = new Date(NOW - 1000).toISOString();

describe("generateAuthorizeCode", () => {
  it("is always six digits", () => {
    for (let i = 0; i < 200; i += 1) {
      expect(generateAuthorizeCode()).toMatch(/^\d{6}$/);
    }
  });

  it("does not return the same code every time", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i += 1) seen.add(generateAuthorizeCode());
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe("hashAuthorizeCode", () => {
  it("salts with the lead id, so one code hashes differently per lead", async () => {
    // Without the salt these are equal and the column is a rainbow lookup.
    const a = await hashAuthorizeCode("lead-a", "123456");
    const b = await hashAuthorizeCode("lead-b", "123456");
    expect(a).not.toBe(b);
  });

  it("is stable for the same lead and code", async () => {
    expect(await hashAuthorizeCode("lead-a", "123456")).toBe(
      await hashAuthorizeCode("lead-a", "123456"),
    );
  });

  it("is lowercase hex", async () => {
    expect(await hashAuthorizeCode("lead-a", "123456")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("checkAuthorizeCode", () => {
  it("accepts the right hash before expiry", () => {
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: LATER, attempts: 0 },
        "abc",
        NOW,
      ),
    ).toEqual({ outcome: "ok" });
  });

  it("reports none when no code is outstanding", () => {
    expect(
      checkAuthorizeCode(
        { hash: null, expiresAt: null, attempts: null },
        "abc",
        NOW,
      ),
    ).toEqual({ outcome: "none" });
  });

  it("reports expired for the RIGHT hash past its expiry", () => {
    // Asymmetric on purpose: a correct code that is merely late must not read
    // as "wrong", or the customer is told to check digits that were correct.
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: EARLIER, attempts: 0 },
        "abc",
        NOW,
      ),
    ).toEqual({ outcome: "expired" });
  });

  it("reports expired for a WRONG hash past its expiry, without burning an attempt", () => {
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: EARLIER, attempts: 0 },
        "zzz",
        NOW,
      ),
    ).toEqual({ outcome: "expired" });
  });

  it("reports burned once the attempt limit is reached", () => {
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: LATER, attempts: 5 },
        "abc",
        NOW,
      ),
    ).toEqual({ outcome: "burned" });
  });

  it("counts down remaining attempts on a wrong code", () => {
    // MAX(5) - used(2) - this one = 2. Asymmetric on purpose: 2 differs from
    // the max and from the used count, so a mixed-up constant cannot pass.
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: LATER, attempts: 2 },
        "zzz",
        NOW,
      ),
    ).toEqual({ outcome: "wrong", attemptsRemaining: 2 });
  });

  it("treats a null attempt count as zero used", () => {
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: LATER, attempts: null },
        "zzz",
        NOW,
      ),
    ).toEqual({ outcome: "wrong", attemptsRemaining: 4 });
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/upload/authorize-code.test.ts`
Expected: FAIL, cannot resolve `./authorize-code`.

- [ ] **Step 3: Write the module**

```ts
/**
 * Minting and checking the one-time code presented at the authorise tap.
 *
 * ⛔ THE PLAINTEXT CODE IS NEVER STORED. `hashAuthorizeCode` is the one writer
 * of `leads.authorize_code_hash` and salts with the lead id, because a 6-digit
 * code has only a million values: a bare SHA-256 column would be a rainbow
 * lookup the moment it leaked, and one code issued to two leads would show up
 * as two identical rows.
 *
 * ⚠️ WEB CRYPTO, NOT `node:crypto`. This runs on Cloudflare Workers.
 * `crypto.subtle` and `crypto.getRandomValues` are the repo's Worker-safe
 * path, the same choice `lib/whatsapp/incoming.ts` makes for Twilio signature
 * verification.
 */
import {
  AUTHORIZE_CODE_MAX_ATTEMPTS,
  AUTHORIZE_CODE_TTL_MS,
} from "@/config/authorize-code";
import { timingSafeEqual } from "@/lib/crypto/timing-safe";

/** Largest multiple of 1e6 below 2**32, for unbiased rejection sampling. */
const UNBIASED_LIMIT = 4_294_000_000;

/**
 * A fresh six-digit code.
 *
 * Rejection sampling rather than a bare modulo: `% 1_000_000` over the full
 * 32-bit range makes the low codes very slightly likelier, and there is no
 * reason to accept even a small bias in a credential.
 */
export function generateAuthorizeCode(): string {
  const scratch = new Uint32Array(1);
  do {
    crypto.getRandomValues(scratch);
  } while (scratch[0] >= UNBIASED_LIMIT);
  return String(scratch[0] % 1_000_000).padStart(6, "0");
}

/** Lowercase hex SHA-256 of `${leadId}:${code}`. */
export async function hashAuthorizeCode(
  leadId: string,
  code: string,
): Promise<string> {
  const data = new TextEncoder().encode(`${leadId}:${code}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** What the lead row holds about the outstanding code. */
export type StoredAuthorizeCode = {
  readonly hash: string | null;
  readonly expiresAt: string | null;
  readonly attempts: number | null;
};

export type CodeCheck =
  | { outcome: "ok" }
  | { outcome: "none" }
  | { outcome: "expired" }
  | { outcome: "burned" }
  | { outcome: "wrong"; attemptsRemaining: number };

/**
 * Compare what the customer typed against what we stored.
 *
 * Pure, and takes the PRESENTED HASH rather than the code, so the caller owns
 * the one await and this stays testable with no crypto and no clock.
 *
 * ⚠️ EXPIRY IS CHECKED BEFORE CORRECTNESS, so a correct-but-late code reads as
 * "expired" and not as "wrong". Telling someone their digits were wrong when
 * they were right sends them hunting a typo that is not there. It also means a
 * late guess never burns an attempt on a code that is already dead.
 */
export function checkAuthorizeCode(
  stored: StoredAuthorizeCode,
  presentedHash: string,
  now: number,
): CodeCheck {
  if (!stored.hash) return { outcome: "none" };
  if (!stored.expiresAt || Date.parse(stored.expiresAt) <= now) {
    return { outcome: "expired" };
  }

  const used = stored.attempts ?? 0;
  if (used >= AUTHORIZE_CODE_MAX_ATTEMPTS) return { outcome: "burned" };

  // Constant-time: the hashes are fixed length, so length is not the secret.
  if (timingSafeEqual(stored.hash, presentedHash)) return { outcome: "ok" };

  return {
    outcome: "wrong",
    attemptsRemaining: AUTHORIZE_CODE_MAX_ATTEMPTS - used - 1,
  };
}

/** The expiry stamp for a code minted now. */
export function authorizeCodeExpiryFrom(now: number): string {
  return new Date(now + AUTHORIZE_CODE_TTL_MS).toISOString();
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run lib/upload/authorize-code.test.ts`
Expected: PASS, 12 tests (2 `generateAuthorizeCode` + 3 `hashAuthorizeCode` + 7 `checkAuthorizeCode`).

- [ ] **Step 5: Mutation-check the expiry-before-correctness rule**

Swap the expiry check below the correctness check, re-run, and confirm **"reports expired for the RIGHT hash past its expiry"** goes red with `expected { outcome: 'ok' } to deeply equal { outcome: 'expired' }`. Restore. Report which test failed.

⚠️ **Only the RIGHT-hash case distinguishes the two orderings, and this was corrected after a real mutation run.** The WRONG-hash case stays green under the mutation: a wrong hash fails `timingSafeEqual` and falls through to the relocated expiry check, reaching the same answer by a different route. The right-hash case is the one that matters, because under the mutated order a correct-but-dead code short-circuits to `ok` and would be accepted. A rule nothing pins is a rule the next reader reorders.

- [ ] **Step 6: Commit**

```bash
git add lib/upload/authorize-code.ts lib/upload/authorize-code.test.ts
git commit -m "feat(upload): mint and check the one-time authorise code"
```

---

### Task 4: The store methods

**Files:**
- Modify: `lib/leads/store.ts` (interface at ~256-411, `MemoryLeadStore` at ~414, `SupabaseLeadStore` at ~556)
- Test: `lib/leads/store.test.ts` (extend; create if absent)

**Interfaces:**
- Consumes: `StoredAuthorizeCode` (Task 3).
- Produces, added to `LeadStore`:
  - `mobileFor(leadId: string): Promise<string | null>`
  - `authorizeCodeFor(leadId: string): Promise<StoredAuthorizeCode | null>`
  - `saveAuthorizeCode(leadId: string, hash: string, expiresAt: string): Promise<void>`
  - `countAuthorizeCodeAttempt(leadId: string, from: number): Promise<boolean>`
  - `burnAuthorizeCode(leadId: string): Promise<void>`
  - `lastAuthorizeCodeSentAt(leadId: string): Promise<string | null>`
  - `recordAuthorizeCodeSent(leadId: string): Promise<void>`

⚠️ **There is deliberately no general `get(leadId)` on this interface** and this task must not add one. Every reader is narrow and single-purpose, so that no caller is handed the name, email and consent record it did not ask for. `mobileFor` follows `emailFor`.

⚠️ **`countAuthorizeCodeAttempt` uses optimistic concurrency and returns whether it won.** A read-then-write would let two parallel requests both read 4 and both proceed, which is how an attempt limit gets brute-forced past. It updates only where the counter still equals what the caller read.

- [ ] **Step 1: Write the failing test**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { memoryLeadStore } from "./store";

// Asymmetric, and outside Ofcom's reserved 07700 900xxx drama range, which
// `normalizeE164` rejects as invalid.
const MOBILE = "07412 345678";

describe("memoryLeadStore authorise code", () => {
  let leadId: string;

  beforeEach(async () => {
    // Every REQUIRED field of `Lead` (lib/leads/store.ts:25), no casts.
    const saved = await memoryLeadStore.save({
      product: "cis-refund",
      source: "test",
      name: "Test Subbie",
      mobile: MOBILE,
      email: `subbie-${Math.random()}@example.com`,
      consent: true,
      consentAt: "2026-09-17T12:00:00.000Z",
      consentMethod: "web_form",
      taxYear: "2025-26",
    });
    if (!saved.id) throw new Error("fixture lead was not saved");
    leadId = saved.id;
  });

  it("reads the mobile back", async () => {
    expect(await memoryLeadStore.mobileFor(leadId)).toBe(MOBILE);
  });

  it("has no outstanding code before one is minted", async () => {
    expect(await memoryLeadStore.authorizeCodeFor(leadId)).toEqual({
      hash: null,
      expiresAt: null,
      attempts: null,
    });
  });

  it("stores a code and resets the attempt count", async () => {
    await memoryLeadStore.saveAuthorizeCode(leadId, "hash-1", "2026-09-17T12:10:00.000Z");
    expect(await memoryLeadStore.authorizeCodeFor(leadId)).toEqual({
      hash: "hash-1",
      expiresAt: "2026-09-17T12:10:00.000Z",
      attempts: 0,
    });
  });

  it("minting a second code replaces the first and clears its attempts", async () => {
    await memoryLeadStore.saveAuthorizeCode(leadId, "hash-1", "2026-09-17T12:10:00.000Z");
    await memoryLeadStore.countAuthorizeCodeAttempt(leadId, 0);
    await memoryLeadStore.saveAuthorizeCode(leadId, "hash-2", "2026-09-17T12:20:00.000Z");
    expect(await memoryLeadStore.authorizeCodeFor(leadId)).toEqual({
      hash: "hash-2",
      expiresAt: "2026-09-17T12:20:00.000Z",
      attempts: 0,
    });
  });

  it("counts an attempt only when the counter is still what the caller read", async () => {
    await memoryLeadStore.saveAuthorizeCode(leadId, "hash-1", "2026-09-17T12:10:00.000Z");
    expect(await memoryLeadStore.countAuthorizeCodeAttempt(leadId, 0)).toBe(true);
    // A racing request that also read 0 must lose, not double-count.
    expect(await memoryLeadStore.countAuthorizeCodeAttempt(leadId, 0)).toBe(false);
    expect((await memoryLeadStore.authorizeCodeFor(leadId))?.attempts).toBe(1);
  });

  it("burning clears the hash but keeps the expiry readable", async () => {
    await memoryLeadStore.saveAuthorizeCode(leadId, "hash-1", "2026-09-17T12:10:00.000Z");
    await memoryLeadStore.burnAuthorizeCode(leadId);
    expect((await memoryLeadStore.authorizeCodeFor(leadId))?.hash).toBeNull();
  });

  it("keeps its send stamp separate from the other two message kinds", async () => {
    await memoryLeadStore.recordAuthorizeCodeSent(leadId);
    expect(await memoryLeadStore.lastAuthorizeCodeSentAt(leadId)).not.toBeNull();
    // Sharing a column would let one message silently suppress the other.
    expect(await memoryLeadStore.lastReturnLinkSentAt(leadId)).toBeNull();
    expect(await memoryLeadStore.lastSignInLinkSentAt(leadId)).toBeNull();
  });
});
```

⚠️ The literal above carries every required field of `Lead` as of `lib/leads/store.ts:25` (`product`, `source`, `name`, `mobile`, `email`, `consent`, `consentAt`, `consentMethod`, `taxYear`); everything else on that interface is optional. If the interface has moved, add the new required field rather than reaching for a cast.

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/leads/store.test.ts`
Expected: FAIL, `mobileFor is not a function`.

- [ ] **Step 3: Extend the interface**

Add the type import at the top of `lib/leads/store.ts`:

```ts
import type { StoredAuthorizeCode } from "@/lib/upload/authorize-code";
```

⚠️ **Type-only, and that is what keeps it acyclic.** `lib/upload/authorize-code.ts` imports the config and `timing-safe`, never the lead store, so there is no cycle either way; a `import type` is erased at compile and cannot create one even if that changes.

Then add to `export interface LeadStore`, each with a doc comment in house style:

```ts
  /**
   * This lead's mobile, as captured. FREE TEXT: `leads.mobile` is stored raw by
   * `POST /api/leads`, so every caller normalises with `normalizeE164` before
   * dialling. Narrow on purpose, like `emailFor`: there is deliberately no
   * general `get(id)` handing out the whole record.
   */
  mobileFor(leadId: string): Promise<string | null>;

  /** The outstanding authorise code, or all-nulls when there is none. */
  authorizeCodeFor(leadId: string): Promise<StoredAuthorizeCode | null>;

  /**
   * Store a freshly minted code, REPLACING any outstanding one and resetting
   * the attempt count to 0. Minting is what clears a burned code, which is why
   * the customer is told to request a new one rather than to try again.
   */
  saveAuthorizeCode(leadId: string, hash: string, expiresAt: string): Promise<void>;

  /**
   * Record one wrong guess, but only if the stored count is still `from`.
   * Returns whether this caller won the update. Optimistic concurrency, not a
   * read-then-write: two parallel requests that both read 4 must not both
   * proceed, which is exactly how an attempt limit gets brute-forced past.
   */
  countAuthorizeCodeAttempt(leadId: string, from: number): Promise<boolean>;

  /** Burn the outstanding code by nulling its hash. */
  burnAuthorizeCode(leadId: string): Promise<void>;

  /** When a code was last texted, for the resend throttle. NULL = never. */
  lastAuthorizeCodeSentAt(leadId: string): Promise<string | null>;

  /** Stamp a successful send. Called only after Twilio accepted the message. */
  recordAuthorizeCodeSent(leadId: string): Promise<void>;
```

- [ ] **Step 4: Implement on `MemoryLeadStore`**

Follow the existing side-`Map` pattern (throttle stamps live outside the `Lead` shape because they record something we did to a lead, not part of the captured lead):

```ts
  /** Outstanding codes, deliberately OUTSIDE `Lead`: a credential, not a captured fact. */
  private readonly authorizeCodes = new Map<
    string,
    { hash: string | null; expiresAt: string | null; attempts: number }
  >();
  private readonly authorizeCodeSentAt = new Map<string, string>();

  async mobileFor(leadId: string): Promise<string | null> {
    return this.leads.find((lead) => lead.id === leadId)?.mobile ?? null;
  }

  async authorizeCodeFor(leadId: string): Promise<StoredAuthorizeCode | null> {
    const held = this.authorizeCodes.get(leadId);
    if (!held) return { hash: null, expiresAt: null, attempts: null };
    return held;
  }

  async saveAuthorizeCode(leadId: string, hash: string, expiresAt: string): Promise<void> {
    this.authorizeCodes.set(leadId, { hash, expiresAt, attempts: 0 });
  }

  async countAuthorizeCodeAttempt(leadId: string, from: number): Promise<boolean> {
    const held = this.authorizeCodes.get(leadId);
    if (!held || held.attempts !== from) return false;
    held.attempts = from + 1;
    return true;
  }

  async burnAuthorizeCode(leadId: string): Promise<void> {
    const held = this.authorizeCodes.get(leadId);
    if (held) held.hash = null;
  }

  async lastAuthorizeCodeSentAt(leadId: string): Promise<string | null> {
    return this.authorizeCodeSentAt.get(leadId) ?? null;
  }

  async recordAuthorizeCodeSent(leadId: string): Promise<void> {
    this.authorizeCodeSentAt.set(leadId, new Date().toISOString());
  }
```

⚠️ `this.leads` is the field name used by the existing `MemoryLeadStore`. **Read the class and use whatever it actually calls its backing array**; do not invent a name.

- [ ] **Step 5: Implement on `SupabaseLeadStore`**

Copy the `lastReturnLinkSentAt` / `recordReturnLinkSent` shape exactly, including the self-swallowing error handling and the read-error direction:

```ts
  async mobileFor(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("mobile")
      .eq("id", leadId)
      .maybeSingle();
    if (error) {
      console.error("[leads] mobile lookup failed", error.message);
      return null;
    }
    return (data?.mobile as string | null) ?? null;
  }

  async authorizeCodeFor(leadId: string): Promise<StoredAuthorizeCode | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("authorize_code_hash, authorize_code_expires_at, authorize_code_attempts")
      .eq("id", leadId)
      .maybeSingle();
    if (error) {
      // ⛔ NULL, NOT AN EMPTY CODE. A read failure must refuse the authorise,
      // never wave it through: the opposite direction from the throttle reads,
      // where failing open only costs a duplicate text.
      console.error("[leads] authorise code lookup failed", error.message);
      return null;
    }
    return {
      hash: (data?.authorize_code_hash as string | null) ?? null,
      expiresAt: (data?.authorize_code_expires_at as string | null) ?? null,
      attempts: (data?.authorize_code_attempts as number | null) ?? null,
    };
  }

  async saveAuthorizeCode(leadId: string, hash: string, expiresAt: string): Promise<void> {
    const { error } = await this.client
      .from("leads")
      .update({
        authorize_code_hash: hash,
        authorize_code_expires_at: expiresAt,
        authorize_code_attempts: 0,
      })
      .eq("id", leadId);
    if (error) console.error("[leads] authorise code save failed", error.message);
  }

  async countAuthorizeCodeAttempt(leadId: string, from: number): Promise<boolean> {
    // Optimistic concurrency: the `eq` on the counter is what makes this
    // atomic. A racing request that read the same value updates zero rows.
    const { data, error } = await this.client
      .from("leads")
      .update({ authorize_code_attempts: from + 1 })
      .eq("id", leadId)
      .eq("authorize_code_attempts", from)
      .select("id");
    if (error) {
      console.error("[leads] authorise attempt count failed", error.message);
      return false;
    }
    return (data?.length ?? 0) > 0;
  }

  async burnAuthorizeCode(leadId: string): Promise<void> {
    const { error } = await this.client
      .from("leads")
      .update({ authorize_code_hash: null })
      .eq("id", leadId);
    if (error) console.error("[leads] authorise code burn failed", error.message);
  }

  async lastAuthorizeCodeSentAt(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("last_authorize_code_sent_at")
      .eq("id", leadId)
      .maybeSingle();
    if (error) {
      console.error("[leads] authorise code stamp lookup failed", error.message);
      return null;
    }
    return (data?.last_authorize_code_sent_at as string | null) ?? null;
  }

  async recordAuthorizeCodeSent(leadId: string): Promise<void> {
    const { error } = await this.client
      .from("leads")
      .update({ last_authorize_code_sent_at: new Date().toISOString() })
      .eq("id", leadId);
    if (error) console.error("[leads] authorise code stamp failed", error.message);
  }
```

⚠️ **Note the deliberate asymmetry and keep it:** a failed *throttle* read returns null and permits the send (a duplicate text is cheap), while a failed *code* read returns null and the caller must refuse the authorise (waving one through is not).

- [ ] **Step 6: Run the tests**

Run: `npx vitest run lib/leads/store.test.ts`
Expected: PASS, 7 new tests.

- [ ] **Step 7: Typecheck**

Run: `npm run typecheck`
Expected: exit 0. Any other `LeadStore` implementer in the tree must also be extended; the compiler will name it.

- [ ] **Step 8: Commit**

```bash
git add lib/leads/store.ts lib/leads/store.test.ts
git commit -m "feat(leads): store and count the one-time authorise code"
```

---

### Task 5: The mint-and-text route

**Files:**
- Create: `app/api/upload/authorize-code/route.ts`
- Test: `app/api/upload/authorize-code/route.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 3, 4; `getCisDocumentStore().findLeadForUnexpiredToken`, `sendSmsMessage`, `normalizeE164`, `maskMobile`.
- Produces: `POST /api/upload/authorize-code`, body `{ token: string }`, responses below.

| Condition | Status | Body |
|---|---|---|
| `!EXPENSE_TAXONOMY_SIGNED_OFF` or `!TOKEN_JOURNEY_STEPPED` | 404 | `{ error: "not_found" }` |
| Missing/blank token | 400 | `{ error: "bad_request" }` |
| Unknown / expired / revoked token | 404 | `{ error: "not_found" }` |
| No mobile on the lead, or it will not normalise | 200 | `{ ok: true, maskedMobile: null, fallback: "sign_in" }` |
| Throttled (within 60s) | 200 | `{ ok: true, maskedMobile }` — identical to a fresh send |
| Send failed | 502 | `{ ok: false, error: "send_failed" }` |
| Sent | 200 | `{ ok: true, maskedMobile }` |

⛔ **The mobile comes from the lead and the lead comes from the token.** The body carries a token and nothing else. There is no `leadId` and no `mobile` field to read, so the class of bug where a stranger's code is texted to an attacker's handset cannot be written here.

⛔ **Never consult `whatsapp_opt_in`.** This is a transactional security message and the main consent statement already covers "phone, text or email"; refusing it on a WhatsApp answer would withdraw a consent the subbie never gave up. The test below pins that by mocking the opt-in modules and asserting they were never called, the same device `lib/leads/return-link.test.ts` uses.

- [ ] **Step 1: Write the failing test**

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  findLeadForUnexpiredToken: vi.fn<(t: string) => Promise<string | null>>(),
  mobileFor: vi.fn<(id: string) => Promise<string | null>>(),
  lastAuthorizeCodeSentAt: vi.fn<(id: string) => Promise<string | null>>(),
  recordAuthorizeCodeSent: vi.fn<(id: string) => Promise<void>>(),
  saveAuthorizeCode: vi.fn<(id: string, hash: string, exp: string) => Promise<void>>(),
  sendSmsMessage: vi.fn<(to: string, body: string) => Promise<{ ok: boolean; error?: string }>>(),
  optInLookup: vi.fn(),
  optInAllowed: vi.fn(),
}));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findLeadForUnexpiredToken: h.findLeadForUnexpiredToken }),
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    mobileFor: h.mobileFor,
    lastAuthorizeCodeSentAt: h.lastAuthorizeCodeSentAt,
    recordAuthorizeCodeSent: h.recordAuthorizeCodeSent,
    saveAuthorizeCode: h.saveAuthorizeCode,
  }),
}));
vi.mock("@/lib/whatsapp/send", () => ({ sendSmsMessage: h.sendSmsMessage }));
// Mocked ONLY so "never consulted" below is a real claim, not an absence.
vi.mock("@/lib/whatsapp/opt-in-lookup", () => ({ whatsAppOptInFor: h.optInLookup }));
vi.mock("@/lib/whatsapp/opt-in", () => ({ whatsAppSendAllowed: h.optInAllowed }));
vi.mock("@/config/expense-categories", () => ({ EXPENSE_TAXONOMY_SIGNED_OFF: true }));
vi.mock("@/config/token-journey", () => ({ TOKEN_JOURNEY_STEPPED: true }));

import { POST } from "./route";

function post(body: unknown): Request {
  return new Request("http://localhost/api/upload/authorize-code", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/upload/authorize-code", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.findLeadForUnexpiredToken.mockResolvedValue("lead-1");
    h.mobileFor.mockResolvedValue("07412 345678");
    h.lastAuthorizeCodeSentAt.mockResolvedValue(null);
    h.sendSmsMessage.mockResolvedValue({ ok: true });
  });

  it("refuses a body with no token", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(400);
  });

  it("answers an unknown token with the same 404 every other token route gives", async () => {
    h.findLeadForUnexpiredToken.mockResolvedValue(null);
    const res = await POST(post({ token: "nope" }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    // Nothing was minted or sent for a token we could not resolve.
    expect(h.saveAuthorizeCode).not.toHaveBeenCalled();
    expect(h.sendSmsMessage).not.toHaveBeenCalled();
  });

  it("texts a six-digit code to the mobile on the lead", async () => {
    const res = await POST(post({ token: "t" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, maskedMobile: "•••678" });
    const [to, body] = h.sendSmsMessage.mock.calls[0];
    expect(to).toBe("+447412345678");
    expect(body).toMatch(/\d{6}/);
  });

  it("stores a HASH, never the code it texted", async () => {
    await POST(post({ token: "t" }));
    const texted = h.sendSmsMessage.mock.calls[0][1].match(/\d{6}/)?.[0];
    const [, storedHash] = h.saveAuthorizeCode.mock.calls[0];
    expect(texted).toBeTruthy();
    expect(storedHash).not.toContain(texted as string);
    expect(storedHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("stamps the send only after Twilio accepted it", async () => {
    h.sendSmsMessage.mockResolvedValue({ ok: false, error: "nope" });
    const res = await POST(post({ token: "t" }));
    expect(res.status).toBe(502);
    expect(h.recordAuthorizeCodeSent).not.toHaveBeenCalled();
  });

  it("answers a throttled resend exactly as a fresh send, and sends nothing", async () => {
    h.lastAuthorizeCodeSentAt.mockResolvedValue(new Date().toISOString());
    const res = await POST(post({ token: "t" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, maskedMobile: "•••678" });
    expect(h.sendSmsMessage).not.toHaveBeenCalled();
  });

  it("falls back to sign-in when the lead has no usable mobile", async () => {
    h.mobileFor.mockResolvedValue(null);
    const res = await POST(post({ token: "t" }));
    expect(await res.json()).toMatchObject({ ok: true, maskedMobile: null, fallback: "sign_in" });
    expect(h.sendSmsMessage).not.toHaveBeenCalled();
  });

  it("never consults the WhatsApp opt-in", async () => {
    await POST(post({ token: "t" }));
    expect(h.optInLookup).not.toHaveBeenCalled();
    expect(h.optInAllowed).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/api/upload/authorize-code/route.test.ts`
Expected: FAIL, cannot resolve `./route`.

- [ ] **Step 3: Write the route**

Header must state: why the token is the only credential; why the throttle answers identically; why the stamp is written last; why the opt-in is not consulted. Body:

```ts
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!EXPENSE_TAXONOMY_SIGNED_OFF || !TOKEN_JOURNEY_STEPPED) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let body: { token?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(token);
  if (!leadId) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // ⛔ FROM THE LEAD, NEVER THE BODY. There is no mobile field to read.
  const dialable = normalizeE164(await getLeadStore().mobileFor(leadId));
  if (!dialable) {
    // Stricter than the happy path, which is the right direction: no phone
    // means prove the email instead, never means skip the check.
    return NextResponse.json(
      { ok: true, maskedMobile: null, fallback: "sign_in" },
      { status: 200 },
    );
  }
  const maskedMobile = maskMobile(dialable);

  const lastSentAt = await getLeadStore().lastAuthorizeCodeSentAt(leadId);
  if (lastSentAt && Date.now() - Date.parse(lastSentAt) < AUTHORIZE_CODE_THROTTLE_MS) {
    // The SUCCESS shape, deliberately: a distinguishable "too soon" would say
    // how recently this lead was active to anyone holding the link.
    return NextResponse.json({ ok: true, maskedMobile }, { status: 200 });
  }

  const code = generateAuthorizeCode();
  // Stored BEFORE the text goes out: a code that arrives and is not on file
  // strands the customer, while one on file that never arrives merely expires.
  await getLeadStore().saveAuthorizeCode(
    leadId,
    await hashAuthorizeCode(leadId, code),
    authorizeCodeExpiryFrom(Date.now()),
  );

  const sent = await sendSmsMessage(dialable, authorizeCodeBody(code));
  if (!sent.ok) {
    // Lead id only. Twilio's error string quotes the destination number.
    console.error("[upload] authorise code send failed", { lead: leadId });
    return NextResponse.json({ ok: false, error: "send_failed" }, { status: 502 });
  }

  await getLeadStore().recordAuthorizeCodeSent(leadId);
  return NextResponse.json({ ok: true, maskedMobile }, { status: 200 });
}
```

With the copy helper, **no em dash**:

```ts
/** The text a subbie receives. Gated by `npm run check:no-em-dash`. */
function authorizeCodeBody(code: string): string {
  return `${code} is your Quibo code to authorise your tax return. It expires in 10 minutes. If you did not ask for this, do not share it.`;
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run app/api/upload/authorize-code/route.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Check the copy guards**

Run: `npm run check:no-em-dash` and `npm run check:american-identifiers`
Expected: both exit 0. The second is what catches an `authorise-code` directory.

- [ ] **Step 6: Commit**

```bash
git add app/api/upload/authorize-code/
git commit -m "feat(upload): text a one-time code for the authorise tap"
```

---

### Task 6: Require the code on the token branch

**Files:**
- Modify: `app/api/dashboard/authorize/route.ts` (inside `case "token":`, after the `context.taxYear` guard at ~228, before `break`)
- Test: `app/api/dashboard/authorize/route.test.ts` (extend)

**Interfaces:**
- Consumes: Tasks 2, 3, 4.
- Produces: two new refusals on the token branch only.

| Condition | Status | Body |
|---|---|---|
| `AUTHORIZE_CODE_REQUIRED` and no `code` in body | 409 | `{ error: "code_required" }` |
| Code check `none` / `expired` / `burned` | 409 | `{ error: "code_expired" }` |
| Code check `wrong` | 409 | `{ error: "code_invalid", attemptsRemaining }` |
| Code check `ok` | — | falls through to the existing flow |

⛔ **This goes INSIDE `case "token":` and nowhere else.** The route states that nothing below the switch may consult `ownership` again, and that invariant is what stops the two doors drifting. The session branch is untouched: it is already authenticated and customer MFA gates it when enabled.

⛔ **Placement inside the token case is also what gives the spec's required order for free:** the switch runs before the outstanding-questions 409, before the snapshot and before `chargeFilingFee`. **A failed code must never reach `chargeFilingFee`**, and the test below pins that by asserting the charge mock was never called.

**Refusal semantics, decided and evidenced.** Every other refusal on this branch is a non-enumerating 404 so the route cannot be used to discover which tokens are real. The code refusals are deliberately distinguishable, because that oracle already exists for free: `app/upload/[token]/questions/page.tsx` renders for a valid token and `notFound()`s for an unknown one, on a plain GET. Preserving non-enumeration here would therefore leak nothing less while leaving a paying customer unable to tell "wrong digits" from "expired link" at the money moment. Unknown-token refusals stay 404 and are not touched.

- [ ] **Step 1: Write the failing test**

Extend the existing suite. Asymmetric numbers throughout: max attempts is 5, the fixture has used 1, so the expected remainder is 3 after this attempt is counted.

⛔ **HOW THE FLAG IS MOCKED, AND WHY IT MATTERS.** `AUTHORIZE_CODE_REQUIRED` is a module-scope const (`readEnv` at import time), matching `TOKEN_JOURNEY_STEPPED` and `CUSTOMER_MFA_ENABLED`. A file-level `vi.mock` setting it `true` would arm the gate for **every pre-existing token test in this suite**, and they all authorise without a code, so they would all start failing. That is not "the gate works", it is the suite lying.

So: mock the module at file level with the production default **false**, and arm the gate in the ONE test that needs it via `vi.resetModules()` + `vi.doMock` + a dynamic re-import.

```ts
// File level, alongside the existing mocks. FALSE is the production default.
vi.mock("@/config/authorize-code", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/authorize-code")>()),
  AUTHORIZE_CODE_REQUIRED: false,
}));
```

```ts
  it("refuses a token authorise with no code when the gate is armed", async () => {
    // The ONE test that arms the gate, and it re-imports the route so the
    // const is re-evaluated. Everything else in this suite runs with the
    // production default, so no pre-existing test changes behaviour.
    vi.resetModules();
    vi.doMock("@/config/authorize-code", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/config/authorize-code")>()),
      AUTHORIZE_CODE_REQUIRED: true,
    }));
    const { POST: armed } = await import("./route");

    const res = await armed(post({ ownership: { kind: "token", token: "t" } }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "code_required" });
    expect(h.chargeFilingFee).not.toHaveBeenCalled();

    vi.doUnmock("@/config/authorize-code");
    vi.resetModules();
  });

  it("refuses a wrong code and names the attempts left", async () => {
    h.authorizeCodeFor.mockResolvedValue({
      hash: await hashAuthorizeCode("lead-1", "111111"),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      attempts: 1,
    });
    const res = await POST(
      post({ ownership: { kind: "token", token: "t" }, code: "222222" }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: "code_invalid",
      attemptsRemaining: 3,
    });
    expect(h.chargeFilingFee).not.toHaveBeenCalled();
  });

  it("burns the code on the last allowed attempt", async () => {
    h.authorizeCodeFor.mockResolvedValue({
      hash: await hashAuthorizeCode("lead-1", "111111"),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      attempts: 4,
    });
    await POST(post({ ownership: { kind: "token", token: "t" }, code: "222222" }));
    expect(h.burnAuthorizeCode).toHaveBeenCalledWith("lead-1");
  });

  it("lets a correct code through to the existing flow", async () => {
    h.authorizeCodeFor.mockResolvedValue({
      hash: await hashAuthorizeCode("lead-1", "111111"),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      attempts: 0,
    });
    const res = await POST(
      post({ ownership: { kind: "token", token: "t" }, code: "111111" }),
    );
    expect(res.status).toBe(201);
  });

  it("leaves the SESSION branch untouched by the gate", async () => {
    // No code anywhere, gate armed, and the signed-in door still authorises.
    const res = await POST(post({ ownership: { kind: "session", leadId: "lead-1" } }));
    expect(res.status).toBe(201);
  });
```

⚠️ **Mocks this suite must gain**, added to whatever `vi.hoisted` controller the file already uses: `h.authorizeCodeFor`, `h.countAuthorizeCodeAttempt`, `h.burnAuthorizeCode` (on the existing `@/lib/leads/store` mock) and a handle on `chargeFilingFee` (`h.chargeFilingFee`) if the suite does not already expose one. The test file also imports `hashAuthorizeCode` from `@/lib/upload/authorize-code` to build fixture hashes. **Read the existing file and extend its controllers; do not add a second parallel set.**

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/api/dashboard/authorize/route.test.ts`
Expected: FAIL, the wrong-code case returns 201 (the armed-gate case may pass vacuously until the gate exists, which is why the wrong-code case is the one to watch).

- [ ] **Step 3: Read the body's `code`**

Widen the body type to `{ leadId?: unknown; ownership?: unknown; acknowledgedFlagCodes?: unknown; code?: unknown }` and read `const presentedCode = typeof body.code === "string" ? body.code.trim() : "";` beside the existing reads.

- [ ] **Step 4: Insert the gate inside `case "token":`**

Immediately after the `if (!context.taxYear)` guard and before `leadId = resolved;`:

```ts
      // ⛔ THE CODE IS CHECKED HERE, INSIDE THE TOKEN CASE, because nothing
      // below the switch may consult `ownership` again and this gate exists
      // for one door only. Being here also puts it ahead of the outstanding
      // check, the snapshot and `chargeFilingFee`, which is the required
      // order: a failed code must never reach the charge.
      if (AUTHORIZE_CODE_REQUIRED && !presentedCode) {
        return NextResponse.json({ error: "code_required" }, { status: 409 });
      }
      if (presentedCode) {
        const stored = await getLeadStore().authorizeCodeFor(resolved);
        // A read failure refuses. Waving an authorise through because we could
        // not read the credential is the one direction that must not happen.
        if (!stored) {
          return NextResponse.json({ error: "code_expired" }, { status: 409 });
        }
        const check = checkAuthorizeCode(
          stored,
          await hashAuthorizeCode(resolved, presentedCode),
          Date.now(),
        );
        if (check.outcome === "wrong") {
          // Count first, then decide: the counter is the brute-force defence.
          await getLeadStore().countAuthorizeCodeAttempt(
            resolved,
            stored.attempts ?? 0,
          );
          if (check.attemptsRemaining <= 0) {
            await getLeadStore().burnAuthorizeCode(resolved);
          }
          return NextResponse.json(
            { error: "code_invalid", attemptsRemaining: check.attemptsRemaining },
            { status: 409 },
          );
        }
        if (check.outcome !== "ok") {
          // none, expired and burned collapse into one message: in all three
          // the remedy is the same, ask for a new code.
          return NextResponse.json({ error: "code_expired" }, { status: 409 });
        }
      }
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run app/api/dashboard/authorize/route.test.ts`
Expected: PASS, including every pre-existing test unedited. **If any pre-existing assertion needs changing, STOP and report it** — that would mean the session branch moved.

- [ ] **Step 6: Mutation-check the charge ordering**

Move the gate below the switch, re-run, and confirm the "leaves the SESSION branch untouched" test goes red. Restore. Report the result. This is the assertion that keeps the two doors from drifting.

- [ ] **Step 7: Commit**

```bash
git add app/api/dashboard/authorize/route.ts app/api/dashboard/authorize/route.test.ts
git commit -m "feat(upload): require a one-time code to authorise on the token branch"
```

---

### Task 7: The code screen

**Files:**
- Modify: `components/dashboard/AuthorizationFlow.tsx` (state union ~161, `authorize()` ~191, render tail)
- Test: `components/dashboard/AuthorizationFlow.test.tsx` (extend)

**Interfaces:**
- Consumes: Task 5's route, Task 6's refusals.
- Produces: no new exports. `authorize()` gains an optional `code` argument.

The component already does post, `409 second_check_flags`, reveal, re-post. **Add a second instance of that same shape**, do not build new machinery:

- `state` gains `"code"`.
- `authorize(acknowledgedFlagCodes?, code?)` sends `code` when present.
- A `409` whose `error` is `code_required`, `code_invalid` or `code_expired` sets `state = "code"` and stores the message, instead of `"failed"`.
- The code pane: a `[Send me a code]` button posting `{ token }` to `/api/upload/authorize-code`, a 6-digit input, and a submit that calls `authorize(undefined, code)`.
- ⚠️ **Base UI, not Radix**: polymorphism is the `render` prop, never `asChild`. `Button` stamps `role="button"`.
- ⚠️ The token comes from `ownership` when `ownership.kind === "token"`. On the session branch the pane never renders, because the session branch never receives these refusals.

- [ ] **Step 1: Write the failing test**

```ts
  it("shows the code pane when the server asks for a code", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(409, { error: "code_required" }),
    );
    render(<AuthorizationFlow {...tokenProps} />);
    await user.click(screen.getByRole("button", { name: /authorise/i }));
    expect(await screen.findByLabelText(/6.digit code/i)).toBeInTheDocument();
  });

  it("re-posts the typed code on the same ownership proof", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(409, { error: "code_required" }))
      .mockResolvedValueOnce(jsonResponse(201, { ok: true, charge: "succeeded", feePence: 4900 }));
    render(<AuthorizationFlow {...tokenProps} />);
    await user.click(screen.getByRole("button", { name: /authorise/i }));
    await user.type(await screen.findByLabelText(/6.digit code/i), "123456");
    await user.click(screen.getByRole("button", { name: /confirm/i }));
    const body = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(body).toMatchObject({ ownership: tokenProps.ownership, code: "123456" });
  });

  it("tells the subbie how many attempts are left", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(409, { error: "code_invalid", attemptsRemaining: 3 }),
    );
    render(<AuthorizationFlow {...tokenProps} />);
    await user.click(screen.getByRole("button", { name: /authorise/i }));
    expect(await screen.findByText(/3 tries left/i)).toBeInTheDocument();
  });
```

⚠️ `tokenProps`, `fetchMock`, `jsonResponse` and `user` are the existing suite's helpers. **Read the file and reuse whatever it actually defines**; do not add parallel ones.

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run components/dashboard/AuthorizationFlow.test.tsx`
Expected: FAIL, no code input.

- [ ] **Step 3: Widen the state and the post**

```tsx
  const [state, setState] = useState<
    "idle" | "saving" | "flagged" | "code" | "done" | "failed"
  >("idle");
  /** What the server last said about the code, shown above the input. */
  const [codeNotice, setCodeNotice] = useState<string | null>(null);
  const [code, setCode] = useState("");
  /** Set when the lead has no usable mobile and must prove their email instead. */
  const [codeFallback, setCodeFallback] = useState(false);
```

`authorize` gains a second optional argument and sends it:

```tsx
  async function authorize(
    acknowledgedFlagCodes?: readonly SecondCheckCode[],
    presentedCode?: string,
  ) {
    // ...unchanged up to the fetch...
      body: JSON.stringify({ ownership, acknowledgedFlagCodes, code: presentedCode }),
```

Inside the `!res.ok` block, **after** the existing `second_check_flags` branch and before `setState("failed")`:

```tsx
        // The same shape as the second-check branch above: a 409 that reveals a
        // requirement rather than failing, so the customer can satisfy it and
        // re-post the identical proof.
        if (
          res.status === 409 &&
          (refusal?.error === "code_required" ||
            refusal?.error === "code_invalid" ||
            refusal?.error === "code_expired")
        ) {
          setCodeNotice(
            refusal.error === "code_required"
              ? null
              : refusal.error === "code_expired"
                ? "That code has expired. Ask for a new one."
                : `That code was not right. ${refusal.attemptsRemaining ?? 0} tries left.`,
          );
          setState("code");
          return;
        }
```

⚠️ Widen the `refusal` type to include `attemptsRemaining?: number`.

- [ ] **Step 4: Add the request-a-code call, including the sign-in fallback**

```tsx
  /**
   * Ask for a code. TOKEN DOOR ONLY: the session branch never receives these
   * refusals, so this pane never renders there.
   *
   * ⚠️ A lead with no usable mobile falls back to proving their EMAIL, never to
   * skipping the check. That is stricter than the happy path, which is the
   * right direction for a gate in front of an irreversible charge.
   */
  async function requestCode() {
    if (ownership.kind !== "token") return;
    const res = await fetch("/api/upload/authorize-code", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: ownership.token }),
    });
    const body = (await res.json().catch(() => null)) as {
      maskedMobile?: string | null;
      fallback?: string;
    } | null;
    if (body?.fallback === "sign_in") {
      setCodeFallback(true);
      // Mint the magic link to the address on the lead, per spec 7.3.
      await fetch("/api/upload/sign-in-link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: ownership.token }),
      });
      return;
    }
    setCodeNotice(
      body?.maskedMobile
        ? `We sent a code to ${body.maskedMobile}.`
        : "We sent you a code.",
    );
  }
```

- [ ] **Step 5: Render the pane**

Beside the existing `if (state === "done")` early return:

```tsx
  if (state === "code") {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm">
          For your security we need a code from your phone before we authorise
          your return and take payment.
        </p>
        {codeFallback ? (
          <p data-slot="code-fallback" className="text-sm">
            We do not have a mobile number for you, so we have emailed you a
            sign-in link instead. Open it on this device and come back here.
          </p>
        ) : (
          <>
            {codeNotice && (
              <p data-slot="code-notice" className="text-sm">
                {codeNotice}
              </p>
            )}
            <Button type="button" variant="outline" onClick={requestCode}>
              Send me a code
            </Button>
            <label
              className="flex flex-col gap-1 text-sm"
              htmlFor="authorise-code"
            >
              6-digit code
              <input
                id="authorise-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className="rounded-md border px-3 py-2"
              />
            </label>
            <Button type="button" onClick={() => authorize(undefined, code)}>
              Confirm and authorise
            </Button>
          </>
        )}
      </div>
    );
  }
```

⚠️ `htmlFor`/`id` must match, or `getByLabelText` cannot find the input. ⚠️ Base UI `Button` stamps `role="button"`; do not assert `role="link"`. ⚠️ "6-digit code" carries a HYPHEN, not an en or em dash.

- [ ] **Step 6: Run the tests**

Run: `npx vitest run components/dashboard/AuthorizationFlow.test.tsx`
Expected: PASS, every pre-existing test unedited.

- [ ] **Step 7: Commit**

```bash
git add components/dashboard/AuthorizationFlow.tsx components/dashboard/AuthorizationFlow.test.tsx
git commit -m "feat(billing): ask for the one-time code before authorising"
```

---

### Task 8: The receipt, on both doors

**Files:**
- Create: `lib/billing/receipt.ts`
- Modify: `app/api/dashboard/authorize/route.ts` (after `const charge = ...`, before the 201)
- Test: `lib/billing/receipt.test.ts`

**Interfaces:**
- Produces: `sendAuthorizeReceipt(input: { leadId: string; amountPence: number | null }): Promise<void>`

⛔ **It must never throw and never change the response.** A failed text must not lose a recorded authorisation. `sendSmsMessage` already returns rather than throwing; wrap in try/catch anyway, because the store reads can throw.

⚠️ **Sent on every successful authorise, both doors**, from the shared path below the ownership switch. When there was no charge the text omits the amount rather than being suppressed: the point is that an authorisation the customer did not make becomes detectable, and that is true with or without money moving.

- [ ] **Step 1: Write the failing test**

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  mobileFor: vi.fn<(id: string) => Promise<string | null>>(),
  sendSmsMessage: vi.fn<(to: string, body: string) => Promise<{ ok: boolean }>>(),
}));
vi.mock("@/lib/leads/store", () => ({ getLeadStore: () => ({ mobileFor: h.mobileFor }) }));
vi.mock("@/lib/whatsapp/send", () => ({ sendSmsMessage: h.sendSmsMessage }));

import { sendAuthorizeReceipt } from "./receipt";

describe("sendAuthorizeReceipt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.mobileFor.mockResolvedValue("07412 345678");
    h.sendSmsMessage.mockResolvedValue({ ok: true });
  });

  it("names the amount charged", async () => {
    // £49.00, asymmetric against the other band so a swapped constant shows.
    await sendAuthorizeReceipt({ leadId: "lead-1", amountPence: 4900 });
    expect(h.sendSmsMessage.mock.calls[0][1]).toContain("£49.00");
  });

  it("still texts when nothing was charged, without naming an amount", async () => {
    await sendAuthorizeReceipt({ leadId: "lead-1", amountPence: null });
    expect(h.sendSmsMessage).toHaveBeenCalledTimes(1);
    expect(h.sendSmsMessage.mock.calls[0][1]).not.toContain("£");
  });

  it("does nothing when there is no usable mobile", async () => {
    h.mobileFor.mockResolvedValue(null);
    await sendAuthorizeReceipt({ leadId: "lead-1", amountPence: 4900 });
    expect(h.sendSmsMessage).not.toHaveBeenCalled();
  });

  it("never throws when the send fails", async () => {
    h.sendSmsMessage.mockRejectedValue(new Error("boom"));
    await expect(
      sendAuthorizeReceipt({ leadId: "lead-1", amountPence: 4900 }),
    ).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/billing/receipt.test.ts`
Expected: FAIL, cannot resolve `./receipt`.

- [ ] **Step 3: Write the module**

```ts
/**
 * Text a receipt for an authorisation that has just been committed.
 *
 * ⚠️ BOTH DOORS. Called from the shared path of `POST /api/dashboard/authorize`,
 * below the ownership switch, so a token authorise and a session authorise
 * cannot differ about whether the customer was told.
 *
 * ⛔ NEVER THROWS AND NEVER CHANGES THE RESPONSE. The authorisation is already
 * recorded by the time this runs, and a failed text must not lose a fact the
 * customer established. It is also the control that makes section 7.1's
 * residual risk survivable rather than merely accepted: an authorisation
 * nobody made becomes detectable instead of silent.
 */
import { normalizeE164 } from "@/lib/admin/phone";
import { readEnv } from "@/lib/env";
import { getLeadStore } from "@/lib/leads/store";
import { sendSmsMessage } from "@/lib/whatsapp/send";

/** The text a subbie receives. Gated by `npm run check:no-em-dash`. */
function receiptBody(amountPence: number | null): string {
  const base = readEnv("BASE_URL") ?? "https://quibo.co.uk";
  // No charge still gets a receipt: the point is detectability, not the money.
  const charged =
    amountPence === null
      ? "Your tax return is authorised."
      : `Your tax return is authorised and we have charged £${(amountPence / 100).toFixed(2)}.`;
  return `Quibo: ${charged} If this was not you, contact us at ${base}/contact straight away.`;
}

export async function sendAuthorizeReceipt(input: {
  leadId: string;
  amountPence: number | null;
}): Promise<void> {
  try {
    const dialable = normalizeE164(await getLeadStore().mobileFor(input.leadId));
    // No usable number is not an error here. There is nowhere to send it.
    if (!dialable) return;
    const sent = await sendSmsMessage(dialable, receiptBody(input.amountPence));
    if (!sent.ok) {
      // Lead id only: Twilio's error string quotes the destination number.
      console.error("[billing] receipt send failed", { lead: input.leadId });
    }
  } catch {
    console.error("[billing] receipt send threw", { lead: input.leadId });
  }
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run lib/billing/receipt.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Call it from the shared path**

After `const charge = payment ? ... : null;` and before the `return NextResponse.json(...)`:

```ts
  // ⚠️ BOTH DOORS, and deliberately below the ownership switch so it cannot
  // differ between them. Awaited but never allowed to fail the request: the
  // authorisation is already committed and a failed text must not lose it.
  await sendAuthorizeReceipt({
    leadId,
    amountPence: charge?.status === "succeeded" ? (payment?.amountPence ?? null) : null,
  });
```

- [ ] **Step 6: Run the route suite**

Run: `npx vitest run app/api/dashboard/authorize/route.test.ts`
Expected: PASS, unedited.

- [ ] **Step 7: Commit**

```bash
git add lib/billing/receipt.ts lib/billing/receipt.test.ts app/api/dashboard/authorize/route.ts
git commit -m "feat(billing): text a receipt on every authorise"
```

---

### Task 9: Documentation

**Files:**
- Modify: `CLAUDE.md` (Billing section, Customer MFA section)
- Modify: `.claude/rules/billing.md`, `.claude/rules/customer-mfa.md`
- Create: `docs/authorise-code-enablement.md`

- [ ] **Step 1: Record the flag and its enablement order**

`docs/authorise-code-enablement.md` states: the flag defaults closed; **UK SMS geo-permission on the Twilio account is the blocking prerequisite**; the proof is a real UK handset receiving a real code from the target environment; and the order is (1) enable geo-permission, (2) verify a send on staging, (3) set `AUTHORIZE_CODE_REQUIRED=true` on staging, (4) walk the close end to end, (5) production.

- [ ] **Step 2: Correct the spec's two identifier spellings**

Add a short note to `docs/superpowers/specs/2026-09-16-document-review-redesign-design.md` §7.2 recording that the route is `/api/upload/authorize-code` and the column `last_authorize_code_sent_at`, American as code spelling requires, and that the spec's British forms were wrong.

- [ ] **Step 3: Update the CLAUDE.md billing warning**

The standing ⛔ says the charge fires at authorisation. That is unchanged by this work and must not be softened. Add only that the token branch now requires a one-time code when `AUTHORIZE_CODE_REQUIRED` is set, and that the receipt goes out on both doors.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md .claude/rules/ docs/
git commit -m "docs: record the authorise code, its flag and its enablement order"
```

---

## Pre-PR gauntlet

⚠️ CLAUDE.md's own list omits two standalone CI steps. Run all six:

```bash
npm test
npm run typecheck
npm run build
npm run check:no-em-dash
npm run check:american-identifiers
npm run lint
```

Then `npm run preview` (the Cloudflare runtime sees the new `crypto.subtle` path). ⚠️ `timeout` does not exist on macOS and a pipe swallows "command not found": read the output, do not trust the exit code alone.

## What this plan deliberately does NOT do

- **It does not move the charge to handover.** The mandate and `/terms` §3 both say the fee is taken at handover while the code charges at authorise. That contradiction is live, pre-existing, and Rich's and Aaron's to resolve. Adding a gate in front of the charge does not change what the charge promises.
- **It does not touch the session branch.** Already authenticated, and customer MFA gates it when enabled.
- **It does not build beat D.** The confirm redesign is stage 5b and depends on stage 3's beats existing.
