# Tokenised-journey back press Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop one browser back press exiling a subbie from their tokenised journey, and give the calculator's ending screen a working way onward.

**Architecture:** Three surgical changes plus one new server seam. We stop setting the trap (`location.replace` at capture), make re-entry harmless (one clamp arm retargets to `"done"`), and give `DoneStep` a real ending backed by a new `resolveResumeTarget` helper and two thin routes: a JSON probe that answers only a boolean, and a form POST that answers `303 See Other` with the token in the `Location` header so it never enters JavaScript.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest, Supabase (service-role client), Cloudflare Workers via OpenNext.

**Spec:** `docs/superpowers/specs/2026-09-14-tokenised-journey-back-press-design.md`

## Global Constraints

Every task's requirements implicitly include these.

- **`leadId` never appears in a URL.** It travels in a POST body only. It is not an ownership proof, and the Meta Pixel reads the full document URL on load.
- **The upload token never appears in a response body, in JavaScript, or in storage.** Its only egress is a `Location` header.
- **Redirects to the token page use `303 See Other`, never 307.** A 307 preserves the method and would re-POST to the destination. Precedent: `app/auth/signout/route.ts:35`.
- **Navigations into `/upload/...` must be document navigations**, never `<Link>` or `router.push`. `/upload` is in `CONSENT.CREDENTIAL_ROUTE_PREFIXES` so the Meta Pixel is suppressed on both ends, and a soft navigation would carry a resident pixel onto a URL that is itself the credential.
- **No em dashes in strings or JSX prose.** `npm run check:no-em-dash` is its own CI step and fails the build. Use a colon, comma, semicolon, parentheses or a full stop.
- **Prose and our own identifiers are British English** in this repo (`categorise`, `behaviour`). Never respell an external name.
- **Copy must not** say "keep this tab open" (false: the pipeline is server-side), show a percentage or progress bar, state a timeframe, or promise an email.
- **Run the suite with the JSON reporter and assert `numFailedTestSuites`.** A suite that crashes on import registers zero tests and still prints a green summary.
- Run every command from the worktree root. Use `/usr/bin/git` for git, since the RTK hook rewrites bare `git`.

## File Structure

| File | Responsibility |
| --- | --- |
| `lib/calculator/resume.ts` | Modify: one clamp arm retargets to `"done"`. |
| `components/Calculator.tsx` | Modify: `location.replace` at capture; pass the new ending props to `DoneStep`. |
| `lib/cis-documents/store.ts` | Modify: add `findActiveTokenForLead` to the interface and both implementations. |
| `lib/upload/resume-target.ts` | Create: `resolveResumeTarget`, the single pair check. Both routes are thin wrappers over it. |
| `app/api/upload/resume-target/route.ts` | Create: JSON probe, answers `{ hasToken: boolean }` and nothing else. |
| `app/upload/resume/route.ts` | Create: form POST, answers 303 to the token page. |
| `components/calculator/steps/DoneStep.tsx` | Modify: two-state ending and new copy. |
| `components/upload/ParseProgressList.tsx` | Modify: auto-advance once on completion. |

---

### Task 1: Retarget the post-capture "capture" clamp

**Files:**
- Modify: `lib/calculator/resume.ts:365`
- Test: `lib/calculator/clamp-step.test.ts:233-237`

**Interfaces:**
- Consumes: nothing.
- Produces: `clampStep("capture", ctx)` returns `"done"` for every captured context. Task 6 relies on `DoneStep` being the screen a back presser lands on.

- [ ] **Step 1: Change the existing test to the new expectation**

The current test at `lib/calculator/clamp-step.test.ts:233-237` asserts `"cis"`. Replace that `it` block and the comment above it with:

```ts
    // "capture" is NOT re-enterable once captured — see the comment on
    // clampStep. History after a successful capture is
    // [.../result, .../capture, .../cis], because onCaptured pushes "cis"
    // rather than replacing "capture"; without this the browser Back button
    // could reopen a blank capture form and trigger a second lead submission
    // (a second `leads` row, `lead_captured` event, and Meta Pixel Lead
    // conversion — app/api/leads/route.ts has no dedupe). It resolves to the
    // ENDING screen rather than to "cis": a back presser has already uploaded
    // through the tokenised page, so dropping them into the upload flow again
    // invites a duplicate submission of the same statements. "done" is the one
    // screen that can offer them a route back.
    it("clamps a post-capture 'capture' request to the ending screen", () => {
      expect(clampStep("capture", CAPTURED)).toBe("done");
      expect(clampStep("capture", CAPTURED_NO_ID)).toBe("done");
    });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/calculator/clamp-step.test.ts -t "clamps a post-capture"`
Expected: FAIL, `expected 'cis' to be 'done'`.

- [ ] **Step 3: Make the change**

In `lib/calculator/resume.ts`, the arm currently reads:

