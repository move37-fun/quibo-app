# Capture creates the account — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make web capture create the subbie's Supabase auth account and mint their upload token, so Rich's page 3 "creates their account" and his pages 4–5 (the uploads) are reachable for a web lead.

**Architecture:** One new pure-ish orchestrator, `lib/leads/provision.ts`, calls two functions that already exist (`createCustomerAccount`, `getCisDocumentStore().createUploadLink`). `app/api/leads/route.ts` calls it **after** a successful insert and never lets its failure change the capture's status code. No session is minted and no email is sent; `components/calculator/steps/DoneStep.tsx` swaps its `/signup` hand-off for a statement that the account exists.

**Tech Stack:** Next.js 16 App Router (route handlers), TypeScript strict, Vitest (`environment: "node"` by default, `// @vitest-environment jsdom` per-file for component tests), Testing Library, Biome.

**Spec:** [`docs/superpowers/specs/2026-09-07-capture-creates-account-design.md`](../specs/2026-09-07-capture-creates-account-design.md)

## Global Constraints

- **British English** in all prose, comments, commit messages and copy (`organise`, `behaviour`, `licence` as noun). Never respell an external identifier.
- **Never commit to `develop` or `main`.** Work on `feature/capture-creates-account`; a PreToolUse hook blocks commits on protected branches. PR title must be a Conventional Commit.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before every commit. Use the pinned Node: `export PATH="$HOME/.nvm/versions/node/v24.15.0/bin:$PATH"` (`.nvmrc` is 24.15.0; shell Node 25 breaks `npm ci`).
- **Run `npm ci` first** — this worktree has no `node_modules` of its own.
- **`npm run lint` output is mangled by the RTK hook** (it parses Biome as ESLint). Use `rtk proxy npx biome check .`.
- **The upload token is a credential.** Never log it, never put it in audit metadata, never `console.log` it. (`CreateLinkResult.token`'s own docstring.)
- **No session is minted at capture and no auth email is sent at capture.** Both are spec decisions (§2.1, §2.2), not implementation latitude.
- **Provisioning must never change the capture's status code.** A saved lead returns 201 regardless (spec §4.3).
- Comment on what you change: new exported functions get a purpose line; a changed decision gets its *why*.

---

### Task 1: `provisionCapturedLead`

Creates the account and mints the token for one freshly inserted lead. Never throws.

**Files:**
- Create: `lib/leads/provision.ts`
- Test: `lib/leads/provision.test.ts`

**Interfaces:**
- Consumes: `createCustomerAccount(email: string, name: string): Promise<CreateCustomerAccountResult>` from `@/lib/auth/customer-account`, where `CreateCustomerAccountResult` is `{ ok: boolean; userId?: string; reason?: "exists" | "not_configured" | "failed" }`. `getCisDocumentStore(): CisDocumentStore` from `@/lib/cis-documents/store`, whose `createUploadLink(leadId: string): Promise<CreateLinkResult>` returns `{ ok: boolean; link?: string; token?: string; error?: string; reason?: string }`.
- Produces: `provisionCapturedLead(input: { leadId: string; email: string; name: string }): Promise<ProvisionResult>` and `interface ProvisionResult { account: boolean; token?: string }`. Task 2 consumes both.

- [ ] **Step 1: Write the failing test**

Create `lib/leads/provision.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `provisionCapturedLead` is the one place a web capture gains an account and a
 * token, and its whole contract is that it CANNOT fail the capture. So every test
 * here is about a degraded dependency still returning a usable result.
 */
const calls = vi.hoisted(() => ({
  accounts: [] as { email: string; name: string }[],
  links: [] as string[],
  accountResult: { ok: true, userId: "user_1" } as {
    ok: boolean;
    userId?: string;
    reason?: string;
  },
  linkResult: { ok: true, token: "tok_1", link: "http://x/upload/tok_1" } as {
    ok: boolean;
    token?: string;
    link?: string;
  },
}));

vi.mock("@/lib/auth/customer-account", () => ({
  createCustomerAccount: async (email: string, name: string) => {
    calls.accounts.push({ email, name });
    return calls.accountResult;
  },
}));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    createUploadLink: async (leadId: string) => {
      calls.links.push(leadId);
      return calls.linkResult;
    },
  }),
}));

import { provisionCapturedLead } from "./provision";

const input = { leadId: "lead_1", email: "dave@example.com", name: "Dave Smith" };

beforeEach(() => {
  calls.accounts = [];
  calls.links = [];
  calls.accountResult = { ok: true, userId: "user_1" };
  calls.linkResult = { ok: true, token: "tok_1", link: "http://x/upload/tok_1" };
});

describe("provisionCapturedLead", () => {
  it("creates the account and mints the token for the lead", async () => {
    const result = await provisionCapturedLead(input);

    expect(result).toEqual({ account: true, token: "tok_1" });
    expect(calls.accounts).toEqual([
      { email: "dave@example.com", name: "Dave Smith" },
    ]);
    expect(calls.links).toEqual(["lead_1"]);
  });

  it("treats an already-existing account as provisioned", async () => {
    // createCustomerAccount reports a duplicate address as ok:true/reason:"exists",
    // and that IS the happy path: the same person may have captured before, or
    // arrived via the Facebook form, which pre-creates accounts.
    calls.accountResult = { ok: true, reason: "exists" };

    const result = await provisionCapturedLead(input);

    expect(result.account).toBe(true);
    expect(result.token).toBe("tok_1");
  });

  it("still mints the token when the account cannot be created", async () => {
    // An unconfigured service client must not cost the subbie their upload door.
    calls.accountResult = { ok: false, reason: "not_configured" };

    const result = await provisionCapturedLead(input);

    expect(result).toEqual({ account: false, token: "tok_1" });
  });

  it("reports no token when minting fails, without throwing", async () => {
    calls.linkResult = { ok: false };

    const result = await provisionCapturedLead(input);

    expect(result).toEqual({ account: true, token: undefined });
  });

  it("does not throw when a dependency throws", async () => {
    // Neither dependency is documented as throwing, but this function's caller
    // returns 201 on the strength of it never doing so — so the guarantee is
    // asserted rather than assumed.
    calls.linkResult = { ok: true, token: "tok_1" };
    const boom = vi
      .spyOn(await import("@/lib/auth/customer-account"), "createCustomerAccount")
      .mockRejectedValue(new Error("network"));

    const result = await provisionCapturedLead(input);

    expect(result.account).toBe(false);
    boom.mockRestore();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
export PATH="$HOME/.nvm/versions/node/v24.15.0/bin:$PATH"
npx vitest run lib/leads/provision.test.ts
```

Expected: FAIL — `Failed to resolve import "./provision"`.

- [ ] **Step 3: Write the minimal implementation**

Create `lib/leads/provision.ts`:

```ts
/**
 * Give a freshly captured web lead the two things it has never had: a Supabase auth
 * account, and an upload token.
 *
 * WHY THIS EXISTS. `createCustomerAccount` had exactly one call site — the Facebook
 * lead-form intake — so a subbie who captured through the calculator got a `leads`
 * row and nothing else: no account, no durable link, and therefore no door onto the
 * upload pages. Rich, 4 Sep 2026: "doing this creates their account".
 *
 * ORDERED AFTER THE INSERT BY ITS CALLER, and that is the difference from
 * lib/lead-form/intake.ts, which creates the account BEFORE saving the lead. That
 * order is the documented cause of the residue in lib/privacy/erasure-map.ts: a save
 * failure there leaves an `auth.users` row with no `leads` row, which an erasure
 * request starting from a lead cannot find. Running strictly after a successful
 * insert means a failed capture leaves nothing behind.
 *
 * NEVER THROWS, AND NEVER SENDS MAIL. The caller returns 201 for any saved lead, so
 * this reports failure in its result rather than by raising — a lead is what the
 * campaign paid for, and losing one because GoTrue was rate-limited would be strictly
 * worse than a lead we provision by hand. Mail is deliberately not sent here: auth
 * email is capped at 30/hour project-wide and shared with /login, so a busy hour of
 * captures would lock staff out. The sign-in link is minted on demand instead —
 * app/api/upload/sign-in-link.
 */

import "server-only";
import { createCustomerAccount } from "@/lib/auth/customer-account";
import { getCisDocumentStore } from "@/lib/cis-documents/store";

export interface ProvisionResult {
  /**
   * An auth account now exists for this address — including one that already
   * existed, which `createCustomerAccount` reports as success.
   */
  account: boolean;
  /**
   * The upload token, when one was minted. Absent when minting failed.
   *
   * ⚠️ THE TOKEN IS THE CREDENTIAL. It may be returned to the browser that just
   * captured, and must never be logged or put in audit metadata.
   */
  token?: string;
}

export async function provisionCapturedLead(input: {
  leadId: string;
  email: string;
  name: string;
}): Promise<ProvisionResult> {
  const account = await createCustomerAccount(input.email, input.name).catch(
    () => ({ ok: false }),
  );
  const minted = await getCisDocumentStore()
    .createUploadLink(input.leadId)
    .catch(() => ({ ok: false, token: undefined }));

  return {
    account: account.ok,
    token: minted.ok ? minted.token : undefined,
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

```bash
npx vitest run lib/leads/provision.test.ts
```

Expected: PASS (5 tests).

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npm run typecheck
rtk proxy npx biome check .
git add lib/leads/provision.ts lib/leads/provision.test.ts
git commit -m "feat(leads): provision an account and upload token for a captured lead"
```

---

### Task 2: Call it from `/api/leads`, after the insert

**Files:**
- Modify: `app/api/leads/route.ts:145-146` (the `save` call and the response)
- Test: `app/api/leads/route.test.ts` (extend; the file exists and already mocks the store)

**Interfaces:**
- Consumes: `provisionCapturedLead` / `ProvisionResult` from Task 1. `SaveLeadResult` from `@/lib/leads/store` is `{ ok: boolean; id?: string; error?: string; duplicateEvidenceRef?: boolean }`.
- Produces: the 201 response body gains an optional `token?: string`. Task 3's `DoneStep` does **not** consume it directly (the container does); no later task depends on this shape.

> **Why the condition is only `result.ok && result.id`, with no duplicate branch.** `duplicateEvidenceRef` fires on the `leads_consent_evidence_ref_key` violation, and `consentEvidenceRef` is set only by the lead-form and cohort-import writers — the `Lead` docstring says "Absent for web captures, where this row is itself the record", and this route never sets it. So web capture has no dedupe, every submission inserts, and provisioning per insert mints exactly one token per `leads` row. See spec §4.2.

- [ ] **Step 1: Write the failing tests**

Append to `app/api/leads/route.test.ts`. First extend the hoisted mock block at the top of the file so the store's result is controllable, and add mocks for the two provisioning dependencies — place these beside the existing `vi.mock("@/lib/leads/store", …)`:

```ts
/**
 * Provisioning is mocked at the `provisionCapturedLead` seam rather than at its two
 * dependencies, because what this route owns is WHEN it is called and what happens
 * when it fails — the account/token mechanics are Task 1's tests.
 */
const provisioning = vi.hoisted(() => ({
  calls: [] as { leadId: string; email: string; name: string }[],
  result: { account: true, token: "tok_1" } as {
    account: boolean;
    token?: string;
  },
  throws: false,
}));

vi.mock("@/lib/leads/provision", () => ({
  provisionCapturedLead: async (input: {
    leadId: string;
    email: string;
    name: string;
  }) => {
    provisioning.calls.push(input);
    if (provisioning.throws) throw new Error("provisioning exploded");
    return provisioning.result;
  },
}));
```

The existing `vi.mock("@/lib/leads/store", …)` returns a hardcoded `{ ok: true, id: "lead_1" }`. Change its `save` to read from the hoisted block so a failed insert can be simulated, and add `saveResult` to `saved`:

```ts
// in the existing `saved` hoisted object, add:
//   saveResult: { ok: true, id: "lead_1" } as { ok: boolean; id?: string; error?: string },
// and in the existing mock, replace the return with:
//   return saved.saveResult;
```

Then add the new describe block at the end of the file:

```ts
describe("POST /api/leads — provisioning the account and token", () => {
  beforeEach(() => {
    provisioning.calls = [];
    provisioning.result = { account: true, token: "tok_1" };
    provisioning.throws = false;
    saved.saveResult = { ok: true, id: "lead_1" };
  });

  it("provisions the saved lead and returns its token", async () => {
    const response = await POST(post(body()));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      id: "lead_1",
      token: "tok_1",
    });
    expect(provisioning.calls).toEqual([
      { leadId: "lead_1", email: "dave@example.com", name: "Dave Smith" },
    ]);
  });

  it("does not provision when the insert failed", async () => {
    // THE ORDERING GUARANTEE. Provisioning runs strictly after a successful insert,
    // so a failed capture cannot leave an orphan auth.users row — the residue
    // lib/privacy/erasure-map.ts documents for the Facebook path, which creates the
    // account first. Asserted on call count, since the residue is invisible in the
    // response.
    saved.saveResult = { ok: false, error: "Could not save your details." };

    const response = await POST(post(body()));

    expect(response.status).toBe(500);
    expect(provisioning.calls).toEqual([]);
  });

  it("does not provision a duplicate that wrote no row", async () => {
    // Unreachable from the web form today (it sets no consentEvidenceRef), but the
    // rule is "provision what was inserted", and `ok:false` with an id is exactly
    // the shape that would otherwise mint a second token on an existing lead.
    saved.saveResult = { ok: false, id: "lead_existing" };

    await POST(post(body()));

    expect(provisioning.calls).toEqual([]);
  });

  it("still returns 201 when provisioning fails outright", async () => {
    // A lead is what the campaign paid for. Losing one because GoTrue was
    // rate-limited would be strictly worse than provisioning it by hand.
    provisioning.throws = true;

    const response = await POST(post(body()));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({ ok: true });
  });

  it("omits the token when none was minted", async () => {
    provisioning.result = { account: false };

    const response = await POST(post(body()));
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(201);
    expect(payload.token).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
npx vitest run app/api/leads/route.test.ts
```

Expected: FAIL — the new block fails because the route neither calls provisioning nor returns a token (`provisioning.calls` is `[]`, and `token` is absent from the 201 body).

- [ ] **Step 3: Write the minimal implementation**

In `app/api/leads/route.ts`, add the import beside the existing ones:

```ts
import { provisionCapturedLead } from "@/lib/leads/provision";
```

Replace lines 145–146:

```ts
  const result = await getLeadStore().save(lead);
  return NextResponse.json(result, { status: result.ok ? 201 : 500 });
```

with:

```ts
  const result = await getLeadStore().save(lead);

  // PROVISION ONLY WHAT WAS INSERTED, and only after the insert.
  //
  // Ordered after the save on purpose — the reverse of lib/lead-form/intake.ts,
  // which creates the account first and so leaves an `auth.users` row with no
  // `leads` row when the insert fails (the residue documented in
  // lib/privacy/erasure-map.ts, which matches on email and therefore cannot be
  // found from a lead that does not exist).
  //
  // `ok && id` is the whole condition: there is no duplicate branch to consider,
  // because `duplicateEvidenceRef` fires on `consentEvidenceRef`, which only the
  // lead-form and cohort-import writers set. Web capture has no dedupe, so every
  // submission inserts, and provisioning per insert mints exactly one token per
  // lead row — which is the invariant that keeps staff revocation meaningful.
  //
  // NEVER fatal: a saved lead is a 201 whatever this does. provisionCapturedLead
  // does not throw, and the catch is belt-and-braces on that promise rather than a
  // second error path.
  const provisioned =
    result.ok && result.id
      ? await provisionCapturedLead({
          leadId: result.id,
          email: lead.email,
          name: lead.name,
        }).catch(() => undefined)
      : undefined;

  // The token goes to the browser that just captured, so it can offer the upload
  // door immediately. It is the CREDENTIAL — it must never be logged from here.
  return NextResponse.json(
    provisioned?.token ? { ...result, token: provisioned.token } : result,
    { status: result.ok ? 201 : 500 },
  );
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
npx vitest run app/api/leads/route.test.ts
```

Expected: PASS — the pre-existing tax-year tests plus the five new ones.

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npm run typecheck
rtk proxy npx biome check .
git add app/api/leads/route.ts app/api/leads/route.test.ts
git commit -m "feat(leads): create the account and mint the upload token at web capture"
```

---

### Task 3: Tell the subbie, and retire the comment that says we cannot

**Files:**
- Modify: `components/calculator/steps/DoneStep.tsx` (the persistence paragraph, the account CTA block, and the two comments asserting no account/link exists)
- Test: `components/calculator/steps/DoneStep.test.tsx` (extend)

**Interfaces:**
- Consumes: nothing new. `DoneStep`'s props are unchanged: `{ trade: Trade; onFileHelp: () => void; onAccountPrompt?: () => void; accountsEnabled?: boolean }`.
- Produces: nothing later tasks rely on.

> The `⚠️ THIS PATH HAS NO ACCOUNT YET` and `NOR IS THERE A 90-DAY LINK HERE` comments both become false the moment Task 2 lands. They are rewritten, not deleted: the reason they exist — a screen must not promise an account that does not exist — is what the new copy has to keep satisfying in the other direction. It must still not imply the subbie is **signed in**, because no session is minted (spec §2.1), and must still not claim their calculator progress is saved, because `resume.ts` keeps that in `sessionStorage`.

- [ ] **Step 1: Write the failing test**

Append to `components/calculator/steps/DoneStep.test.tsx`:

```ts
describe("DoneStep — the account now exists", () => {
  it("says the account is ready without claiming a session", () => {
    // Capture creates the account (Rich, 4 Sep 2026), but no session is minted:
    // every sign-in still costs a click in the inbox, so this screen must not
    // imply the subbie is already logged in.
    render(
      <DoneStep trade={trade} onFileHelp={() => {}} accountsEnabled={true} />,
    );

    expect(screen.getByText(/your account is ready/i)).toBeTruthy();
    expect(screen.queryByText(/you(&#39;| a)?re (now )?signed in/i)).toBeNull();
    expect(screen.queryByText(/logged in/i)).toBeNull();
  });

  it("offers the sign-in link rather than sending them to sign up", () => {
    // /signup would ask them to retype the address we just stored, and would read
    // as creating an account they already have.
    render(
      <DoneStep trade={trade} onFileHelp={() => {}} accountsEnabled={true} />,
    );

    expect(screen.queryByRole("link", { name: /create an account/i })).toBeNull();
    expect(screen.getByRole("button", { name: /sign-in link/i })).toBeTruthy();
  });

  it("still does not claim the calculator progress is saved", () => {
    // resume.ts keeps step/figure state in sessionStorage — "gone when the tab
    // closes" — so this remains false about the thing this screen ends.
    render(
      <DoneStep trade={trade} onFileHelp={() => {}} accountsEnabled={true} />,
    );

    expect(screen.queryByText(/progress is saved/i)).toBeNull();
  });
});
```

If the existing file has no `trade` fixture in scope, reuse its current one; otherwise add above the block:

```ts
const maybeTrade = getTradeById("plumber");
if (!maybeTrade) throw new Error("fixture trade missing from config/trades.ts");
const trade: Trade = maybeTrade;
```

with `import { getTradeById, type Trade } from "@/config/trades";`.

- [ ] **Step 2: Run the test to verify it fails**

```bash
npx vitest run components/calculator/steps/DoneStep.test.tsx
```

Expected: FAIL — "your account is ready" is not on the screen, and the CTA is still a `/signup` link.

- [ ] **Step 3: Write the minimal implementation**

In `components/calculator/steps/DoneStep.tsx`, replace the persistence paragraph's comment and text (the `⚠️ THIS PATH HAS NO ACCOUNT YET` block and the `Your details are safe with us` paragraph) with:

```tsx
      {/* PERSISTENCE, STATED — and this path can now promise more than it could.
          Web capture creates the auth account and mints the 90-day upload token
          (app/api/leads → lib/leads/provision.ts), so the two prohibitions that
          used to sit here — "THIS PATH HAS NO ACCOUNT YET" and "NOR IS THERE A
          90-DAY LINK HERE" — are both spent.

          What has NOT changed is what the screen may imply. NO SESSION IS MINTED
          AT CAPTURE: signing in still costs a click on an emailed link, because a
          session granted on a typed address would open an existing subbie's claim
          to anyone who knows their email (see the spec, §2.1). So "your account is
          ready" is the strongest true claim here — never "you're signed in".

          And the calculator's own step/figure state is still NOT durable:
          resume.ts keeps it in sessionStorage, "gone when the tab closes", so
          "your progress is saved" would still be false. */}
      <p className="text-muted-foreground mt-2 text-sm">
        Your account is ready and your details are safe with us — you won&apos;t
        need to fill any of that in again.
      </p>
```

Replace the `accountsEnabled &&` CTA block with the on-demand sign-in link. Keep `onAccountPrompt` firing on click — the container owns every `track()` call:

```tsx
      {/*
        The hand-off from an anonymous estimate into the account, which now already
        exists. It used to point at /signup, which asked the subbie to retype the
        address we had just stored — and, once capture provisions the account, would
        read as creating one they already have.

        ON DEMAND, NOT AT CAPTURE. Nothing was emailed when they submitted: auth
        email is capped at 30/hour project-wide and shared with /login, so a busy
        hour of captures would lock staff out too. Pressing this mints a fresh link,
        which is also the only useful kind — magic links expire in about an hour.

        A BUTTON, NOT A LINK, on purpose: it POSTs to mint a link rather than
        navigating, so `variant="subtle-link"` carries the link-shaped styling while
        the element stays a real button (see .claude/rules/design-system.md on
        Button's resolved role).
      */}
      {accountsEnabled && (
        <Button
          variant="subtle-link"
          className="w-full mt-3"
          onClick={onAccountPrompt}
        >
          Email me a sign-in link →
        </Button>
      )}
```

Remove the now-unused `Link` import if nothing else in the file uses it.

> **Wiring note for the implementer:** this task changes the copy and the affordance only. The click currently reports intent via `onAccountPrompt`; actually POSTing to `/api/upload/sign-in-link` needs the token, which `DoneStep` does not receive. Leave that to Task 4 rather than threading a token prop here — and do **not** leave the button doing nothing silently past Task 4.

- [ ] **Step 4: Run the tests to verify they pass**

```bash
npx vitest run components/calculator/steps/DoneStep.test.tsx
```

Expected: PASS.

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npm run typecheck
rtk proxy npx biome check .
git add components/calculator/steps/DoneStep.tsx components/calculator/steps/DoneStep.test.tsx
git commit -m "feat(calculator): tell the subbie their account is ready at capture"
```

---

### Task 4: Make the button actually mint a link

**Files:**
- Modify: `components/Calculator.tsx` (hold the token from the capture response; pass a handler to `DoneStep`)
- Modify: `components/calculator/steps/DoneStep.tsx` (accept and call the handler; disable when there is no token)
- Test: `components/calculator/steps/DoneStep.test.tsx` (extend)

**Interfaces:**
- Consumes: the `token` field Task 2 added to the 201 body; `POST /api/upload/sign-in-link`, which takes `{ token }` and returns `{ ok, email?, error? }` where `error` may be `"rate_limited"`.
- Produces: `DoneStep` gains `onSendSignInLink?: () => void` and `signInLinkState?: "idle" | "sending" | "sent" | "error"`. No later task depends on these.

- [ ] **Step 1: Write the failing test**

Append to `components/calculator/steps/DoneStep.test.tsx`:

```ts
describe("DoneStep — sending the sign-in link", () => {
  it("calls the handler when pressed", () => {
    const onSendSignInLink = vi.fn();
    render(
      <DoneStep
        trade={trade}
        onFileHelp={() => {}}
        accountsEnabled={true}
        onSendSignInLink={onSendSignInLink}
      />,
    );

    screen.getByRole("button", { name: /sign-in link/i }).click();

    expect(onSendSignInLink).toHaveBeenCalledOnce();
  });

  it("confirms once sent, without naming the address back", () => {
    render(
      <DoneStep
        trade={trade}
        onFileHelp={() => {}}
        accountsEnabled={true}
        onSendSignInLink={() => {}}
        signInLinkState="sent"
      />,
    );

    expect(screen.getByText(/check your email/i)).toBeTruthy();
  });

  it("hides the button entirely when there is no token to send against", () => {
    // The route is authenticated by the upload token alone, so with no token there
    // is nothing to press. Better absent than present-and-broken.
    render(
      <DoneStep trade={trade} onFileHelp={() => {}} accountsEnabled={true} />,
    );

    expect(screen.queryByRole("button", { name: /sign-in link/i })).toBeNull();
  });
});
```

> Note this **replaces** Task 3's second assertion (`getByRole("button", { name: /sign-in link/i })` with no handler passed). Update that Task 3 test to pass `onSendSignInLink={() => {}}` so both hold.

- [ ] **Step 2: Run the tests to verify they fail**

```bash
npx vitest run components/calculator/steps/DoneStep.test.tsx
```

Expected: FAIL — `DoneStep` accepts neither prop.

- [ ] **Step 3: Write the minimal implementation**

In `DoneStep.tsx`, extend the props:

```tsx
  /**
   * Mint and email a fresh sign-in link. Absent when the capture returned no
   * upload token — the route is authenticated by that token, so with none there is
   * nothing to send and the button is not rendered at all.
   */
  onSendSignInLink?: () => void;
  /** Drives the button's label and the confirmation line. */
  signInLinkState?: "idle" | "sending" | "sent" | "error";
```

Render the block conditional on **both** the flag and the handler:

```tsx
      {accountsEnabled && onSendSignInLink && (
        <>
          <Button
            variant="subtle-link"
            className="w-full mt-3"
            disabled={signInLinkState === "sending"}
            onClick={() => {
              onAccountPrompt?.();
              onSendSignInLink();
            }}
          >
            {signInLinkState === "sending"
              ? "Sending…"
              : "Email me a sign-in link →"}
          </Button>
          {signInLinkState === "sent" && (
            <p className="text-muted-foreground mt-2 text-sm">
              Check your email — the link signs you straight in.
            </p>
          )}
          {signInLinkState === "error" && (
            <p className="text-muted-foreground mt-2 text-sm">
              We couldn&apos;t send that just now. Try again in a few minutes.
            </p>
          )}
        </>
      )}
```

In `components/Calculator.tsx`: store the `token` from the capture response alongside the existing captured state, add a `signInLinkState` state, and pass both down. The handler POSTs to `/api/upload/sign-in-link` with `{ token }`, setting `"sending"`, then `"sent"` on `ok`, else `"error"`. Do not log the token.

- [ ] **Step 4: Run the tests to verify they pass**

```bash
npx vitest run components/calculator/steps/DoneStep.test.tsx components/Calculator.test.tsx
```

Expected: PASS.

- [ ] **Step 5: Typecheck, lint, commit**

```bash
npm run typecheck
rtk proxy npx biome check .
git add components/Calculator.tsx components/calculator/steps/DoneStep.tsx components/calculator/steps/DoneStep.test.tsx
git commit -m "feat(calculator): mint a sign-in link on demand from the done step"
```

---

### Task 5: Update the records of what holds lead data

**Files:**
- Modify: `lib/privacy/erasure-map.ts` (the `auth.users` entry's `why`)
- Modify: `CLAUDE.md` (Lead Capture section — one line)
- Test: `lib/privacy/erasure-map.test.ts` (extend if it asserts on prose; otherwise no test change)

**Interfaces:** none — documentation of record.

- [ ] **Step 1: Read the entry and its test**

```bash
grep -n "auth.users" -A 8 lib/privacy/erasure-map.ts
grep -n "auth.users" lib/privacy/erasure-map.test.ts
```

The entry's `why` currently opens "The Facebook lead-form automation pre-creates this account at intake, before the subbie ever meets a signup form, so it exists for every such lead". Two clauses in it stay true and must not be softened: the account is referenced from nowhere in the schema, so deleting the lead row leaves it live; and the account-before-save residue still exists **for the Facebook path**, which this work does not touch.

- [ ] **Step 2: Rewrite the `why`**

Replace the opening attribution so it covers both writers, keeping the rest of the entry intact:

```
why: "BOTH capture paths pre-create this account: the Facebook lead-form automation at intake, and — since 2026-09-07 — web capture through the calculator (app/api/leads → lib/leads/provision.ts). So it exists for effectively every lead, including the majority who never sign in or engage further. Nothing in the schema references it from `leads`, so deleting the lead row leaves the account live. Must be removed explicitly via auth.admin.deleteUser, which also revokes any session. ⚠️ KNOWN RESIDUE ON THE FACEBOOK PATH ONLY, DOCUMENTED RATHER THAN FIXED: createCustomerAccount runs BEFORE the lead insert there (lib/lead-form/intake.ts), so a save failure leaves an auth.users row with NO leads row at all. This entry matches on email, so an erasure request that starts from a lead cannot find it — there is nothing to start from. The web path deliberately runs provisioning AFTER a successful insert and so cannot produce that residue. Such a row holds only the email and the name from the form, and the erasure mechanism (still unbuilt — docs/consent-withdrawal.md) will have to sweep auth.users by email independently of `leads` rather than deriving the address from one."
```

- [ ] **Step 3: Add the CLAUDE.md line**

In the **Lead Capture** section, after the paragraph on `LeadStore`, add:

```markdown
**Web capture now creates the account too** (7 Sep 2026, Rich's page 3). `POST /api/leads`
calls `provisionCapturedLead` ([lib/leads/provision.ts](lib/leads/provision.ts)) after a
successful insert, which creates the Supabase auth account and mints the 90-day upload
token — so `createCustomerAccount` no longer has a single call site, and a web-captured
lead is no longer a `leads` row and nothing else. **No session is minted and no mail is
sent at capture**: a session granted on a typed address would open an existing subbie's
claim, and auth email is capped at 30/hour project-wide shared with `/login`. The
sign-in link is minted on demand via `/api/upload/sign-in-link`. Provisioning is ordered
AFTER the insert, unlike [lib/lead-form/intake.ts](lib/lead-form/intake.ts), whose
account-then-save order is the documented cause of orphan `auth.users` rows.
```

- [ ] **Step 4: Run the full suite**

```bash
npx vitest run
npm run typecheck
rtk proxy npx biome check .
```

Expected: all green. If `erasure-map.test.ts` asserts on the old prose, update the assertion to match the new text.

- [ ] **Step 5: Commit**

```bash
git add lib/privacy/erasure-map.ts lib/privacy/erasure-map.test.ts CLAUDE.md
git commit -m "docs(privacy): record that web capture creates the auth account too"
```

---

### Task 6: Verify end to end and open the PR

**Files:** none modified.

- [ ] **Step 1: Full gauntlet**

```bash
export PATH="$HOME/.nvm/versions/node/v24.15.0/bin:$PATH"
npx vitest run
npm run typecheck
rtk proxy npx biome check .
npm run build
```

All four must pass. `npm run build` matters here because Turbopack — not Vitest's esbuild — is the only thing that reproduces the JSX-entity whitespace fault described in `.claude/rules/design-system.md`, and Task 3 edits JSX text nodes.

- [ ] **Step 2: E2E**

```bash
lsof -nP -iTCP:3000 -sTCP:LISTEN   # must be empty, or Playwright adopts a foreign server
rtk proxy npm run test:e2e
```

Expected: 4 passed. E2E is a required CI check and is not in the repo's pre-PR list, so run it explicitly.

- [ ] **Step 3: Prove the capture path by hand**

```bash
npm run dev
```

Then POST a capture and confirm a token comes back, and that no token is echoed into the server log:

```bash
curl -s -X POST http://localhost:3000/api/leads \
  -H 'Content-Type: application/json' \
  -d '{"product":"other","source":"/","name":"Dave Smith","mobile":"07700 900123","email":"dave+plan@example.com","consent":true,"taxYear":"2025-26"}' | head -c 400
```

Expected: `201` with `"ok":true`, an `id`, and a `token`. With no Supabase configured locally the in-memory stores serve both, so this exercises the wiring rather than the real account creation.

- [ ] **Step 4: Open the PR**

```bash
git push -u origin feature/capture-creates-account
gh pr create --base develop \
  --title "feat(leads): create the customer account at web capture" \
  --body "<see the spec; summarise the three findings and both deliberate omissions>"
```

The body must state: no session at capture and why; no mail at capture and the 30/hour shared cap; mint-once per inserted row and why there is no duplicate branch; and that the Facebook path's ordering residue is deliberately untouched.

---

## Self-Review

**Spec coverage:** §3's six in-scope items map to Task 1 (`provision.ts`), Task 2 (`/api/leads`), Task 3 + Task 4 (`DoneStep`), Task 5 (`erasure-map.ts`, CLAUDE.md). §4.1 ordering → Task 2 Step 3 and its second test. §4.2 mint-once → Task 2's condition and its duplicate test. §4.3 never-fatal → Task 1's degraded-dependency tests and Task 2's 201-on-failure test. §4.4's three copy constraints → Task 3's three tests. §5's four test groups → Tasks 1–3. §2.1/§2.2 decisions → Global Constraints, and asserted in Task 3.

**Gap found and closed:** the spec lists `EstimatePanel.tsx` in scope (§3 item 4) and no task covered it. It is a *read*, not a known change — its line 136 comment reasons about account existence for the Facebook path, which stays true — so it is folded into Task 3 as the note below rather than a task with no deliverable.

> **Task 3 addendum:** read `components/estimate/EstimatePanel.tsx` around line 136. Its comment reasons about the account already existing for a lead-form lead; that remains true. Change it **only** if it asserts something now false about web captures. If unchanged, say so in the PR body so a reviewer knows it was checked rather than missed.

**Placeholder scan:** no TBD/TODO. The one prose-summarised step is Task 4's `Calculator.tsx` wiring (state plus a fetch), which is described by its states and its endpoint contract; the PR-body bullet in Task 6 Step 4 is intentionally a checklist of required content, not a placeholder.

**Type consistency:** `ProvisionResult { account: boolean; token?: string }` is defined in Task 1 and consumed under that name in Task 2. `provisionCapturedLead(input: { leadId; email; name })` matches between Task 1's implementation, Task 2's mock and Task 2's call site. `SaveLeadResult`'s `ok`/`id` are used exactly as declared. `DoneStep`'s new props (`onSendSignInLink`, `signInLinkState`) are introduced in Task 4 and Task 3's test is explicitly updated to match, which is the one cross-task edit in the plan.
