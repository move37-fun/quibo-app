# Auth Send Email Hook Implementation Plan

> ## ⏸ STATUS: OPTIONAL — DEPRIORITIZED 18 Aug 2026. Do not pick this up as deliverability work.
>
> **The problem this plan existed to solve is already fixed, by something else.** Auth
> mail was being junked by Outlook at `SCL 5`, and the theory was that HTML-only mail
> with no `text/plain` part looked like phishing — which is what Stage 2 was for, since
> that part is impossible to add while Supabase composes the MIME (§1 of the spec).
>
> The actual cause was the **link**. Disabling SendGrid **Click Tracking and Open
> Tracking** on the sending subuser took Outlook from **SCL 5 (Junk) to SCL 1 (Inbox)**
> immediately — no DNS, no code, no template change. Two competing explanations were
> eliminated first, so this is a measured result and not a guess:
>
> - **Authentication was never it** — `spf=pass`, `dkim=pass`, `dmarc=pass`,
>   `compauth=pass reason=100`, `BCL:0` throughout, i.e. Outlook's best verdicts.
> - **Thin content was not it either** — PR #326 took the visible body from 123 to 905
>   characters (7.4×) and the score did not move a single point.
>
> **What that leaves.** The missing `text/plain` part is now a tidiness item, not a
> deliverability fix. Nothing observed is attributable to it, and the one measurement
> aimed at it came back negative.
>
> **Why that matters more than "it's cheap to build".** The hook sits on the critical
> path of *every* sign-in: GoTrue allows **5s per attempt, 3 attempts, 2s backoff**, and
> then **fails the auth request** — including the admin dashboard's only way in. Enabling
> it is also **all-or-nothing across `email_action_type`**, so it cannot be trialled on
> one template. Taking a real availability risk on the front door to add a MIME part
> nobody has shown a symptom for is the wrong trade.
>
> **Sibling task closed, not completed.** "Turn on SendGrid link branding so auth links
> come from a Quibo domain" was closed on 18 Aug 2026 as **not needed** — turning the
> redirector off removes it from the path entirely, whereas branding it (`link.quibo.co.uk`)
> keeps a third party seeing the confirmation token on every click. Only revisit branding
> if click analytics are ever actively wanted.
>
> **The plan below is unchanged and still correct** — every task, interface and constraint
> stands as written, and Stage 1 remains merged and pushed as its rollback floor. Pick it
> up if a genuine reason appears (a receiving domain that demonstrably requires
> multipart, or wanting auth mail off Supabase's mailer for its own sake). Do not pick it
> up to chase a spam score; that score is 1.
>
> Evidence trail: spec §1 (why a template cannot add the part), and the deliverability
> measurements recorded against Things `6ZZ98ivZHDtcxjSKJX2zZa` /
> `VMGBbdo3iN53wVteAu4yRK`.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take auth email composition off Supabase's mailer and onto our Worker, so every auth email ships a real `text/plain` part alongside the branded HTML.

**Architecture:** Supabase's Send Email Hook POSTs a signed payload to a route we own; the route verifies the Standard Webhooks signature, builds the confirmation URL itself, renders the existing react-email templates to both HTML and plaintext, and sends via SendGrid's v3 HTTP API. The whole thing sits behind a default-closed flag, with the Stage 1 Supabase-side templates left in place as the rollback floor.

**Tech Stack:** Next.js 16 App Router on Cloudflare Workers (OpenNext), `@react-email/render` 2.1.0 (`edge` build), WebCrypto SubtleCrypto for HMAC, SendGrid v3 HTTP API, Vitest.

**Spec:** [docs/superpowers/specs/2026-08-17-auth-email-hook-design.md](../specs/2026-08-17-auth-email-hook-design.md) — this plan implements **Stage 2 (§4)**. Stage 1 is [2026-08-17-signup-confirmation-email.md](2026-08-17-signup-confirmation-email.md) and **must be shipped first**: its templates are this stage's rollback layer.

## Global Constraints

- **Stage 1 must be merged and pushed to both Supabase projects before this plan is enabled anywhere.** Spec §4.9 — the Supabase-side templates are the only thing auth email falls back to.
- **British English in authored prose and our own identifiers.** External names keep their spelling: `webhook-signature`, `mailer_templates_confirmation_content`, `hook_send_email_enabled`, `authorization`, SendGrid's `personalizations`.
- **Default-closed.** `AUTH_EMAIL_HOOK_ENABLED` unset ⇒ the route 404s. Follow `config/paper-post.ts`'s pattern exactly.
- **Fail-closed on configuration.** A missing secret or API key is a 503 and **never** a send — matching the three audit-gated admin routes and `app/api/twilio/incoming/route.ts`.
- **Never trust the request body before verifying the signature.** Read the raw text, verify, then parse.
- **`text/plain` must come before `text/html`** in the SendGrid `content` array. RFC 2046 makes the *last* part the preferred one; reversing them hides the branded HTML.
- **The five Stage 1 templates and their committed HTML must not change.** `git diff --exit-code supabase/email-templates/` stays clean throughout.
- **Runtime is workerd**, not Node. No `node:crypto`, no SMTP, no Buffer. Use SubtleCrypto and `fetch`, as `lib/whatsapp/incoming.ts` does for Twilio's HMAC.
- **Never commit on `develop` or `main`**; `npm test` and `npm run typecheck` green before every commit; `npm run lint` is Biome, never `next lint`.
- **Set Worker secrets in a real terminal.** With no TTY, `wrangler secret put` reads stdin and uploads an empty string while printing success. An empty secret produces the *unconfigured* branch (503), a wrong one produces auth failure (403) — that difference is how you tell them apart.

---

### Task 1: The gate and its environment variables

**Files:**
- Create: `config/auth-email-hook.ts`
- Modify: `lib/env.ts` (the `AppEnv` interface)
- Test: `config/auth-email-hook.test.ts`

**Interfaces:**
- Produces: `AUTH_EMAIL_HOOK_ENABLED: boolean` exported from `config/auth-email-hook.ts`. New `AppEnv` keys: `AUTH_EMAIL_HOOK_ENABLED?: string`, `AUTH_EMAIL_HOOK_SECRET?: string`, `SENDGRID_API_KEY?: string`, `AUTH_EMAIL_FROM_ADDRESS?: string`. `SUPABASE_URL` already exists (`lib/env.ts:15`) and is reused by Task 3.

- [ ] **Step 1: Write the failing test**

Create `config/auth-email-hook.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

// The gate must be FALSE when the var is unset, and true only for the exact
// string "true" — a typo'd "TRUE" or "1" must not open a route that sends mail
// on our own domain's reputation.
describe("AUTH_EMAIL_HOOK_ENABLED", () => {
  it("is false when the variable is unset", async () => {
    vi.resetModules();
    vi.doMock("@/lib/env", () => ({ readEnv: () => undefined }));
    const { AUTH_EMAIL_HOOK_ENABLED } = await import("./auth-email-hook");
    expect(AUTH_EMAIL_HOOK_ENABLED).toBe(false);
  });

  it("is true only for the exact string \"true\"", async () => {
    for (const [value, expected] of [
      ["true", true],
      ["TRUE", false],
      ["1", false],
      ["", false],
    ] as const) {
      vi.resetModules();
      vi.doMock("@/lib/env", () => ({ readEnv: () => value || undefined }));
      const { AUTH_EMAIL_HOOK_ENABLED } = await import("./auth-email-hook");
      expect(AUTH_EMAIL_HOOK_ENABLED, `for ${JSON.stringify(value)}`).toBe(
        expected,
      );
    }
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run config/auth-email-hook.test.ts`
Expected: FAIL — `Cannot find module './auth-email-hook'`.

- [ ] **Step 3: Write the gate**

Create `config/auth-email-hook.ts`:

```ts
/**
 * ============================================================================
 *  AUTH SEND EMAIL HOOK — GO-LIVE GATE
 * ============================================================================
 *
 *  Single source of truth for whether Supabase's auth emails are composed and
 *  sent by THIS app instead of by Supabase's own mailer. Mirrors the gate
 *  pattern in config/paper-post.ts and config/billing.ts: a per-environment
 *  env var, never stored in or read from Supabase.
 *
 *  WHY IT EXISTS: Supabase's mailer sets a single text/html part and no
 *  text/plain alternative (supabase/auth, mailmeclient.go — `mail.SetBody`),
 *  so no template change can produce a multipart/alternative message. Taking
 *  the send lets us emit both parts, which is the remaining half of the
 *  deliverability fix measured on 17 Aug 2026 (Outlook SCL 5 on content, with
 *  SPF/DKIM/DMARC/compauth all passing).
 *
 *  ----------------------------------------------------------------------------
 *  DEFAULT-CLOSED. While `false`, POST /api/auth/send-email responds 404 (the
 *  endpoint effectively does not exist).
 *
 *  ⚠️ THIS FLAG IS NOT THE KILL-SWITCH, AND USING IT AS ONE BREAKS ALL AUTH
 *  EMAIL. Supabase decides whether to CALL the hook; this flag decides whether
 *  the endpoint ANSWERS. Turning this off while Supabase still has the hook
 *  configured means every auth email hits a 404 and nothing is delivered —
 *  including magic link, which is the admin dashboard's only way in. To roll
 *  back, run `npm run configure:auth-email-hook -- --<env> --disable`, which
 *  flips Supabase's `hook_send_email_enabled` too. See the design doc §4.9.
 *  ----------------------------------------------------------------------------
 */

import { readEnv } from "@/lib/env";

/**
 * Gate for the customer-facing auth email hook. ENV-DRIVEN: unset/absent ⇒
 * `false`, so every environment is dark by default and "on for staging" vs "on
 * for production" stay separate decisions. Set the non-secret var
 * `AUTH_EMAIL_HOOK_ENABLED="true"` per environment.
 *
 * SERVER-SIDE ONLY: readEnv reads the Cloudflare Worker context, empty in the
 * browser. Consumed only by app/api/auth/send-email/route.ts.
 */
export const AUTH_EMAIL_HOOK_ENABLED =
  readEnv("AUTH_EMAIL_HOOK_ENABLED") === "true";
```

- [ ] **Step 4: Declare the environment variables**

In `lib/env.ts`, add to the `AppEnv` interface, before the closing brace:

```ts
  /**
   * Gate for the auth email hook (config/auth-email-hook.ts). Unset/absent ⇒ off.
   * NON-secret. NOT a kill-switch on its own — see that file's warning.
   */
  AUTH_EMAIL_HOOK_ENABLED?: string;
  /**
   * Standard Webhooks symmetric secret Supabase signs the hook payload with, in
   * `v1,whsec_<base64>` form. SERVER-ONLY secret. Absent ⇒ the route 503s and
   * never sends, so an unconfigured environment cannot be spoofed into sending.
   */
  AUTH_EMAIL_HOOK_SECRET?: string;
  /**
   * SendGrid v3 API key used to send auth email when the hook is on.
   * SERVER-ONLY secret. Absent ⇒ 503. Set with
   * `npx wrangler secret put SENDGRID_API_KEY --env preview` in a REAL terminal.
   */
  SENDGRID_API_KEY?: string;
  /**
   * From address for hook-sent auth email, e.g. "hello@quibo.co.uk". Must be a
   * sender SendGrid has authenticated for the domain, or every send 403s.
   * Absent ⇒ 503 rather than a guessed sender.
   */
  AUTH_EMAIL_FROM_ADDRESS?: string;
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run config/auth-email-hook.test.ts`
Expected: PASS (both tests).

- [ ] **Step 6: Typecheck and commit**

```bash
npm run typecheck
npm test
git add config/auth-email-hook.ts config/auth-email-hook.test.ts lib/env.ts
git commit -m "feat(auth-email): add the default-closed send-email hook gate"
```

---

### Task 2: One source of truth for subject lines

Subjects currently live as string literals in `scripts/push-email-templates.mjs`. The hook needs the same subjects, and two copies drift the moment one is edited — producing an email whose subject depends on whether the hook happens to be on. Extract them, and convert the push script to TypeScript so it can import them (the repo already runs `tsx` for `render-emails.tsx`, `import:lead-cohort` and the `probe:*` scripts).

**Files:**
- Create: `emails/subjects.ts`
- Rename + modify: `scripts/push-email-templates.mjs` → `scripts/push-email-templates.mts`
- Modify: `package.json` (the `push:email-templates` script)
- Test: `emails/subjects.test.ts`

**Interfaces:**
- Produces: `AUTH_EMAIL_SUBJECTS: Record<AuthEmailKind, string>` and `type AuthEmailKind = "confirmation" | "magic-link" | "invite" | "email-change" | "reauthentication"`, both from `emails/subjects.ts`. Task 5 renders subjects from this map; Task 4's dispatch keys off the same `AuthEmailKind`.

- [ ] **Step 1: Write the failing test**

Create `emails/subjects.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { AUTH_EMAIL_SUBJECTS } from "./subjects";

describe("auth email subjects", () => {
  it("covers every template we render", () => {
    expect(Object.keys(AUTH_EMAIL_SUBJECTS).sort()).toEqual([
      "confirmation",
      "email-change",
      "invite",
      "magic-link",
      "reauthentication",
    ]);
  });

  it("keeps the reauthentication token placeholder for the Supabase fallback", () => {
    // Supabase substitutes {{ .Token }} into the SUBJECT for this one. The hook
    // path replaces it itself (Task 5); the literal must survive here either way.
    expect(AUTH_EMAIL_SUBJECTS.reauthentication).toContain("{{ .Token }}");
  });

  it("has no empty subjects", () => {
    for (const [kind, subject] of Object.entries(AUTH_EMAIL_SUBJECTS)) {
      expect(subject.length, kind).toBeGreaterThan(0);
    }
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run emails/subjects.test.ts`
Expected: FAIL — `Cannot find module './subjects'`.

- [ ] **Step 3: Write the subjects module**

Create `emails/subjects.ts`:

```ts
/**
 * Subject lines for the branded auth emails, in ONE place.
 *
 * Both senders read this map: scripts/push-email-templates.mts uploads them to
 * Supabase's auth config (the fallback path), and the send-email hook uses them
 * when it composes the message itself. Two copies would drift, and the symptom
 * would be a subject line that changes depending on whether the hook is on —
 * which is nearly impossible to spot in review.
 */
export type AuthEmailKind =
  | "confirmation"
  | "magic-link"
  | "invite"
  | "email-change"
  | "reauthentication";

export const AUTH_EMAIL_SUBJECTS: Record<AuthEmailKind, string> = {
  confirmation: "Confirm your email to finish signing up to Quibo",
  "magic-link": "Your Quibo sign-in link",
  invite: "You've been invited to Quibo",
  "email-change": "Confirm your new email address",
  // {{ .Token }} is substituted by Supabase on the fallback path and by the hook
  // on ours, so the OTP shows in the subject without opening the mail.
  reauthentication: "{{ .Token }} is your verification code",
};
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run emails/subjects.test.ts`
Expected: PASS.

- [ ] **Step 5: Convert the push script and make it import the map**

```bash
git mv scripts/push-email-templates.mjs scripts/push-email-templates.mts
```

In `scripts/push-email-templates.mts`, add the import below the existing `node:fs` import:

```ts
import { AUTH_EMAIL_SUBJECTS } from "../emails/subjects";
```

Replace the five literal subject values in `payload` with map reads, leaving the `readTemplate` calls untouched:

```ts
  const payload = {
    mailer_subjects_confirmation: AUTH_EMAIL_SUBJECTS.confirmation,
    mailer_templates_confirmation_content: readTemplate("confirmation"),
    mailer_subjects_magic_link: AUTH_EMAIL_SUBJECTS["magic-link"],
    mailer_templates_magic_link_content: readTemplate("magic-link"),
    mailer_subjects_invite: AUTH_EMAIL_SUBJECTS.invite,
    mailer_templates_invite_content: readTemplate("invite"),
    mailer_subjects_email_change: AUTH_EMAIL_SUBJECTS["email-change"],
    mailer_templates_email_change_content: readTemplate("email-change"),
    mailer_subjects_reauthentication: AUTH_EMAIL_SUBJECTS.reauthentication,
    mailer_templates_reauthentication_content: readTemplate("reauthentication"),
  };
```

Give `readTemplate` a type so `tsc` is happy:

```ts
function readTemplate(name: string): string {
  return readFileSync(`supabase/email-templates/${name}.html`, "utf8");
}
```

In `package.json`, change the script:

```json
    "push:email-templates": "tsx scripts/push-email-templates.mts"
```

- [ ] **Step 6: Verify the push script still works, without writing**

```bash
SUPABASE_ACCESS_TOKEN=dryrun DRY_RUN=1 npm run push:email-templates -- --test
```

Expected: the dry-run line naming all five templates, and no network write. Confirm the subjects are unchanged from Stage 1 by reading them back:

```bash
node -e "import('./emails/subjects.ts').catch(()=>{})" 2>/dev/null || true
npx tsx -e "import {AUTH_EMAIL_SUBJECTS} from './emails/subjects'; console.log(AUTH_EMAIL_SUBJECTS)"
```

Expected: the five subjects, matching what Stage 1 pushed.

- [ ] **Step 7: Typecheck, lint and commit**

```bash
npm run typecheck
npm test
npm run lint
git add emails/subjects.ts emails/subjects.test.ts scripts/push-email-templates.mts package.json
git commit -m "refactor(emails): read auth subject lines from one shared map"
```

---

### Task 3: Build the confirmation URL from the hook payload

Supabase does no substitution on the hook path — there is no `{{ .ConfirmationURL }}` — so we construct the verify URL ourselves from `email_data`. It points at the Supabase project's `/auth/v1/verify`, **not** at `site_url`, which is the app's own origin.

**Files:**
- Create: `lib/auth-email/payload.ts`
- Create: `lib/auth-email/confirmation-url.ts`
- Test: `lib/auth-email/confirmation-url.test.ts`

**Interfaces:**
- Consumes: `readEnv("SUPABASE_URL")` from `lib/env.ts`.
- Produces:
  - `type SendEmailHookPayload = { user: { email: string }; email_data: EmailData }` and `type EmailData = { token: string; token_hash: string; redirect_to: string; email_action_type: string; site_url: string; token_new?: string; token_hash_new?: string }` from `lib/auth-email/payload.ts`.
  - `buildConfirmationUrl(supabaseUrl: string, data: EmailData): string` from `lib/auth-email/confirmation-url.ts`.

- [ ] **Step 1: Write the failing test**

Create `lib/auth-email/confirmation-url.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { buildConfirmationUrl } from "./confirmation-url";
import type { EmailData } from "./payload";

const data = (over: Partial<EmailData> = {}): EmailData => ({
  token: "123456",
  token_hash: "hash-abc",
  redirect_to: "https://quibo.co.uk/dashboard",
  email_action_type: "signup",
  site_url: "https://quibo.co.uk",
  ...over,
});

describe("buildConfirmationUrl", () => {
  it("points at the Supabase verify endpoint, not the site URL", () => {
    const url = new URL(buildConfirmationUrl("https://proj.supabase.co", data()));
    expect(url.origin).toBe("https://proj.supabase.co");
    expect(url.pathname).toBe("/auth/v1/verify");
  });

  it("carries the token hash, action type and redirect", () => {
    const url = new URL(buildConfirmationUrl("https://proj.supabase.co", data()));
    expect(url.searchParams.get("token")).toBe("hash-abc");
    expect(url.searchParams.get("type")).toBe("signup");
    expect(url.searchParams.get("redirect_to")).toBe(
      "https://quibo.co.uk/dashboard",
    );
  });

  it("uses the action type it is given, not a hardcoded one", () => {
    const url = new URL(
      buildConfirmationUrl("https://proj.supabase.co", {
        ...data(),
        email_action_type: "magiclink",
      }),
    );
    expect(url.searchParams.get("type")).toBe("magiclink");
  });

  // email_change confirms the NEW address, which arrives in its own field. Using
  // token_hash here would confirm the old one and silently fail the change.
  it("uses token_hash_new for an email change when present", () => {
    const url = new URL(
      buildConfirmationUrl("https://proj.supabase.co", {
        ...data(),
        email_action_type: "email_change",
        token_hash_new: "hash-new",
      }),
    );
    expect(url.searchParams.get("token")).toBe("hash-new");
  });

  it("tolerates a trailing slash on the Supabase URL", () => {
    const url = new URL(buildConfirmationUrl("https://proj.supabase.co/", data()));
    expect(url.pathname).toBe("/auth/v1/verify");
  });

  it("percent-encodes the redirect rather than splicing it raw", () => {
    const raw = buildConfirmationUrl("https://proj.supabase.co", {
      ...data(),
      redirect_to: "https://quibo.co.uk/dashboard?a=1&b=2",
    });
    expect(raw).toContain("redirect_to=https%3A%2F%2Fquibo.co.uk%2Fdashboard%3Fa%3D1%26b%3D2");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/auth-email/confirmation-url.test.ts`
Expected: FAIL — `Cannot find module './confirmation-url'`.

- [ ] **Step 3: Write the payload types**

Create `lib/auth-email/payload.ts`:

```ts
/**
 * Shape of Supabase's Send Email Hook request body.
 *
 * Only the fields we actually consume are typed. The real payload carries far
 * more (identities, app_metadata, timestamps); narrowing here keeps the parse
 * honest about what this code depends on.
 */
export type EmailData = {
  /** 6-digit OTP. Used by the reauthentication email, and in its subject. */
  token: string;
  /** Hashed token for the verify link. */
  token_hash: string;
  /** Where Supabase should send the user after verifying. */
  redirect_to: string;
  /**
   * Which auth email this is: "signup", "magiclink", "invite", "recovery",
   * "email_change", "reauthentication", or one of the *_notification types.
   * Typed as string, not a union — an unrecognised value must still be handled
   * (see lib/auth-email/render.tsx), never crash the route.
   */
  email_action_type: string;
  /** The app's own origin. NOT where the verify endpoint lives. */
  site_url: string;
  token_new?: string;
  token_hash_new?: string;
};

export type SendEmailHookPayload = {
  user: { email: string };
  email_data: EmailData;
};
```

- [ ] **Step 4: Write the URL builder**

Create `lib/auth-email/confirmation-url.ts`:

```ts
import type { EmailData } from "./payload";

/**
 * Build the link Supabase would have substituted as {{ .ConfirmationURL }}.
 *
 * On the hook path Supabase performs NO template substitution, so this is the
 * only thing standing between the customer and a dead button.
 *
 * The verify endpoint lives on the SUPABASE PROJECT origin, not on
 * `email_data.site_url` (which is our own app). Getting that wrong yields a
 * plausible-looking quibo.co.uk link that 404s.
 */
export function buildConfirmationUrl(
  supabaseUrl: string,
  data: EmailData,
): string {
  const url = new URL("/auth/v1/verify", supabaseUrl);
  // An email change confirms the NEW address, whose hash arrives separately.
  // Falling back to token_hash would confirm the old address instead.
  const token =
    data.email_action_type === "email_change" && data.token_hash_new
      ? data.token_hash_new
      : data.token_hash;
  url.searchParams.set("token", token);
  url.searchParams.set("type", data.email_action_type);
  url.searchParams.set("redirect_to", data.redirect_to);
  return url.toString();
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run lib/auth-email/confirmation-url.test.ts`
Expected: PASS (six tests).

- [ ] **Step 6: Typecheck and commit**

```bash
npm run typecheck
npm test
git add lib/auth-email/payload.ts lib/auth-email/confirmation-url.ts lib/auth-email/confirmation-url.test.ts
git commit -m "feat(auth-email): build the verify URL from the hook payload"
```

---

### Task 4: Templates render from a prop, and dispatch by action type

Each template gains an optional URL (or token) prop **defaulting to the Supabase literal**, so the fallback render is unchanged and `scripts/render-emails.tsx` needs no edit at all. Then a dispatcher maps an action type to a rendered `{ subject, html, text }`.

**Files:**
- Modify: `emails/confirmation.tsx`, `emails/magic-link.tsx`, `emails/invite.tsx`, `emails/email-change.tsx` (add `confirmationUrl` prop)
- Modify: `emails/reauthentication.tsx` (add `token` prop)
- Create: `emails/account-notice.tsx`
- Create: `lib/auth-email/render.tsx`
- Test: `lib/auth-email/render.test.tsx`, plus additions to `emails/templates.test.tsx`

**Interfaces:**
- Consumes: `AUTH_EMAIL_SUBJECTS` / `AuthEmailKind` (Task 2), `buildConfirmationUrl` and `EmailData` (Task 3).
- Produces: `renderAuthEmail(data: EmailData, confirmationUrl: string): Promise<{ subject: string; html: string; text: string }>` from `lib/auth-email/render.tsx`.

- [ ] **Step 1: Write the failing tests**

Create `lib/auth-email/render.tsx`'s test at `lib/auth-email/render.test.tsx`:

```tsx
import { describe, expect, it } from "vitest";
import { renderAuthEmail } from "./render";
import type { EmailData } from "./payload";

const data = (over: Partial<EmailData> = {}): EmailData => ({
  token: "123456",
  token_hash: "hash-abc",
  redirect_to: "https://quibo.co.uk/dashboard",
  email_action_type: "signup",
  site_url: "https://quibo.co.uk",
  ...over,
});

const URL_ = "https://proj.supabase.co/auth/v1/verify?token=hash-abc";

describe("renderAuthEmail", () => {
  it("renders the signup confirmation with the real URL, not the placeholder", async () => {
    const out = await renderAuthEmail(data(), URL_);
    expect(out.subject).toBe("Confirm your email to finish signing up to Quibo");
    expect(out.html).toContain(URL_);
    expect(out.html).not.toContain("{{ .ConfirmationURL }}");
  });

  // The entire point of the hook. Without this the work has no purpose.
  it("produces a non-empty plaintext part carrying the link", async () => {
    const out = await renderAuthEmail(data(), URL_);
    expect(out.text.length).toBeGreaterThan(100);
    expect(out.text).toContain(URL_);
    expect(out.text).not.toContain("<");
  });

  it("maps each known action type to its own subject", async () => {
    const cases = [
      ["signup", "Confirm your email to finish signing up to Quibo"],
      ["magiclink", "Your Quibo sign-in link"],
      ["invite", "You've been invited to Quibo"],
      ["email_change", "Confirm your new email address"],
    ] as const;
    for (const [type, subject] of cases) {
      const out = await renderAuthEmail(data({ email_action_type: type }), URL_);
      expect(out.subject, type).toBe(subject);
    }
  });

  it("substitutes the OTP into the reauthentication subject and body", async () => {
    const out = await renderAuthEmail(
      data({ email_action_type: "reauthentication", token: "998877" }),
      URL_,
    );
    expect(out.subject).toBe("998877 is your verification code");
    expect(out.subject).not.toContain("{{ .Token }}");
    expect(out.html).toContain("998877");
    // A type-the-code flow must not ship a clickable link.
    expect(out.html).not.toContain(URL_);
  });

  // Spec §4.10: the hook is all-or-nothing across action types, so an unmapped
  // one must still send. Dropping it is indistinguishable from a delivery
  // failure and loses real mail.
  it("falls back to a branded notice for an unmapped action type", async () => {
    const out = await renderAuthEmail(
      data({ email_action_type: "mfa_factor_enrolled_notification" }),
      URL_,
    );
    expect(out.subject.length).toBeGreaterThan(0);
    expect(out.html).toContain("#F7B135");
    expect(out.text.length).toBeGreaterThan(0);
  });

  it("falls back for a type nobody has ever seen", async () => {
    const out = await renderAuthEmail(
      data({ email_action_type: "some_future_type_we_do_not_know" }),
      URL_,
    );
    expect(out.html).toContain("#F7B135");
  });

  // No password auth exists in the product (signup is signInWithOtp), so
  // recovery is unreachable. Pinned so that adding password auth surfaces here.
  it("handles recovery without a bespoke template", async () => {
    const out = await renderAuthEmail(
      data({ email_action_type: "recovery" }),
      URL_,
    );
    expect(out.html).toContain("#F7B135");
  });
});
```

Add to `emails/templates.test.tsx`, to pin the defaults that keep the fallback path working:

```tsx
// The hook passes a real URL; the Supabase fallback relies on the DEFAULT being
// the literal placeholder. If a default is ever dropped, the committed HTML
// silently loses its placeholder and every fallback email links nowhere.
it("every link template defaults to the Supabase placeholder", async () => {
  for (const Component of [Confirmation, MagicLink, Invite, EmailChange]) {
    const html = await render(<Component />);
    expect(html).toContain("{{ .ConfirmationURL }}");
  }
});

it("reauthentication defaults to the Supabase token placeholder", async () => {
  const html = await render(<Reauthentication />);
  expect(html).toContain("{{ .Token }}");
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run lib/auth-email/render.test.tsx emails/templates.test.tsx`
Expected: the `render.test.tsx` suite FAILS with `Cannot find module './render'`. The two new `templates.test.tsx` assertions PASS already — they are regression pins for Step 3.

- [ ] **Step 3: Add the props to the five templates**

For each of `emails/confirmation.tsx`, `emails/magic-link.tsx`, `emails/invite.tsx` and `emails/email-change.tsx`, change the component signature to take a defaulted prop, and replace every `"{{ .ConfirmationURL }}"` literal with the variable.

`emails/confirmation.tsx` becomes:

```tsx
export default function Confirmation({
  // Defaults to the Supabase placeholder so the committed fallback HTML is
  // unchanged; the send-email hook passes a real URL because Supabase performs
  // no substitution on that path.
  confirmationUrl = "{{ .ConfirmationURL }}",
}: {
  confirmationUrl?: string;
} = {}) {
```

with `href={confirmationUrl}` on the `<Button>` and `<Text style={linkFallbackStyle}>{confirmationUrl}</Text>` for the paste-me line.

Apply the identical change to `magic-link.tsx`, `invite.tsx` and `email-change.tsx` — same prop name, same default, `href={confirmationUrl}` on their buttons.

`emails/reauthentication.tsx` takes the OTP instead:

```tsx
export default function Reauthentication({
  token = "{{ .Token }}",
}: {
  token?: string;
} = {}) {
```

and renders `{token}` wherever `{{ .Token }}` appeared in its body.

- [ ] **Step 4: Prove the fallback HTML did not move**

```bash
npm run render:emails
git diff --exit-code supabase/email-templates/
```

Expected: exit 0, no output. `scripts/render-emails.tsx` needs no change — the defaults do the work. A diff here means a default is wrong or a literal was missed.

- [ ] **Step 5: Write the generic notice template**

Create `emails/account-notice.tsx`:

```tsx
import { Text } from "@react-email/components";
import { bodyTextStyle, QuiboEmailLayout } from "./components/QuiboEmailLayout";

/**
 * Catch-all for auth emails with no bespoke template.
 *
 * Enabling the send-email hook takes over EVERY email_action_type at once —
 * including the *_notification family (password changed, identity linked, MFA
 * factor enrolled) and any type Supabase adds later. None of those carries an
 * actionable token, so this deliberately has no button: it tells the customer
 * something changed and how to reach us.
 *
 * It exists so an unmapped type is never silently dropped, which is
 * indistinguishable from a delivery failure and loses real mail.
 */
export default function AccountNotice() {
  return (
    <QuiboEmailLayout
      preview="There's been a change to your Quibo account."
      heading="There's been a change to your account"
      footerNote="You received this because your Quibo account settings changed."
    >
      <Text style={bodyTextStyle}>
        We're letting you know that something about how you sign in to Quibo has
        just changed.
      </Text>
      <Text style={bodyTextStyle}>
        If that was you, there's nothing to do. If it wasn't, reply to this
        email and we'll sort it out.
      </Text>
    </QuiboEmailLayout>
  );
}
```

- [ ] **Step 6: Write the dispatcher**

Create `lib/auth-email/render.tsx`:

```tsx
import { render } from "@react-email/render";
import type { ReactElement } from "react";
import AccountNotice from "@/emails/account-notice";
import Confirmation from "@/emails/confirmation";
import EmailChange from "@/emails/email-change";
import Invite from "@/emails/invite";
import MagicLink from "@/emails/magic-link";
import Reauthentication from "@/emails/reauthentication";
import { AUTH_EMAIL_SUBJECTS } from "@/emails/subjects";
import type { EmailData } from "./payload";

/**
 * Render one auth email to BOTH parts.
 *
 * The plaintext part is the reason this hook exists: Supabase's own mailer sets
 * a single text/html body, and a thin HTML-only message is what Outlook scored
 * SCL 5 on 17 Aug 2026.
 *
 * Unmapped action types fall through to AccountNotice rather than throwing —
 * see spec §4.10.
 */
export async function renderAuthEmail(
  data: EmailData,
  confirmationUrl: string,
): Promise<{ subject: string; html: string; text: string }> {
  const { element, subject } = select(data, confirmationUrl);
  // Two passes over the same element: react-email walks the tree to text with
  // its own selectors rather than stripping tags from the HTML.
  const [html, text] = await Promise.all([
    render(element),
    render(element, { plainText: true }),
  ]);
  return { subject, html, text };
}

function select(
  data: EmailData,
  confirmationUrl: string,
): { element: ReactElement; subject: string } {
  switch (data.email_action_type) {
    case "signup":
      return {
        element: <Confirmation confirmationUrl={confirmationUrl} />,
        subject: AUTH_EMAIL_SUBJECTS.confirmation,
      };
    case "magiclink":
      return {
        element: <MagicLink confirmationUrl={confirmationUrl} />,
        subject: AUTH_EMAIL_SUBJECTS["magic-link"],
      };
    case "invite":
      return {
        element: <Invite confirmationUrl={confirmationUrl} />,
        subject: AUTH_EMAIL_SUBJECTS.invite,
      };
    case "email_change":
      return {
        element: <EmailChange confirmationUrl={confirmationUrl} />,
        subject: AUTH_EMAIL_SUBJECTS["email-change"],
      };
    case "reauthentication":
      return {
        element: <Reauthentication token={data.token} />,
        // Supabase substitutes {{ .Token }} into the subject on the fallback
        // path; on ours nothing does, so we substitute it here.
        subject: AUTH_EMAIL_SUBJECTS.reauthentication.replace(
          "{{ .Token }}",
          data.token,
        ),
      };
    default:
      // "recovery" (unreachable — the product has no passwords; signup uses
      // signInWithOtp), the *_notification family, and anything Supabase adds
      // later. Send something branded rather than nothing.
      return {
        element: <AccountNotice />,
        subject: "There's been a change to your Quibo account",
      };
  }
}
```

- [ ] **Step 7: Run all the tests**

Run: `npx vitest run lib/auth-email emails`
Expected: PASS. If the plaintext assertion fails on length, check the import resolves to the edge build under Vitest — `render` from `@react-email/render` supports `{ plainText: true }` in 2.1.0.

- [ ] **Step 8: Re-verify the fallback HTML, typecheck and commit**

```bash
npm run render:emails
git diff --exit-code supabase/email-templates/
npm run typecheck
npm test
npm run lint
git add emails/ lib/auth-email/
git commit -m "feat(auth-email): render every auth template to html and plaintext"
```

---

### Task 5: Standard Webhooks signature verification

Security-critical and the only thing authenticating this route. Implemented with SubtleCrypto, matching `lib/whatsapp/incoming.ts`'s Twilio HMAC — workerd has no `node:crypto`.

**Files:**
- Create: `lib/auth-email/signature.ts`
- Test: `lib/auth-email/signature.test.ts`

**Interfaces:**
- Produces: `verifyHookSignature(args: { secret: string; body: string; id: string | null; timestamp: string | null; signature: string | null; nowMs?: number }): Promise<boolean>` from `lib/auth-email/signature.ts`.

- [ ] **Step 1: Write the failing test**

Create `lib/auth-email/signature.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { verifyHookSignature } from "./signature";

// Secret in the form Supabase stores it. The base64 payload is the raw HMAC key.
const SECRET = "v1,whsec_c2VjcmV0LWtleS1mb3ItdGVzdGluZy0xMjM0NTY3OA==";
const BODY = '{"user":{"email":"a@b.com"}}';
const ID = "msg_2KWPBgLlAfxdpx2AI54pPJ85f4W";
const NOW = 1_700_000_000_000;
const TS = String(NOW / 1000);

/** Produce a valid header value the same way Supabase would. */
async function sign(body: string, id: string, ts: string): Promise<string> {
  const raw = Uint8Array.from(
    atob(SECRET.replace(/^v1,whsec_/, "")),
    (c) => c.charCodeAt(0),
  );
  const key = await crypto.subtle.importKey(
    "raw",
    raw,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${id}.${ts}.${body}`),
  );
  return `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`;
}