```ts
  if (requested === "capture") {
    return ctx.hasLeadId ? "cis" : "done";
  }
```

Replace the return with an unconditional `"done"`, and update the explanatory comment directly above it so it no longer says the arm resolves to "wherever the live flow goes NEXT":

```ts
  if (requested === "capture") {
    // Always the ending screen, never "cis". Since 2026-09-10 a captured subbie is
    // redirected to /upload/<token>, so a post-capture "capture" URL means they came
    // BACK out of that journey. Sending them to "cis" restarted an upload they had
    // already done there, against a lead whose token this surface cannot see, which
    // is how a back press used to exile them permanently. "done" is the one screen
    // that can offer a route back in.
    return "done";
  }
```

- [ ] **Step 4: Run the whole clamp suite to verify nothing else moved**

Run: `npx vitest run lib/calculator/clamp-step.test.ts`
Expected: PASS. The idempotence and reachable-set property loops must still pass, because `clampStep("done", CAPTURED)` is already `"done"`.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add lib/calculator/resume.ts lib/calculator/clamp-step.test.ts
/usr/bin/git commit -m "fix(calculator): send a post-capture back press to the ending screen, not the upload flow"
```

---

### Task 2: Replace rather than push the token page onto history

**Files:**
- Modify: `components/Calculator.tsx:646`
- Create: `test/capture-replaces-history.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: capture navigates with `window.location.replace`. No later task depends on this.

⚠️ **YOU CANNOT MOCK `location`, AND YOU MUST NOT TRY.** `components/Calculator.test.tsx:290-306`
records that jsdom refuses to redefine `location` or `location.assign` (`vi.spyOn` throws
"Cannot redefine property" and `vi.stubGlobal` does not take either). The existing test
therefore asserts the redirect through BEHAVIOUR: the flow leaves capture and does not
render the in-flow CIS step. That test stays exactly as it is, because it is just as true
of `replace` as of `assign`.

The difference between `assign` and `replace` is invisible to jsdom, so it is guarded as
SOURCE SHAPE, which is an established pattern here: see `test/no-soft-nav-into-internal-routes.test.ts`
and the other scanners in `test/`.

- [ ] **Step 1: Read the pattern you are copying**

Run: `sed -n '1,40p' test/no-soft-nav-into-internal-routes.test.ts`

Mirror how it locates and reads source files. Do not invent a different scanning approach.

- [ ] **Step 2: Write the failing source-shape test**

Create `test/capture-replaces-history.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Capture must REPLACE its history entry, not push onto it.
 *
 * `assign` left the token page stacked on top of the calculator, so Back returned
 * into the post-capture flow with the token gone (it is memory-only) and stranded
 * the subbie on an ending with no route onward. That is the defect this guards.
 *
 * ASSERTED AS SOURCE SHAPE because jsdom refuses to redefine `location`, so the
 * two calls are indistinguishable at runtime. See the note in
 * components/Calculator.test.tsx.
 */
describe("capture navigation", () => {
  const source = readFileSync(
    join(process.cwd(), "components/Calculator.tsx"),
    "utf8",
  );

  it("replaces the history entry when handing over to the token page", () => {
    expect(source).toContain("window.location.replace(`/upload/${token}`)");
  });

  it("never pushes the token page onto history", () => {
    expect(source).not.toContain("window.location.assign(`/upload/${token}`)");
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run test/capture-replaces-history.test.ts`
Expected: FAIL on the first assertion, because the source still says `assign`.

- [ ] **Step 4: Make the change**

In `components/Calculator.tsx`, inside `onCaptured`:

```ts
            if (id && token) {
              // REPLACE, NOT ASSIGN. assign pushed the token page on top of the
              // calculator, so Back returned into the post-capture flow with the
              // token gone (it is memory-only) and stranded the subbie on an ending
              // with no route onward. Replacing the capture entry means Back leaves
              // the flow to the estimate screen instead. Still a document
              // navigation: fbevents.js has no uninstall API, and this URL IS the
              // credential.
              window.location.replace(`/upload/${token}`);
              return;
            }
```

- [ ] **Step 5: Run the guard and the behavioural suite**

Run: `npx vitest run test/capture-replaces-history.test.ts components/Calculator.test.tsx`
Expected: PASS both. `Calculator.test.tsx` needs no edit: its two "after capture" tests
assert that the flow leaves capture and that the no-token case still falls back to the CIS
step, and both remain true under `replace`.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add components/Calculator.tsx test/capture-replaces-history.test.ts
/usr/bin/git commit -m "fix(calculator): replace the capture entry so Back leaves the flow instead of re-entering it"
```

---

### Task 3: Add `findActiveTokenForLead` to the CIS document store

**Files:**
- Modify: `lib/cis-documents/store.ts` (interface near line 269, `MemoryCisDocumentStore`, `SupabaseCisDocumentStore`)
- Test: `lib/cis-documents/store.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `findActiveTokenForLead(leadId: string): Promise<string | null>` on `CisDocumentStore`. Task 4 consumes it.

- [ ] **Step 1: Write the failing tests**

Append to `lib/cis-documents/store.test.ts`. Use whichever store constructor the surrounding tests already use for the memory implementation:

```ts
describe("findActiveTokenForLead", () => {
  it("returns the token minted for the lead", async () => {
    const store = new MemoryCisDocumentStore();
    const minted = await store.createUploadLink("lead-1");
    expect(minted.ok).toBe(true);
    expect(await store.findActiveTokenForLead("lead-1")).toBe(minted.token);
  });

  it("still returns a token whose CIS submission was already spent", async () => {
    // The person asking to get back in is usually the person who already
    // submitted. Treating a spent token as absent would hide the journey from
    // exactly the people who need it, matching findLeadForUnexpiredToken.
    const store = new MemoryCisDocumentStore();
    const minted = await store.createUploadLink("lead-2");
    await store.submitCisDocuments({ token: minted.token as string } as never);
    expect(await store.findActiveTokenForLead("lead-2")).toBe(minted.token);
  });

  it("returns null once the link is revoked", async () => {
    const store = new MemoryCisDocumentStore();
    await store.createUploadLink("lead-3");
    await store.revokeUploadLink("lead-3");
    expect(await store.findActiveTokenForLead("lead-3")).toBeNull();
  });

  it("returns null for a lead that has no link", async () => {
    const store = new MemoryCisDocumentStore();
    expect(await store.findActiveTokenForLead("lead-4")).toBeNull();
  });

  it("returns null for an empty lead id", async () => {
    const store = new MemoryCisDocumentStore();
    expect(await store.findActiveTokenForLead("")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/cis-documents/store.test.ts -t "findActiveTokenForLead"`
Expected: FAIL, `store.findActiveTokenForLead is not a function`.

- [ ] **Step 3: Declare it on the interface**

In `lib/cis-documents/store.ts`, immediately after the `findLeadForUnexpiredToken` declaration:

```ts
  /**
   * The inverse of `findLeadForUnexpiredToken`: the live upload token for a lead,
   * or null when there is not one.
   *
   * Honours `revoked_at` and `token_expires_at` and DELIBERATELY IGNORES
   * `submitted_at`, exactly as its sibling does and for the same reason: the CIS
   * submission being single-use must not close the repeatable bank-statement door,
   * and a subbie who already submitted is precisely the person trying to get back
   * in.
   *
   * ⚠️ THE RETURN VALUE IS A CREDENTIAL. Callers must not put it in a response
   * body, a log line, or storage. Its only sanctioned egress is a redirect
   * `Location` header. Returns null for unknown, expired, revoked or unreadable,
   * which the caller cannot tell apart on purpose.
   */
  findActiveTokenForLead(leadId: string): Promise<string | null>;
```

- [ ] **Step 4: Implement it on the memory store**

The map is `token -> { used, revoked, leadId, statementsReceivedAt }`, so scan it:

```ts
  async findActiveTokenForLead(leadId: string): Promise<string | null> {
    if (!leadId || leadId.trim().length === 0) return null;
    for (const [token, entry] of this.tokens) {
      // `used` is not consulted, matching findLeadForUnexpiredToken.
      if (entry.leadId === leadId && !entry.revoked) return token;
    }
    return null;
  }
```

- [ ] **Step 5: Implement it on the Supabase store**

Mirror `findLeadForUnexpiredToken`, including its failure posture:

```ts
  async findActiveTokenForLead(leadId: string): Promise<string | null> {
    if (!leadId) return null;

    const { data, error } = await this.client
      .from("cis_documents")
      .select("upload_token, token_expires_at, revoked_at")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      // Message only, never the row, and never the token.
      console.error("[cis] active token lookup failed", error.message);
      return null;
    }
    if (!data?.upload_token) return null;
    // `submitted_at` is deliberately not consulted; `revoked_at` is.
    if (data.revoked_at) return null;
    if (new Date(data.token_expires_at).getTime() <= Date.now()) return null;
    return String(data.upload_token);
  }
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run lib/cis-documents/store.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git add lib/cis-documents/store.ts lib/cis-documents/store.test.ts
/usr/bin/git commit -m "feat(cis): read the live upload token for a lead"
```

---

### Task 4: The pair check, as one testable function

**Files:**
- Create: `lib/upload/resume-target.ts`
- Test: `lib/upload/resume-target.test.ts`

**Interfaces:**
- Consumes: `findActiveTokenForLead` from Task 3.
- Produces: `resolveResumeTarget(input: { leadId: unknown; sessionId: string | null }): Promise<string | null>`, returning the token or null. Tasks 5 and 6 consume it.