const base = async (over = {}) => ({
  secret: SECRET,
  body: BODY,
  id: ID,
  timestamp: TS,
  signature: await sign(BODY, ID, TS),
  nowMs: NOW,
  ...over,
});

describe("verifyHookSignature", () => {
  it("accepts a correctly signed request", async () => {
    expect(await verifyHookSignature(await base())).toBe(true);
  });

  it("rejects a tampered body", async () => {
    expect(
      await verifyHookSignature(await base({ body: '{"user":{"email":"evil@x.com"}}' })),
    ).toBe(false);
  });

  it("rejects a signature made with a different secret", async () => {
    expect(
      await verifyHookSignature(
        await base({ secret: "v1,whsec_ZGlmZmVyZW50LXNlY3JldC1rZXktMTIzNDU2Nzg5" }),
      ),
    ).toBe(false);
  });

  it("rejects a mismatched message id", async () => {
    expect(await verifyHookSignature(await base({ id: "msg_someone_else" }))).toBe(
      false,
    );
  });

  it.each(["id", "timestamp", "signature"])(
    "rejects when the %s header is missing",
    async (field) => {
      expect(await verifyHookSignature(await base({ [field]: null }))).toBe(false);
    },
  );

  // Replay protection. Without a window, a captured request stays valid forever.
  it("rejects a timestamp outside the five-minute window", async () => {
    const old = String(NOW / 1000 - 6 * 60);
    expect(
      await verifyHookSignature({
        ...(await base()),
        timestamp: old,
        signature: await sign(BODY, ID, old),
      }),
    ).toBe(false);
  });

  it("rejects a timestamp too far in the future", async () => {
    const future = String(NOW / 1000 + 6 * 60);
    expect(
      await verifyHookSignature({
        ...(await base()),
        timestamp: future,
        signature: await sign(BODY, ID, future),
      }),
    ).toBe(false);
  });

  // Key rotation sends several space-delimited signatures; one match is enough.
  it("accepts when one of several signatures matches", async () => {
    const valid = await sign(BODY, ID, TS);
    expect(
      await verifyHookSignature(await base({ signature: `v1,AAAA ${valid}` })),
    ).toBe(true);
  });

  it("ignores non-v1 signature versions", async () => {
    expect(
      await verifyHookSignature(await base({ signature: "v1a,c29tZXRoaW5n" })),
    ).toBe(false);
  });

  it("rejects a malformed secret rather than throwing", async () => {
    expect(await verifyHookSignature(await base({ secret: "not-a-secret" }))).toBe(
      false,
    );
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run lib/auth-email/signature.test.ts`
Expected: FAIL — `Cannot find module './signature'`.

- [ ] **Step 3: Implement it**

Create `lib/auth-email/signature.ts`:

```ts
/**
 * Standard Webhooks signature verification for Supabase's Send Email Hook.
 *
 * Scheme (standardwebhooks spec): HMAC-SHA256 over `${id}.${timestamp}.${body}`,
 * key = base64-decoded secret after its `whsec_` prefix, header value a
 * space-delimited list of `v1,<base64>` so keys can be rotated.
 *
 * SubtleCrypto rather than the `standardwebhooks` npm package, for the same
 * reason lib/whatsapp/incoming.ts hand-rolls Twilio's HMAC: this runs on
 * workerd, which has no node:crypto.
 *
 * Returns false for every failure — malformed secret, missing header, bad
 * base64 — and never throws. The route turns false into a 401 without needing
 * to distinguish causes, and a thrown error here would surface as a 500 that
 * looks like an outage rather than a rejected request.
 */

/** Replay window either side of now. The spec requires a tolerance; 5 min is what the reference libraries use. */
const TOLERANCE_MS = 5 * 60 * 1000;

function base64ToBytes(value: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

/** Length-independent comparison, so a match can't be timed out byte by byte. */
function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyHookSignature({
  secret,
  body,
  id,
  timestamp,
  signature,
  nowMs = Date.now(),
}: {
  secret: string;
  body: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  nowMs?: number;
}): Promise<boolean> {
  if (!id || !timestamp || !signature) return false;

  // Reject replays before spending a HMAC on them.
  const tsSeconds = Number(timestamp);
  if (!Number.isFinite(tsSeconds)) return false;
  if (Math.abs(nowMs - tsSeconds * 1000) > TOLERANCE_MS) return false;

  // Supabase stores the secret as "v1,whsec_<base64>"; the key is the base64 part.
  const match = secret.match(/^(?:v1,)?whsec_(.+)$/);
  if (!match) return false;
  const rawKey = base64ToBytes(match[1]);
  if (!rawKey || rawKey.byteLength === 0) return false;

  let expected: string;
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      rawKey,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${id}.${timestamp}.${body}`),
    );
    expected = bytesToBase64(mac);
  } catch {
    return false;
  }

  // Space-delimited list supports key rotation; only v1 (symmetric) is ours.
  return signature
    .split(" ")
    .filter((part) => part.startsWith("v1,"))
    .some((part) => constantTimeEquals(part.slice(3), expected));
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/auth-email/signature.test.ts`
Expected: PASS (all cases, including the three missing-header variants).

- [ ] **Step 5: Typecheck and commit**

```bash
npm run typecheck
npm test
git add lib/auth-email/signature.ts lib/auth-email/signature.test.ts
git commit -m "feat(auth-email): verify the Standard Webhooks signature with SubtleCrypto"
```

---

### Task 6: The SendGrid transport

**Files:**
- Create: `lib/email/sendgrid.ts`
- Test: `lib/email/sendgrid.test.ts`

**Interfaces:**
- Produces: `sendEmail(args: { apiKey: string; from: string; to: string; subject: string; html: string; text: string }): Promise<{ ok: true } | { ok: false; status: number; detail: string }>` from `lib/email/sendgrid.ts`.

- [ ] **Step 1: Write the failing test**

Create `lib/email/sendgrid.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendEmail } from "./sendgrid";

const args = {
  apiKey: "SG.test-key",
  from: "hello@quibo.co.uk",
  to: "subbie@example.com",
  subject: "Confirm your email",
  html: "<p>hi</p>",
  text: "hi",
};

afterEach(() => vi.unstubAllGlobals());

function stubFetch(status: number, body = "") {
  const spy = vi.fn().mockResolvedValue(new Response(body, { status }));
  vi.stubGlobal("fetch", spy);
  return spy;
}

describe("sendEmail", () => {
  it("posts to the SendGrid v3 endpoint with the API key", async () => {
    const spy = stubFetch(202);
    await sendEmail(args);
    const [url, init] = spy.mock.calls[0];
    expect(url).toBe("https://api.sendgrid.com/v3/mail/send");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer SG.test-key");
  });

  // RFC 2046: the LAST part of a multipart/alternative is the preferred one, so
  // reversing these hides the branded HTML in every spec-compliant client.
  it("sends text/plain BEFORE text/html", async () => {
    const spy = stubFetch(202);
    await sendEmail(args);
    const body = JSON.parse(spy.mock.calls[0][1].body);
    expect(body.content.map((c: { type: string }) => c.type)).toEqual([
      "text/plain",
      "text/html",
    ]);
    expect(body.content[0].value).toBe("hi");
    expect(body.content[1].value).toBe("<p>hi</p>");
  });

  it("addresses the recipient and sender correctly", async () => {
    const spy = stubFetch(202);
    await sendEmail(args);
    const body = JSON.parse(spy.mock.calls[0][1].body);
    expect(body.personalizations[0].to[0].email).toBe("subbie@example.com");
    expect(body.from.email).toBe("hello@quibo.co.uk");
    expect(body.subject).toBe("Confirm your email");
  });

  it("treats 202 as success", async () => {
    stubFetch(202);
    expect(await sendEmail(args)).toEqual({ ok: true });
  });

  it("reports a failure status rather than throwing", async () => {
    stubFetch(403, "forbidden sender");
    const result = await sendEmail(args);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(403);
      expect(result.detail).toContain("forbidden");
    }
  });

  it("reports a network error rather than throwing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("boom")));
    const result = await sendEmail(args);
    expect(result.ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run lib/email/sendgrid.test.ts`
Expected: FAIL — `Cannot find module './sendgrid'`.

- [ ] **Step 3: Implement it**

Create `lib/email/sendgrid.ts`:

```ts
/**
 * Minimal SendGrid v3 transport for auth email.
 *
 * HTTP rather than SMTP because this runs on Cloudflare Workers, which cannot
 * practically open an SMTP connection. SendGrid specifically because it already
 * relays Quibo's auth mail — quibo.co.uk is SPF/DKIM/DMARC-authenticated there,
 * so there is no new domain to warm up.
 *
 * Returns a result rather than throwing: the caller turns a failure into a
 * non-200 so GoTrue's retries can do their job (5s timeout, 3 attempts, 2s
 * backoff), and an exception here would be a 500 that looks like a bug.
 */

const ENDPOINT = "https://api.sendgrid.com/v3/mail/send";

export type SendResult = { ok: true } | { ok: false; status: number; detail: string };

export async function sendEmail({
  apiKey,
  from,
  to,
  subject,
  html,
  text,
}: {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<SendResult> {
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from: { email: from },
        subject,
        // ORDER IS LOAD-BEARING. RFC 2046 makes the last alternative the
        // preferred one, so text/plain must come first or clients show the
        // plaintext and discard the branded HTML.
        content: [
          { type: "text/plain", value: text },
          { type: "text/html", value: html },
        ],
      }),
    });

    if (response.ok) return { ok: true };
    return {
      ok: false,
      status: response.status,
      detail: await response.text(),
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/email/sendgrid.test.ts`
Expected: PASS (six tests).

- [ ] **Step 5: Typecheck and commit**

```bash
npm run typecheck
npm test
git add lib/email/sendgrid.ts lib/email/sendgrid.test.ts
git commit -m "feat(email): add the SendGrid v3 transport with both MIME parts"
```

---

### Task 7: The route

**Files:**
- Create: `app/api/auth/send-email/route.ts`
- Test: `app/api/auth/send-email/route.test.ts`

**Interfaces:**
- Consumes: `AUTH_EMAIL_HOOK_ENABLED` (Task 1), `AUTH_EMAIL_SUBJECTS` via `renderAuthEmail` (Tasks 2, 4), `buildConfirmationUrl` (Task 3), `verifyHookSignature` (Task 5), `sendEmail` (Task 6), `readEnv` from `lib/env.ts`.
- Produces: `POST /api/auth/send-email`.

- [ ] **Step 1: Write the failing test**

Create `app/api/auth/send-email/route.test.ts`. Mock the gate, env and transport; exercise the status contract:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enabled: { value: true },
  env: {} as Record<string, string | undefined>,
  sendEmail: vi.fn(),
  verify: vi.fn(),
}));

vi.mock("@/config/auth-email-hook", () => ({
  get AUTH_EMAIL_HOOK_ENABLED() {
    return mocks.enabled.value;
  },
}));
vi.mock("@/lib/env", () => ({ readEnv: (k: string) => mocks.env[k] }));
vi.mock("@/lib/email/sendgrid", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("@/lib/auth-email/signature", () => ({
  verifyHookSignature: mocks.verify,
}));

const body = JSON.stringify({
  user: { email: "subbie@example.com" },
  email_data: {
    token: "123456",
    token_hash: "hash-abc",
    redirect_to: "https://quibo.co.uk/dashboard",
    email_action_type: "signup",
    site_url: "https://quibo.co.uk",
  },
});

const post = async () => {
  const { POST } = await import("./route");
  return POST(
    new Request("https://quibo.co.uk/api/auth/send-email", {
      method: "POST",
      body,
      headers: {
        "webhook-id": "msg_1",
        "webhook-timestamp": "1700000000",
        "webhook-signature": "v1,sig",
      },
    }),
  );
};

beforeEach(() => {
  vi.resetModules();
  mocks.enabled.value = true;
  mocks.env = {
    AUTH_EMAIL_HOOK_SECRET: "v1,whsec_abc",
    SENDGRID_API_KEY: "SG.key",
    AUTH_EMAIL_FROM_ADDRESS: "hello@quibo.co.uk",
    SUPABASE_URL: "https://proj.supabase.co",
  };
  mocks.sendEmail.mockReset().mockResolvedValue({ ok: true });
  mocks.verify.mockReset().mockResolvedValue(true);
});

describe("POST /api/auth/send-email", () => {
  it("404s when the gate is closed, and never sends", async () => {
    mocks.enabled.value = false;
    expect((await post()).status).toBe(404);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    "AUTH_EMAIL_HOOK_SECRET",
    "SENDGRID_API_KEY",
    "AUTH_EMAIL_FROM_ADDRESS",
    "SUPABASE_URL",
  ])("503s when %s is unset, and never sends", async (key) => {
    mocks.env[key] = undefined;
    expect((await post()).status).toBe(503);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("401s on a bad signature, and never sends", async () => {
    mocks.verify.mockResolvedValue(false);
    expect((await post()).status).toBe(401);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("sends and 200s on a valid request", async () => {
    expect((await post()).status).toBe(200);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    const call = mocks.sendEmail.mock.calls[0][0];
    expect(call.to).toBe("subbie@example.com");
    expect(call.from).toBe("hello@quibo.co.uk");
    expect(call.text.length).toBeGreaterThan(0);
    expect(call.html).toContain("proj.supabase.co/auth/v1/verify");
  });

  // Spec §4.8: GoTrue retries 3 times on a non-200. Returning 200 here would
  // tell the subbie to check an inbox nothing was ever sent to.
  it("502s when SendGrid fails, so GoTrue retries", async () => {
    mocks.sendEmail.mockResolvedValue({ ok: false, status: 403, detail: "no" });
    expect((await post()).status).toBe(502);
  });

  it("verifies the signature against the RAW body, not a re-serialised one", async () => {
    await post();
    expect(mocks.verify.mock.calls[0][0].body).toBe(body);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run app/api/auth/send-email/route.test.ts`
Expected: FAIL — `Cannot find module './route'`.

- [ ] **Step 3: Implement the route**

Create `app/api/auth/send-email/route.ts`:

```ts
/**
 * POST /api/auth/send-email — Supabase's Send Email Hook.
 *
 * When enabled, Supabase sends NO auth email itself; it POSTs the user and token
 * here and we compose and send the message. That is what lets us ship a real
 * text/plain part alongside the branded HTML — Supabase's own mailer sets a
 * single text/html body and no alternative.
 *
 * PUBLIC and deliberately OUTSIDE the middleware matcher (/admin, /login,
 * /signup, /dashboard, /api/admin/*), because Supabase calls it server-to-server
 * with no session cookie. The Standard Webhooks signature is the ONLY thing
 * authenticating it — same posture as app/api/twilio/incoming/route.ts.
 *
 * ⚠️ THIS ROUTE IS ON THE CRITICAL PATH OF EVERY SIGN-IN. GoTrue allows 5s per
 * attempt, 3 attempts, 2s apart, then fails the auth request. It therefore sends
 * SYNCHRONOUSLY and returns non-200 on failure so those retries mean something.
 * Returning 200 without sending would tell a subbie to check an inbox nothing
 * was sent to, with no error anywhere.
 */

import { NextResponse } from "next/server";
import { AUTH_EMAIL_HOOK_ENABLED } from "@/config/auth-email-hook";
import { buildConfirmationUrl } from "@/lib/auth-email/confirmation-url";
import type { SendEmailHookPayload } from "@/lib/auth-email/payload";
import { renderAuthEmail } from "@/lib/auth-email/render";
import { verifyHookSignature } from "@/lib/auth-email/signature";
import { sendEmail } from "@/lib/email/sendgrid";
import { readEnv } from "@/lib/env";

// Never prerender or cache — this sends mail.
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  // Gate closed ⇒ the endpoint does not exist, matching /api/admin/* behaviour.
  if (!AUTH_EMAIL_HOOK_ENABLED) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const secret = readEnv("AUTH_EMAIL_HOOK_SECRET");
  const apiKey = readEnv("SENDGRID_API_KEY");
  const from = readEnv("AUTH_EMAIL_FROM_ADDRESS");
  const supabaseUrl = readEnv("SUPABASE_URL");
  // Fail CLOSED: an unconfigured environment must not send, and must not accept
  // an unverifiable request either.
  if (!secret || !apiKey || !from || !supabaseUrl) {
    return NextResponse.json({ error: "Not configured." }, { status: 503 });
  }

  // Raw text, verified BEFORE parsing — the signature covers these exact bytes,
  // and a re-serialised body would not match.
  const rawBody = await request.text();
  const verified = await verifyHookSignature({
    secret,
    body: rawBody,
    id: request.headers.get("webhook-id"),
    timestamp: request.headers.get("webhook-timestamp"),
    signature: request.headers.get("webhook-signature"),
  });
  if (!verified) {
    console.error("[auth-email] hook signature verification failed");
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let payload: SendEmailHookPayload;
  try {
    payload = JSON.parse(rawBody) as SendEmailHookPayload;
  } catch {
    return NextResponse.json({ error: "Malformed payload." }, { status: 400 });
  }

  const to = payload.user?.email;
  const data = payload.email_data;
  if (!to || !data?.email_action_type) {
    return NextResponse.json({ error: "Malformed payload." }, { status: 400 });
  }

  const confirmationUrl = buildConfirmationUrl(supabaseUrl, data);
  const { subject, html, text } = await renderAuthEmail(data, confirmationUrl);

  const result = await sendEmail({ apiKey, from, to, subject, html, text });
  if (!result.ok) {
    // Log the action type, never the recipient or the token.
    console.error(
      `[auth-email] send failed for ${data.email_action_type}: ${result.status}`,
    );
    // 502 so GoTrue retries rather than reporting success to the customer.
    return NextResponse.json({ error: "Send failed." }, { status: 502 });
  }

  // An empty 200 is what the hook contract expects.
  return NextResponse.json({}, { status: 200 });
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run app/api/auth/send-email/route.test.ts`
Expected: PASS (all cases, including the four unset-variable variants).

- [ ] **Step 5: Verify it bundles for the Worker runtime**

```bash
npm run typecheck
npm test
npm run lint
npm run preview
```

Expected: the OpenNext build succeeds and the worker boots. This is the step that catches a Node-only API sneaking into the bundle. Stop the preview once it is up.

> In a worktree, `npm run preview` needs `npm ci` in the worktree first.

- [ ] **Step 6: Commit**

```bash
git add app/api/auth/send-email/
git commit -m "feat(auth-email): add the Supabase send-email hook endpoint"
```

---

### Task 8: Sub-processor disclosure, with a gate that enforces it

`config/subprocessors.ts` lists Twilio as sending "SMS and WhatsApp messages". SendGrid is Twilio-owned, so this is a purpose widening, not a new vendor — but nothing in CI would catch us forgetting, because `test/subprocessors-gate.test.ts` only knows about Anthropic.

**Files:**
- Modify: `config/subprocessors.ts` (the `Twilio Inc.` entry)
- Modify: `test/subprocessors-gate.test.ts` (add the mirror rule)

**Interfaces:**
- Consumes: `lib/email/sendgrid.ts` (Task 6) — its existence is what the new gate detects.

- [ ] **Step 1: Write the failing test**

In `test/subprocessors-gate.test.ts`, add this alongside `anthropicTransportExists()`:

```ts
/**
 * Does an email transport exist?
 *
 * Mirrors anthropicTransportExists() and exists for the same reason: the moment
 * app/api/auth/send-email/route.ts sends through SendGrid, Twilio processes a
 * customer's email address for a purpose the disclosure does not name, and
 * app/privacy/page.tsx becomes incomplete. Nothing else would catch it — the
 * transport is fully unit-tested, so wiring it keeps `npm test` green while
 * quietly making the published privacy policy wrong.
 *
 * Deliberately broad, same trade as above: a false positive costs one line in
 * config/subprocessors.ts; a false negative publishes a policy that omits a
 * recipient of every customer's email address.
 */
function emailTransportExists(): boolean {
  return sourceFiles().some(
    (file) =>
      file.includes(`${sep}lib${sep}email${sep}`) &&
      readFileSync(file, "utf8").includes("fetch("),
  );
}

it("discloses email once an email transport exists", () => {
  const twilio = SUBPROCESSORS.find((entry) => entry.name === "Twilio Inc.");
  expect(twilio).toBeDefined();

  if (!emailTransportExists()) {
    return; // Nothing sends email yet; the SMS-only purpose is accurate.
  }

  // A transport exists — the disclosure must have caught up. If this fails, the
  // fix is NOT to delete the assertion: widen the purpose and check the privacy
  // copy still reads correctly.
  expect(twilio?.purpose.toLowerCase()).toContain("email");
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run test/subprocessors-gate.test.ts`
Expected: FAIL — `lib/email/sendgrid.ts` exists and contains `fetch(`, but Twilio's purpose says only "Sending you SMS and WhatsApp messages".

> This red is the whole point: the gate bites before the disclosure is fixed. If it passes here, `sourceFiles()` is not seeing `lib/email/` — investigate before going further.

- [ ] **Step 3: Widen the disclosure**

In `config/subprocessors.ts`, update the `Twilio Inc.` entry:

```ts
  {
    name: "Twilio Inc.",
    purpose: "Sending you SMS, WhatsApp messages and email",
    location: "United States",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
    registrationNumber: null,
    confirmed: true,
    verifiedAgainst:
      "The app sends via api.twilio.com (US1 region) — recorded in CLAUDE.md — and auth email via Twilio SendGrid (api.sendgrid.com), see lib/email/sendgrid.ts.",
  },
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run test/subprocessors-gate.test.ts`
Expected: PASS.

- [ ] **Step 5: Check the privacy page still reads correctly**

Run `npm run dev` and open `/privacy`. Confirm the Twilio line reads naturally in the rendered list and still carries its transfer safeguard. The page renders from the config, so no JSX change should be needed.

- [ ] **Step 6: Commit**

```bash
npm run typecheck
npm test
git add config/subprocessors.ts test/subprocessors-gate.test.ts
git commit -m "feat(privacy): disclose email sending, and gate the disclosure in CI"
```

---

### Task 9: The two-flip enable/disable script

Enabling means setting both the Worker env var **and** Supabase's hook config. Disabling means unsetting both, **in the right order**. Doing half of it breaks all auth email, so the pair lives in one command.

**Files:**
- Create: `scripts/configure-auth-email-hook.mts`
- Modify: `package.json` (add `configure:auth-email-hook`)
- Modify: `docs/deployment.md` (document the flow)

**Interfaces:**
- Consumes: `SUPABASE_ACCESS_TOKEN` from the environment, exactly as `push-email-templates.mts` does.

- [ ] **Step 1: Write the script**

Create `scripts/configure-auth-email-hook.mts`:

```ts
#!/usr/bin/env tsx
/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Enable or disable Supabase's Send Email Hook for one project.
 *
 * WHY THIS IS A SCRIPT AND NOT TWO MANUAL STEPS: enabling needs BOTH Supabase's
 * hook config and the Worker's AUTH_EMAIL_HOOK_ENABLED var. Applying only one
 * breaks every auth email — if Supabase calls a route whose gate is shut, it
 * gets a 404 and nothing is delivered, including the magic link that is the
 * admin dashboard's only way in. The order below is the safe one in each
 * direction, and the script prints it so it cannot be half-remembered.
 *
 * ENABLING (Supabase last):  set the Worker var → deploy → point Supabase at us.
 * DISABLING (Supabase first): stop Supabase calling us → then shut the gate.
 *
 * This script owns the SUPABASE half. It PRINTS the wrangler/deploy commands for
 * the Worker half rather than running them, because that var lives in
 * wrangler.jsonc and needs a deploy.
 *
 * The signing secret is NOT set here: Supabase generates it when the hook is
 * created in the dashboard. We copy it into AUTH_EMAIL_HOOK_SECRET.
 *
 * Env: SUPABASE_ACCESS_TOKEN (a Supabase PAT), from .dev.vars or the environment.
 *
 * Usage:
 *   npm run configure:auth-email-hook -- --test --enable --uri https://staging.quibo.co.uk/api/auth/send-email
 *   npm run configure:auth-email-hook -- --live --disable
 *   DRY_RUN=1 ... to report without writing.
 */

import { existsSync, readFileSync } from "node:fs";

function loadDevVars(): void {
  const path = ".dev.vars";
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(m[1] in process.env)) process.env[m[1]] = val;
  }
}

// Project refs — quibo-test (staging) and quibo-live (production).
const PROJECT_REFS = { test: "jrfyfzmvrepjnlefimwm", live: "symmsokstcriudmhjdna" };

async function main(): Promise<void> {
  loadDevVars();

  const args = process.argv.slice(2);
  const envName = args.includes("--live")
    ? "live"
    : args.includes("--test")
      ? "test"
      : null;
  const enable = args.includes("--enable");
  const disable = args.includes("--disable");
  const uri = args[args.indexOf("--uri") + 1];

  // Never guess the project, and never guess the direction.
  if (!envName || enable === disable) {
    console.error(
      "Usage: configure-auth-email-hook --test|--live --enable --uri <url> | --disable",
    );
    process.exit(1);
  }
  if (enable && (!uri || !uri.startsWith("https://"))) {
    console.error("--enable requires --uri <https://.../api/auth/send-email>");
    process.exit(1);
  }

  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) {
    console.error("Missing SUPABASE_ACCESS_TOKEN (Supabase PAT).");
    process.exit(1);
  }

  const projectRef = PROJECT_REFS[envName];
  const payload = enable
    ? { hook_send_email_enabled: true, hook_send_email_uri: uri }
    : { hook_send_email_enabled: false };

  if (process.env.DRY_RUN === "1") {
    console.log(
      `DRY_RUN=1 — would PATCH ${envName} (${projectRef}) with ${JSON.stringify(payload)}. Not writing.`,
    );
    return;
  }

  // Disabling? Do the Supabase half FIRST, so Supabase stops calling a route
  // that may be about to go dark. Enabling is the reverse and the operator is
  // reminded below.
  const res = await fetch(
    `https://api.supabase.com/v1/projects/${projectRef}/config/auth`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    },
  );

  if (!res.ok) {
    console.error(`  ✗ ${res.status} ${await res.text()}`);
    process.exit(1);
  }

  if (enable) {
    console.log(`  ✓ ${envName} (${projectRef}) now calls ${uri}`);
    console.log(
      "\n  BEFORE THIS TAKES EFFECT SAFELY, the Worker half must already be live:\n" +
        '    1. AUTH_EMAIL_HOOK_ENABLED="true" in wrangler.jsonc for this environment\n' +
        "    2. AUTH_EMAIL_HOOK_SECRET set from the secret Supabase generated\n" +
        "    3. SENDGRID_API_KEY and AUTH_EMAIL_FROM_ADDRESS set\n" +
        "    4. deployed\n" +
        "  If the route 404s, auth email is DOWN. Roll back with --disable.",
    );
  } else {
    console.log(
      `  ✓ ${envName} (${projectRef}) no longer calls the hook — Supabase's own mailer is sending again, using the pushed templates.`,
    );
    console.log(
      "  Only now is it safe to unset AUTH_EMAIL_HOOK_ENABLED and redeploy.",
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

Add to `package.json`:

```json
    "configure:auth-email-hook": "tsx scripts/configure-auth-email-hook.mts"
```

- [ ] **Step 2: Verify it without writing**

```bash
SUPABASE_ACCESS_TOKEN=dryrun DRY_RUN=1 npm run configure:auth-email-hook -- --test --enable --uri https://staging.quibo.co.uk/api/auth/send-email
SUPABASE_ACCESS_TOKEN=dryrun DRY_RUN=1 npm run configure:auth-email-hook -- --test --disable
```

Expected: each prints what it would PATCH, and writes nothing. Confirm `--disable` sends no `hook_send_email_uri`.

- [ ] **Step 3: Document it**

In `docs/deployment.md`, under the auth email section, add a subsection covering: what the hook is, that the flag alone is not the kill-switch, the enable order, the disable order, and that rolling back leaves the Stage 1 Supabase templates serving branded email.

- [ ] **Step 4: Commit**

```bash
npm run typecheck
npm test
npm run lint
git add scripts/configure-auth-email-hook.mts package.json docs/deployment.md
git commit -m "feat(auth-email): add the paired enable/disable script for the hook"
```

---

### Task 10: Ship it

A release checklist, not code. It changes live auth for real customers, so **do not batch these steps**.

**Files:** none.

- [ ] **Step 1: Confirm Stage 1 is live first**

The Stage 1 templates must already be pushed to **both** projects — they are the only thing auth email falls back to. Verify by signing up on production and receiving the branded confirmation.

- [ ] **Step 2: Merge, then set staging secrets in a REAL terminal**

Open the PR with `/commit-push-pr`, title:

```
feat(auth-email): send auth email from our Worker with a text/plain part
```

After merge, in a real terminal (not an agent shell — no TTY means an empty secret that still prints success):

```bash
npx wrangler secret put SENDGRID_API_KEY --env preview
npx wrangler secret put AUTH_EMAIL_HOOK_SECRET --env preview
```

Set `AUTH_EMAIL_FROM_ADDRESS` and `AUTH_EMAIL_HOOK_ENABLED="true"` for the preview environment in `wrangler.jsonc`, then `npm run deploy:staging`.

- [ ] **Step 3: Confirm the route answers before pointing Supabase at it**

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://staging.quibo.co.uk/api/auth/send-email
```

Expected: **401** (gate open, configured, signature missing). A **404** means the flag did not take; a **503** means a secret is empty — most likely the no-TTY trap. Wait 60–90s after any secret change and require a *consistent* result across several probes before concluding anything; each put publishes a new version and probes flap across colos while it propagates.

- [ ] **Step 4: Enable the hook on staging**

Create the hook in the Supabase dashboard for quibo-test to generate the signing secret, copy it into `AUTH_EMAIL_HOOK_SECRET`, redeploy, then:

```bash
npm run configure:auth-email-hook -- --test --enable --uri https://staging.quibo.co.uk/api/auth/send-email
```

- [ ] **Step 5: Verify the thing this whole plan exists for**

Sign up on staging with a real address. In the received message, **view the raw source** and confirm:

- `Content-Type: multipart/alternative`;
- a `text/plain` part that is non-empty and contains the confirmation link;
- a `text/html` part that renders branded, appearing **after** the plaintext part;
- the link works and completes signup.

Then exercise a sign-in for an **existing** user and confirm the magic-link email also arrives with both parts — the hook took over that path too.

- [ ] **Step 6: Measure the deliverability result**

Send a confirmation to an Outlook/Hotmail address and read `X-MS-Exchange-Organization-SCL`. Compare against **5** (17 Aug, HTML-only) and whatever Stage 1 recorded. Record all three in the Things task.

- [ ] **Step 7: Time it against the 5s budget**

From the staging Worker logs, check the route's wall time on a cold start. GoTrue allows 5s per attempt. If cold starts run close to that, say so before enabling production rather than discovering it as intermittent sign-in failures.

- [ ] **Step 8: Production, only after staging is clean**

Repeat Steps 2–5 with `--env production`, the live Supabase project, and `--live`. Then immediately verify a real sign-in and a real signup.

- [ ] **Step 9: Rehearse the rollback once, on staging**

```bash
npm run configure:auth-email-hook -- --test --disable
```

Sign up again and confirm a branded Stage 1 email still arrives from Supabase's own mailer. **A rollback nobody has tested is not a rollback** — and this one is the mitigation the whole risk section rests on. Re-enable afterwards.

- [ ] **Step 10: Close the loop**

Update the Things task with the SCL figures and the cold-start timing, and note in `docs/deployment.md` which environments have the hook on.

---

## Notes for the executor

- **Task order matters.** Tasks 1–8 are safe to merge in any order relative to *deployment* because the gate is closed; Task 10 is the only one that changes customer behaviour.
- **The riskiest moment is Step 4 of Task 10**, not the code. Once Supabase points at the hook, every auth email depends on the Worker being up.
- **If auth email stops entirely**, the fix is `configure:auth-email-hook -- --<env> --disable`, not a redeploy. That restores Supabase's mailer within one config write.
- **Never set `AUTH_EMAIL_HOOK_ENABLED=false` as a first response to a problem** while Supabase still points at the hook — it converts a partial failure into a total one.
- **Do not add a `recovery` template.** The product has no passwords (signup is `signInWithOtp` with `shouldCreateUser: true`), so the type is unreachable and `AccountNotice` handles it. If password auth is ever added, Task 4's test is where that surfaces.