- [ ] **Step 1: Write the failing tests**

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const findActiveTokenForLead = vi.fn();
const maybeSingle = vi.fn();

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findActiveTokenForLead }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
  }),
}));

import { resolveResumeTarget } from "./resume-target";

const LEAD = "11111111-1111-4111-8111-111111111111";

describe("resolveResumeTarget", () => {
  beforeEach(() => {
    findActiveTokenForLead.mockReset();
    maybeSingle.mockReset();
  });

  it("returns the token when the lead id and session id both match", async () => {
    maybeSingle.mockResolvedValue({ data: { session_id: "sid-1" }, error: null });
    findActiveTokenForLead.mockResolvedValue("tok_abc");
    expect(await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-1" })).toBe(
      "tok_abc",
    );
  });

  it("returns null when the session id does not match the lead", async () => {
    maybeSingle.mockResolvedValue({ data: { session_id: "sid-1" }, error: null });
    findActiveTokenForLead.mockResolvedValue("tok_abc");
    expect(
      await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-other" }),
    ).toBeNull();
    expect(findActiveTokenForLead).not.toHaveBeenCalled();
  });

  it("returns null when the browser holds no session cookie", async () => {
    maybeSingle.mockResolvedValue({ data: { session_id: "sid-1" }, error: null });
    expect(await resolveResumeTarget({ leadId: LEAD, sessionId: null })).toBeNull();
  });

  it("returns null when the lead has no session id stamped", async () => {
    // Imported cohort leads never ran the calculator, so they have no session.
    maybeSingle.mockResolvedValue({ data: { session_id: null }, error: null });
    expect(await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-1" })).toBeNull();
  });

  it("returns null for an unknown lead", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-1" })).toBeNull();
  });

  it("returns null for a lead id that is not a uuid, without querying", async () => {
    expect(await resolveResumeTarget({ leadId: "nope", sessionId: "sid-1" })).toBeNull();
    expect(maybeSingle).not.toHaveBeenCalled();
  });

  it("returns null when the lead read fails", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-1" })).toBeNull();
  });

  it("returns null when the lead matches but no live token exists", async () => {
    maybeSingle.mockResolvedValue({ data: { session_id: "sid-1" }, error: null });
    findActiveTokenForLead.mockResolvedValue(null);
    expect(await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-1" })).toBeNull();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/upload/resume-target.test.ts`
Expected: FAIL, cannot resolve `./resume-target`.

- [ ] **Step 3: Implement it**

```ts
/**
 * Resolve the upload token a returning browser may come back to, or null.
 *
 * ---------------------------------------------------------------------------
 * THE PROOF IS THE PAIR, AND EVERY FAILURE LOOKS THE SAME.
 * ---------------------------------------------------------------------------
 * The caller must hold BOTH the lead id (sessionStorage, unguessable UUIDv4) and
 * the `qb_sid` cookie stamped on that lead at capture. This is door 1 from
 * lib/bank-statements/store.ts, reused deliberately: it is the only proof a
 * browser that pressed Back still has, because the token itself is never
 * persisted.
 *
 * ⚠️ IT UNLOCKS MORE HERE THAN IT DOES THERE. Door 1 guards a write-only append
 * path, where the cookie is soft defence-in-depth and the lead id is the real
 * secret. This returns a READ credential. That step up was put to Gabriel on
 * 2026-09-14 and accepted; see the spec. Do not widen it further: in particular
 * never accept a lead id alone.
 *
 * EVERY FAILURE RETURNS null AND IS INDISTINGUISHABLE: bad shape, unknown lead,
 * lead with no session, mismatched session, unreadable row, no live token. A
 * caller must not be able to tell a real lead from a bogus one by watching which
 * null came back.
 */
import { isUuid } from "@/lib/admin/audit-fields";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getServiceSupabase } from "@/lib/supabase/server";

export async function resolveResumeTarget(input: {
  leadId: unknown;
  sessionId: string | null;
}): Promise<string | null> {
  // A uuid, not merely non-empty: this value goes into a Supabase .eq() filter.
  if (!isUuid(input.leadId)) return null;
  // No cookie means no proof. Never fall back to the lead id alone.
  if (!input.sessionId || input.sessionId.trim().length === 0) return null;

  const client = getServiceSupabase();
  if (!client) return null;

  const { data, error } = await client
    .from("leads")
    .select("session_id")
    .eq("id", input.leadId)
    .maybeSingle();

  // Message only, never the row.
  if (error) {
    console.error("[upload] resume lead read failed", error.message);
    return null;
  }
  // A lead with no session_id never ran the calculator (imported cohorts), so
  // there is nothing this browser could match against.
  if (!data?.session_id) return null;
  if (data.session_id !== input.sessionId) return null;

  return await getCisDocumentStore().findActiveTokenForLead(String(input.leadId));
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/upload/resume-target.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add lib/upload/resume-target.ts lib/upload/resume-target.test.ts
/usr/bin/git commit -m "feat(upload): resolve a returning browser's upload token from the lead and session pair"
```

---

### Task 5: The two routes

**Files:**
- Create: `app/api/upload/resume-target/route.ts`
- Create: `app/upload/resume/route.ts`
- Test: `app/api/upload/resume-target/route.test.ts`
- Test: `app/upload/resume/route.test.ts`

**Interfaces:**
- Consumes: `resolveResumeTarget` from Task 4.
- Produces: `POST /api/upload/resume-target` answering `{ hasToken: boolean }`; `POST /upload/resume` answering 303 with `Location`. Task 6 calls both.

- [ ] **Step 1: Write the failing probe tests**

`app/api/upload/resume-target/route.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

const resolveResumeTarget = vi.fn();
vi.mock("@/lib/upload/resume-target", () => ({ resolveResumeTarget }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "sid-1" }) }),
}));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(
    new Request("https://example.test/api/upload/resume-target", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/upload/resume-target", () => {
  it("answers hasToken true when a token resolves", async () => {
    resolveResumeTarget.mockResolvedValue("tok_abc");
    const res = await post({ leadId: "lead-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hasToken: true });
  });

  it("never puts the token in the body", async () => {
    resolveResumeTarget.mockResolvedValue("tok_abc");
    expect(JSON.stringify(await (await post({ leadId: "lead-1" })).json())).not.toContain(
      "tok_abc",
    );
  });

  it("answers hasToken false when nothing resolves", async () => {
    resolveResumeTarget.mockResolvedValue(null);
    expect(await (await post({ leadId: "lead-1" })).json()).toEqual({ hasToken: false });
  });

  it("answers hasToken false for an unparsable body, with the same 200", async () => {
    resolveResumeTarget.mockResolvedValue(null);
    const res = await POST(
      new Request("https://example.test/api/upload/resume-target", {
        method: "POST",
        body: "not json",
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hasToken: false });
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run app/api/upload/resume-target/route.test.ts`
Expected: FAIL, cannot resolve `./route`.

- [ ] **Step 3: Implement the probe**

```ts
/**
 * POST /api/upload/resume-target: "is there an upload page to send me back to?"
 *
 * Answers a BOOLEAN AND NOTHING ELSE. The token is a credential, so it never
 * crosses this wire; the browser gets it only as the Location header of
 * /upload/resume. This route exists so DoneStep knows which ending to draw
 * without triggering a navigation to find out.
 *
 * ALWAYS 200. Every failure (bad body, unknown lead, mismatched session, revoked
 * or expired token) is `{ hasToken: false }`, so nothing about a lead's existence
 * is observable. `true` reaches only a caller that already passed the pair check.
 *
 * `leadId` is read from the BODY, never a query string: a URL is read by the Meta
 * Pixel on load.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { resolveResumeTarget } from "@/lib/upload/resume-target";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    leadId?: unknown;
  } | null;

  const jar = await cookies();
  const token = await resolveResumeTarget({
    leadId: body?.leadId,
    sessionId: jar.get("qb_sid")?.value ?? null,
  });

  return NextResponse.json({ hasToken: token !== null }, { status: 200 });
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run app/api/upload/resume-target/route.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing redirect tests**

`app/upload/resume/route.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

const resolveResumeTarget = vi.fn();
vi.mock("@/lib/upload/resume-target", () => ({ resolveResumeTarget }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "sid-1" }) }),
}));

import { POST } from "./route";

const post = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return POST(
    new Request("https://example.test/upload/resume", { method: "POST", body: form }),
  );
};

describe("POST /upload/resume", () => {
  it("redirects to the upload page with 303, not 307", async () => {
    resolveResumeTarget.mockResolvedValue("tok_abc");
    const res = await post({ leadId: "lead-1" });
    // 303 converts the POST to a GET. A 307 would re-POST to the token page.
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/upload/tok_abc");
  });

  it("redirects to the questions page when asked", async () => {
    resolveResumeTarget.mockResolvedValue("tok_abc");
    const res = await post({ leadId: "lead-1", to: "questions" });
    expect(res.headers.get("location")).toContain("/upload/tok_abc/questions");
  });

  it("ignores a destination outside the enum", async () => {
    // An open redirect would be the whole ballgame here.
    resolveResumeTarget.mockResolvedValue("tok_abc");
    const res = await post({ leadId: "lead-1", to: "https://evil.test" });
    expect(res.headers.get("location")).toContain("/upload/tok_abc");
    expect(res.headers.get("location")).not.toContain("evil.test");
  });

  it("sends an unresolvable browser to the home page, disclosing nothing", async () => {
    resolveResumeTarget.mockResolvedValue(null);
    const res = await post({ leadId: "lead-1" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://example.test/");
  });
});
```

- [ ] **Step 6: Run to verify they fail**

Run: `npx vitest run app/upload/resume/route.test.ts`
Expected: FAIL, cannot resolve `./route`.

- [ ] **Step 7: Implement the redirect route**

```ts
/**
 * POST /upload/resume: send a returning browser back to its tokenised journey.
 *
 * A FORM POST, NOT A fetch. The browser must perform this as a document
 * navigation so the token travels only in the Location header: a fetch could not
 * follow the redirect as a navigation, and reading the destination in JavaScript
 * would put the credential exactly where resume.ts refuses to keep it. A document
 * navigation also discards any resident Meta Pixel, which is what keeps
 * /upload's consent suppression honest.
 *
 * 303, NEVER 307. A 307 preserves the method and would re-POST to the token page.
 * Same form as app/auth/signout/route.ts.
 *
 * THE DESTINATION IS BUILT HERE, FROM THE RESOLVED TOKEN. `to` selects between two
 * literals and nothing else; a client-supplied URL would be an open redirect.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { resolveResumeTarget } from "@/lib/upload/resume-target";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const leadId = form?.get("leadId");
  const to = form?.get("to") === "questions" ? "questions" : "page";

  const jar = await cookies();
  const token = await resolveResumeTarget({
    leadId: typeof leadId === "string" ? leadId : undefined,
    sessionId: jar.get("qb_sid")?.value ?? null,
  });

  // Nothing to go back to, and nothing to say about why.
  if (!token) {
    return NextResponse.redirect(new URL("/", request.url), { status: 303 });
  }

  const path =
    to === "questions"
      ? `/upload/${encodeURIComponent(token)}/questions`
      : `/upload/${encodeURIComponent(token)}`;
  return NextResponse.redirect(new URL(path, request.url), { status: 303 });
}
```

- [ ] **Step 8: Run both route suites**

Run: `npx vitest run app/api/upload/resume-target/route.test.ts app/upload/resume/route.test.ts`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
/usr/bin/git add app/api/upload/resume-target app/upload/resume
/usr/bin/git commit -m "feat(upload): add a resume probe and a 303 route back to the tokenised journey"
```

---

### Task 6: Give DoneStep a real ending

**Files:**
- Modify: `components/calculator/steps/DoneStep.tsx`
- Modify: `components/Calculator.tsx` (the `DoneStep` render block near line 706)
- Test: `components/calculator/steps/DoneStep.test.tsx`

**Interfaces:**
- Consumes: `POST /api/upload/resume-target` and `POST /upload/resume` from Task 5.
- Produces: `DoneStep` renders a primary resume form when a token exists. Task 7 reuses the same form for the questions hand-off.

- [ ] **Step 1: Write the failing tests**

Append to `components/calculator/steps/DoneStep.test.tsx`. That file renders `<DoneStep ... />`
directly (there is no render helper) and already holds a `trade` fixture built with
`getTradeById`, plus `afterEach(cleanup)`. Reuse both. Note `waitFor` is not currently
imported there, so add it to the existing `@testing-library/react` import.

```tsx
describe("DoneStep: the ending", () => {
  const answerProbe = (hasToken: boolean) =>
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ hasToken }) }),
    );

  it("offers a form back to the upload page when a token exists", async () => {
    answerProbe(true);
    render(<DoneStep trade={trade} onFileHelp={vi.fn()} leadId="lead-1" />);

    const cta = await screen.findByRole("button", {
      name: /pick up where you left off/i,
    });
    const form = cta.closest("form");
    // A real form POST, so the browser performs a document navigation and the
    // token stays out of JavaScript.
    expect(form?.getAttribute("action")).toBe("/upload/resume");
    expect(form?.getAttribute("method")?.toLowerCase()).toBe("post");
  });

  it("falls back to the sign-in link when no token exists", async () => {
    answerProbe(false);
    render(
      <DoneStep
        trade={trade}
        onFileHelp={vi.fn()}
        leadId="lead-1"
        accountsEnabled={true}
        accountReady={true}
        onSendSignInLink={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /pick up where you left off/i }),
      ).toBeNull(),
    );
    expect(screen.getByRole("button", { name: /sign in/i })).toBeDefined();
  });

  it("falls back to the sign-in link when the probe fails", async () => {
    // Degrade to a working ending, never to no ending: an empty ending is the
    // defect being fixed here.
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    render(
      <DoneStep
        trade={trade}
        onFileHelp={vi.fn()}
        leadId="lead-1"
        accountsEnabled={true}
        accountReady={true}
        onSendSignInLink={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /sign in/i })).toBeDefined(),
    );
  });

  it("never renders the forbidden waiting copy", async () => {
    answerProbe(true);
    const { container } = render(
      <DoneStep trade={trade} onFileHelp={vi.fn()} leadId="lead-1" />,
    );

    await screen.findByRole("button", { name: /pick up where you left off/i });
    expect(container.textContent).not.toMatch(/keep this tab open/i);
    expect(container.textContent).not.toContain("—");
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run components/calculator/steps/DoneStep.test.tsx -t "the ending"`
Expected: FAIL, no matching button.

- [ ] **Step 3: Add the probe and the two-state ending to DoneStep**

Add a `leadId` prop, probe on mount, and render the form. Keep the existing sign-in button as the fallback branch:

```tsx
  // Which ending to draw. `null` while the probe is in flight: we render neither
  // ending rather than flashing the wrong one.
  const [hasToken, setHasToken] = useState<boolean | null>(null);

  useEffect(() => {
    if (!leadId) {
      setHasToken(false);
      return;
    }
    let cancelled = false;
    void fetch("/api/upload/resume-target", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ leadId }),
    })
      .then((r) => r.json())
      // A failed probe degrades to the sign-in ending, never to no ending.
      .catch(() => ({ hasToken: false }))
      .then((d: { hasToken?: boolean }) => {
        if (!cancelled) setHasToken(d?.hasToken === true);
      });
    return () => {
      cancelled = true;
    };
  }, [leadId]);
```

and, where the sign-in button is rendered today:

```tsx
      {hasToken === true && (
        /* A REAL FORM POST, not a fetch and not a Link. The server answers 303
           with the token in the Location header, so the browser navigates and
           the token never enters JavaScript. */
        <form action="/upload/resume" method="post">
          <input type="hidden" name="leadId" value={leadId ?? ""} />
          <Button type="submit">Pick up where you left off</Button>
        </form>
      )}
```

- [ ] **Step 4: Pass `leadId` from the container**

In `components/Calculator.tsx`, in the `DoneStep` render block, add `leadId={leadId}` alongside the existing `progress` prop.

- [ ] **Step 5: Update the heading and body copy**

Replace the heading and the two paragraphs above the progress panel. Say what is happening and what happens next, and nothing the constraints forbid:

```tsx
        Got it, we are reading your statements now
```

```tsx
        Our AI is going through everything you sent and working out which payments
        count towards your refund. You can wait here and watch it happen, or come
        back to this page any time.
```

- [ ] **Step 6: Run the suite**

Run: `npx vitest run components/calculator/steps/DoneStep.test.tsx components/Calculator.test.tsx`
Expected: PASS.

- [ ] **Step 7: Verify the em dash guard**

Run: `npm run check:no-em-dash`
Expected: exit 0.

- [ ] **Step 8: Commit**

```bash
/usr/bin/git add components/calculator/steps/DoneStep.tsx components/calculator/steps/DoneStep.test.tsx components/Calculator.tsx
/usr/bin/git commit -m "fix(calculator): give the ending screen a route back into the tokenised journey"
```

---

### Task 7: Auto-advance to the questions step

**Files:**
- Modify: `components/upload/ParseProgressList.tsx`
- Test: `components/upload/ParseProgressList.test.tsx`

**Interfaces:**
- Consumes: the resume form from Task 6.
- Produces: nothing later depends on this.

- [ ] **Step 1: Write the failing tests**

⚠️ Same constraint as Task 2: jsdom refuses to redefine `location`, so the navigation itself
cannot be observed. Assert the OBSERVABLE consequences instead, which are the handover copy
and the poll stopping. The navigation being a document one is already guarded globally by
`test/no-soft-nav-into-internal-routes.test.ts`, so `window.location.assign` is the
compliant form and needs no new source test.

Append to `components/upload/ParseProgressList.test.tsx`, reusing its existing `render`,
`fetchMock`, `progress()` and `answer()` helpers:

```tsx
describe("auto-advance", () => {
  it("announces the handover once categorisation is done", async () => {
    answer(progress({ categorised: "done", read: 1, total: 1 }));
    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/taking you to your questions/i)).toBeDefined(),
    );
  });

  it("stops polling once it has advanced, so it cannot fire twice", async () => {
    answer(progress({ categorised: "done", read: 1, total: 1 }));
    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/taking you to your questions/i)).toBeDefined(),
    );
    const callsAtHandover = fetchMock.mock.calls.length;

    // Well past POLL_MS (4s). A live poll would add calls and re-fire the
    // navigation on every tick.
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchMock.mock.calls.length).toBe(callsAtHandover);
  });

  it("does not announce a handover while work is still running", async () => {
    answer(progress({ categorised: "pending" }));
    render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(screen.getByText(/statements read/i)).toBeDefined());
    expect(screen.queryByText(/taking you to your questions/i)).toBeNull();
  });

  it("does not announce a handover without a token, since there is nowhere to go", async () => {
    // The calculator's ending passes a leadId and never a token; DoneStep owns
    // that route, via the resume form.
    answer(progress({ categorised: "done", read: 1, total: 1 }));
    render(<ParseProgressList leadId="lead-1234" />);

    await waitFor(() => expect(screen.getByText(/statements read/i)).toBeDefined());
    expect(screen.queryByText(/taking you to your questions/i)).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run components/upload/ParseProgressList.test.tsx -t "auto-advance"`
Expected: FAIL, the handover text is never found.

- [ ] **Step 3: Implement it**

```tsx
  // Sent forward exactly once. The poll keeps returning "done", so without this
  // ref every subsequent tick would re-trigger the navigation. `handingOver` is
  // the rendered half of the same fact: it is what the tests can see, since jsdom
  // will not let them observe the navigation.
  const advanced = useRef(false);
  const [handingOver, setHandingOver] = useState(false);

  useEffect(() => {
    if (advanced.current) return;
    // The calculator's ending passes a leadId and no token; DoneStep owns that
    // route, via the resume form.
    if (!token) return;
    if (progress?.categorised !== "done") return;
    advanced.current = true;
    setHandingOver(true);
    // A DOCUMENT navigation, for the same reason the CTA below is an <a> and not a
    // <Link>: this URL is the credential and a soft navigation would carry a
    // resident Meta Pixel onto it.
    window.location.assign(`/upload/${encodeURIComponent(token)}/questions`);
  }, [progress?.categorised, token]);
```

Stop the poll once it has handed over, in the existing polling effect's guard. A poll that
keeps running after the navigation has been requested wastes requests and, on a slow
navigation, keeps re-rendering a screen the subbie is leaving:

```tsx
    if (advanced.current) return;
```

Then render the handover line where the completion copy is today, so the screen says what is
about to happen rather than sitting silently:

```tsx
      {handingOver && <p>Ready. Taking you to your questions.</p>}
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run components/upload/ParseProgressList.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add components/upload/ParseProgressList.tsx components/upload/ParseProgressList.test.tsx
/usr/bin/git commit -m "feat(upload): take a waiting subbie to their questions when the parse finishes"
```

---

### Task 8: Full gauntlet and pull request

**Files:** none.

- [ ] **Step 1: Run the whole suite with the JSON reporter**

```bash
npx vitest run --reporter=json --outputFile=/tmp/quibo-suite.json
jq '{failedSuites: .numFailedTestSuites, failed: .numFailedTests, passed: .numPassedTests}' /tmp/quibo-suite.json
```

Expected: `failedSuites: 0` and `failed: 0`. The printed summary alone is not evidence: a suite that crashes on import registers zero tests and still looks green.

- [ ] **Step 2: Typecheck, lint, em dash guard and build**

```bash
npm run typecheck
npm run lint
npm run check:no-em-dash
npm run build
```

Expected: all exit 0. Run `npm run typecheck` on its own, never alongside a backgrounded build, which makes it read `.next/types` mid-write and invent errors.

- [ ] **Step 3: Open the pull request**

Use the repo's `/commit-push-pr` command, which refuses to open the PR if the pre-PR checks fail. The PR title is the squashed commit message, so it must be a Conventional Commit:

`fix(calculator): stop one back press exiling a subbie from their tokenised journey`

---

## Self-Review

**Spec coverage.** Every section of the spec maps to a task: design 1 to Task 2, design 2 to Task 1, design 3 to Tasks 4, 5 and 6, design 4 to Task 7, design 5 to Task 3, design 6 to Task 6 step 5. The security invariants are covered by Task 4's indistinguishable-null tests, Task 5's body and enum tests, and the global constraints. Error handling is covered by Task 6's probe-failure test.

**Placeholders.** None. Every code step carries the code.

**Type consistency.** `findActiveTokenForLead(leadId: string): Promise<string | null>` is declared in Task 3 and consumed under that exact name in Task 4. `resolveResumeTarget({ leadId, sessionId })` is produced in Task 4 and consumed under that exact shape in Task 5. The `hasToken` field name is identical across Tasks 5, 6 and their tests.

**Corrected during review.** The first draft of this plan asserted navigation by mocking
`window.location` in Tasks 2 and 7. That is impossible here: `components/Calculator.test.tsx:290-306`
records that jsdom refuses to redefine `location` or `location.assign`, so both task's tests
would have been unrunnable and the implementer would have discovered it only after writing
them. Task 2 now guards source shape in `test/capture-replaces-history.test.ts`, following the
existing scanners in `test/`, and Task 7 now asserts the observable handover copy and the poll
stopping. The invented helper names `renderDoneStep`, `renderWithProgress` and `locationStub`
are gone: all three test files render their component directly, and the real helpers
(`trade`, `fetchMock`, `progress()`, `answer()`, `captureThenCisStep()`) are named where used.

**Deliberately unchanged.** `components/Calculator.test.tsx` needs no edit in Task 2. Its two
"after capture" tests assert that the flow leaves the capture step and that a token-less
capture still falls back to the in-flow CIS step, and both stay true under `replace`.
