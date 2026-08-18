# Branded Signup Confirmation Email Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give self-serve signups a branded Quibo confirmation email instead of Supabase's stock one, with body copy substantial enough to stop the message reading as a phishing stub.

**Architecture:** A fifth react-email template alongside the existing four, rendered to committed HTML and pushed into Supabase's auth config by the existing script. The shared layout gains an optional footer override, because its hardcoded footer claims an account the reader does not yet have. No runtime code changes — these templates live in Supabase config, not the Worker.

**Tech Stack:** react-email (`@react-email/components` 1.0.12, `@react-email/render` 2.1.0), Vitest, Supabase Management API.

**Spec:** [docs/superpowers/specs/2026-08-17-auth-email-hook-design.md](../specs/2026-08-17-auth-email-hook-design.md) — this plan implements **Stage 1 (§3)** only. Stage 2 (the Send Email Hook) is a separate plan.

## Global Constraints

- **British English in all authored prose and our own identifiers** — `organise`, `authorise`, `-our` endings. Never respell an external name (`{{ .ConfirmationURL }}`, `mailer_subjects_confirmation`, npm package names) — these keep their source spelling.
- **Brand tokens are fixed:** amber `#F7B135`, ink `#201B13`, muted `#6C757D`, button text `#2B1D00`, panel `#F3EADD`, canvas `#FFF8F3`, card border `#E8DCCB`. Green `#1D9E75` is forbidden in emails and asserted against.
- **Logo URL is exactly** `https://quibo.co.uk/brandmark-email.png?v=3` — do not bump `?v` (it cache-busts Gmail's image proxy; changing it re-breaks cached opens).
- **`{{ .ConfirmationURL }}` must survive rendering verbatim.** Supabase substitutes it server-side; react-email leaves it untouched.
- **The four existing templates must render byte-identically** after this work. `supabase/email-templates/{magic-link,invite,email-change,reauthentication}.html` must not change.
- **Never commit on `develop` or `main`** — a PreToolUse hook blocks it. Work on a branch cut from `develop`.
- **No green, no commit:** `npm test` and `npm run typecheck` before every commit.
- **Never run `next lint`** (removed in Next 16). Use `npm run lint` (Biome).
- **Worktree note:** if working in a worktree under `.claude/worktrees/`, `npm run build` needs `npm ci` in the worktree first. This plan needs no build.

---

### Task 1: Optional footer override on the shared layout

The shared footer currently ends every email with *"You received this because a sign-in was requested for your Quibo account."* For a brand-new signup there is no account and no sign-in was requested, so the confirmation template needs its own line. The default must keep the existing string exactly, so the four existing templates do not churn.

**Files:**
- Modify: `emails/components/QuiboEmailLayout.tsx` (the `QuiboEmailLayout` signature and its footer `<Text>`)
- Test: `emails/templates.test.tsx`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `QuiboEmailLayout` accepts an optional `footerNote?: string` prop, defaulting to `"You received this because a sign-in was requested for your Quibo account."`. Task 2 passes a signup-specific string to it.

- [ ] **Step 1: Write the failing tests**

Append to `emails/templates.test.tsx`. Add `QuiboEmailLayout` to the existing imports at the top of the file:

```tsx
import { QuiboEmailLayout } from "./components/QuiboEmailLayout";
```

Then append these tests at the end of the file:

```tsx
// The footer is shared by every template, and its default wording asserts an
// existing account. That is true for the four sign-in-shaped emails and false
// for a first-time signup, so the layout takes an override. The default is
// pinned here because changing it would silently rewrite four committed HTML
// files (see the render-drift check in Task 3).
describe("QuiboEmailLayout footer", () => {
  it("keeps the sign-in wording when no override is given", async () => {
    const html = await render(
      <QuiboEmailLayout preview="Preview" heading="Heading">
        <span>Body</span>
      </QuiboEmailLayout>,
    );
    expect(html).toContain(
      "You received this because a sign-in was requested for your Quibo account.",
    );
  });

  it("renders a caller-supplied footer note instead of the default", async () => {
    const html = await render(
      <QuiboEmailLayout
        preview="Preview"
        heading="Heading"
        footerNote="A different reason entirely."
      >
        <span>Body</span>
      </QuiboEmailLayout>,
    );
    expect(html).toContain("A different reason entirely.");
    expect(html).not.toContain("a sign-in was requested");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run emails/templates.test.tsx`

Expected: the second test FAILS. TypeScript will also object to the unknown `footerNote` prop. The first test passes already — that is intentional; it is a regression pin, not a red test.

- [ ] **Step 3: Add the prop**

In `emails/components/QuiboEmailLayout.tsx`, change the component signature. It currently reads:

```tsx
export function QuiboEmailLayout({
  preview,
  heading,
  children,
}: {
  preview: string;
  heading: string;
  children: ReactNode;
}) {
```

Replace with:

```tsx
export function QuiboEmailLayout({
  preview,
  heading,
  children,
  // Why the reason line is a prop: the default asserts an existing account,
  // which is false for a first-time signup confirmation. Defaulted so the four
  // sign-in-shaped templates stay byte-identical and their committed HTML does
  // not churn.
  footerNote = "You received this because a sign-in was requested for your Quibo account.",
}: {
  preview: string;
  heading: string;
  children: ReactNode;
  footerNote?: string;
}) {
```

Then, in the footer `<Text>` near the bottom of the same file, replace this JSX:

```tsx
            Quibo — CIS tax refunds for UK subcontractors.
            <br />
            You received this because a sign-in was requested for your Quibo
            account.
```

with:

```tsx
            Quibo — CIS tax refunds for UK subcontractors.
            <br />
            {footerNote}
```

> The removed JSX spans two source lines; JSX collapses that newline and indentation into a single space, so the rendered output is identical to the default string. Step 5 proves it rather than trusting it.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run emails/templates.test.tsx`
Expected: PASS, all tests including the four existing `describe.each` templates.

- [ ] **Step 5: Prove the four committed HTML files did not change**

Run:

```bash
npm run render:emails
git diff --exit-code supabase/email-templates/
```

Expected: `render:emails` prints four `✓` lines, and `git diff --exit-code` exits **0 with no output**. A non-zero exit means the JSX collapse assumption was wrong — fix the default string to match the previous rendering exactly rather than committing the churn.

- [ ] **Step 6: Typecheck and commit**

```bash
npm run typecheck
npm test
git add emails/components/QuiboEmailLayout.tsx emails/templates.test.tsx
git commit -m "feat(emails): let a template override the shared footer reason line"
```

---

### Task 2: The confirmation template

**Files:**
- Create: `emails/confirmation.tsx`
- Test: `emails/templates.test.tsx`

**Interfaces:**
- Consumes: `QuiboEmailLayout`'s `footerNote` prop from Task 1; the exported styles `bodyTextStyle`, `mutedNoteStyle`, `primaryButtonStyle`.
- Produces: default export `Confirmation` from `emails/confirmation.tsx`, a zero-argument React component. Task 3 imports it in `scripts/render-emails.tsx`.

- [ ] **Step 1: Write the failing tests**

In `emails/templates.test.tsx`, add the import alongside the existing template imports:

```tsx
import Confirmation from "./confirmation";
```

Add a fifth entry to the `templates` array (it inherits all four shared contract assertions — placeholder survives, brand amber + hosted logo present, forbidden green absent, self-contained document within 600px):

```tsx
  {
    name: "confirmation",
    Component: Confirmation,
    placeholder: "{{ .ConfirmationURL }}",
  },
```

Then append these confirmation-specific tests:

```tsx
// This email is the only one that reaches a reader with no Quibo account, so
// the two things that make it different from its four siblings are pinned here.
describe("confirmation email", () => {
  it("never claims an account that does not exist yet", async () => {
    const html = await render(<Confirmation />);
    expect(html).not.toContain("a sign-in was requested");
    expect(html).toContain("used to sign up for Quibo");
  });

  // The deliverability half of the fix. Measured 17 Aug 2026, the stock email
  // carried 123 characters of visible text around a single link and Outlook
  // scored it SCL 5 on content alone. The link must therefore also appear as
  // readable text, not only as a button href.
  it("shows the link as visible text as well as a button", async () => {
    const html = await render(<Confirmation />);
    const occurrences = html.split("{{ .ConfirmationURL }}").length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(2);
  });

  it("carries substantially more visible text than the stock email's 123 characters", async () => {
    const html = await render(<Confirmation />);
    const visible = html
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    expect(visible.length).toBeGreaterThan(300);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run emails/templates.test.tsx`
Expected: FAIL — `Cannot find module './confirmation'`.

- [ ] **Step 3: Write the template**

Create `emails/confirmation.tsx`:

```tsx
import { Button, Section, Text } from "@react-email/components";
import {
  bodyTextStyle,
  mutedNoteStyle,
  primaryButtonStyle,
  QuiboEmailLayout,
} from "./components/QuiboEmailLayout";

// Long confirmation URLs overflow a 600px card on mobile, so the visible
// paste-me copy of the link wraps mid-token. Local to this template — it is the
// only one that prints a URL as body text.
const linkFallbackStyle = {
  ...mutedNoteStyle,
  margin: "8px 0 0",
  wordBreak: "break-all",
} as const;

/**
 * Sent when someone signs up through app/signup/page.tsx. Supabase substitutes
 * {{ .ConfirmationURL }} server-side, so the literal survives rendering verbatim.
 *
 * Written for a FIRST-TIME reader. Unlike magic-link.tsx ("Follow the link below to
 * sign in"), this person has no Quibo account yet, so nothing here may refer to
 * "your account" or to signing back in — including the shared footer, which is
 * overridden via footerNote.
 *
 * Deliberately wordier than its four siblings. Measured 17 Aug 2026, the stock
 * Supabase confirmation carried 123 characters of visible text around a single link,
 * and Outlook junked it on content (SCL 5) with SPF, DKIM, DMARC and compauth all
 * passing. Supabase sends one text/html part and no text/plain alternative, which is
 * the other half of that signature and is NOT fixable here — see the design doc.
 * Raising the text-to-link ratio and naming the destination in visible text is the
 * half a template can fix, so the extra copy is load-bearing, not decoration.
 */
export default function Confirmation() {
  return (
    <QuiboEmailLayout
      preview="Confirm your email and we'll get your CIS refund moving."
      heading="Confirm your email address"
      footerNote="You received this because this email address was used to sign up for Quibo."
    >
      <Text style={bodyTextStyle}>
        Thanks for signing up to Quibo. We help UK construction subcontractors
        claim back the CIS tax that's been deducted from their pay.
      </Text>
      <Text style={bodyTextStyle}>
        Confirm your email address below and you can carry straight on with your
        claim.
      </Text>
      <Section style={{ textAlign: "center", margin: "24px 0" }}>
        <Button href="{{ .ConfirmationURL }}" style={primaryButtonStyle}>
          Confirm my email address
        </Button>
      </Section>
      <Text style={mutedNoteStyle}>
        This link expires shortly and can only be used once. If the button
        doesn't work, copy and paste this into your browser:
      </Text>
      <Text style={linkFallbackStyle}>{"{{ .ConfirmationURL }}"}</Text>
      <Text style={{ ...mutedNoteStyle, margin: "16px 0 0" }}>
        If you didn't sign up to Quibo, you can safely ignore this email —
        nothing happens until the address is confirmed.
      </Text>
    </QuiboEmailLayout>
  );
}
```

> The paste-me line is written `{"{{ .ConfirmationURL }}"}` — a JSX string expression. Writing the braces bare would make React try to interpret them as an expression.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run emails/templates.test.tsx`
Expected: PASS, including the five shared-contract runs.

- [ ] **Step 5: Eyeball it**

Run: `npx react-email dev`

Open the confirmation template in the browser it starts. Check the logo loads, the amber button renders, and the pasted URL wraps inside the card rather than overflowing it. Stop the server when done.

- [ ] **Step 6: Typecheck, lint and commit**

```bash
npm run typecheck
npm run lint
npm test
git add emails/confirmation.tsx emails/templates.test.tsx
git commit -m "feat(emails): add the branded signup confirmation template"
```

---

### Task 3: Wire it into the render and push scripts, and the docs

Three files each enumerate the four templates by name, and a fourth documents them. All four need the fifth added, including the log strings — a stale log here is how someone later concludes the confirmation template was never pushed.

**Files:**
- Modify: `scripts/render-emails.tsx` (imports and the `templates` array)
- Modify: `scripts/push-email-templates.mjs` (the `payload` object, the `DRY_RUN` log, the success log, and the header comment)
- Modify: `docs/deployment.md:177-183` (the "Auth email templates (branded)" section)
- Create (generated, committed): `supabase/email-templates/confirmation.html`

**Interfaces:**
- Consumes: `Confirmation` from `emails/confirmation.tsx` (Task 2).
- Produces: `supabase/email-templates/confirmation.html` on disk, and the push payload keys `mailer_subjects_confirmation` and `mailer_templates_confirmation_content`.

- [ ] **Step 1: Add to the render script**

In `scripts/render-emails.tsx`, add the import next to the other four (they are alphabetical):

```tsx
import Confirmation from "../emails/confirmation";
```

and add to the `templates` array, first — it is the highest-volume email:

```tsx
  { name: "confirmation", element: <Confirmation /> },
```

- [ ] **Step 2: Render, and verify the output**

```bash
npm run render:emails
```

Expected: five `✓` lines, including `✓ supabase/email-templates/confirmation.html`.

Now verify the generated file, and that the other four still did not move:

```bash
grep -c "{{ .ConfirmationURL }}" supabase/email-templates/confirmation.html
# The renderer pretty-prints, so the footer wraps across lines and a line-oriented
# grep cannot see it. Normalise whitespace before checking that phrase.
python3 -c "import re,sys; t=re.sub(r'\s+',' ',open('supabase/email-templates/confirmation.html').read()); print('used to sign up for Quibo' in t)"
git diff --exit-code supabase/email-templates/magic-link.html \
  supabase/email-templates/invite.html \
  supabase/email-templates/email-change.html \
  supabase/email-templates/reauthentication.html
```

Expected: `2` (button href plus the visible paste-me line), then `True`, then an exit code of 0 with no diff output.

- [ ] **Step 3: Add to the push script**

In `scripts/push-email-templates.mjs`, add two lines to `payload`, at the top of the object:

```js
    mailer_subjects_confirmation:
      "Confirm your email to finish signing up to Quibo",
    mailer_templates_confirmation_content: readTemplate("confirmation"),
```

Update the header comment on line 4, which currently reads `* Push the branded auth email templates (magic link, invite, email change,`:

```js
 * Push the branded auth email templates (signup confirmation, magic link, invite,
 * email change, reauthentication) to a Supabase project
```

Update the `DRY_RUN` log string:

```js
      `DRY_RUN=1 — would PATCH ${envName} (${projectRef}) with confirmation + magic_link + invite + email_change + reauthentication templates. Not writing.`,
```

Update the success log string:

```js
    `  ✓ pushed confirmation + magic_link + invite + email_change + reauthentication templates to ${envName} (${projectRef})`,
```

- [ ] **Step 4: Verify the push script without writing anything**

```bash
DRY_RUN=1 npm run push:email-templates -- --test
```

Expected: the dry-run line naming all five templates, and **no network write**. If it exits complaining about `SUPABASE_ACCESS_TOKEN`, that check runs before the dry-run branch — export a dummy value (`SUPABASE_ACCESS_TOKEN=dryrun`) to get past it, since `DRY_RUN=1` returns before the token is used.

- [ ] **Step 5: Update the deployment doc**

In `docs/deployment.md`, the "Auth email templates (branded)" section opens:

> The admin dashboard's auth emails (magic link, invite, email change,
> reauthentication) are branded HTML authored with react-email in [emails/](../emails/).

Replace that sentence with:

> The auth emails (signup confirmation, magic link, invite, email change,
> reauthentication) are branded HTML authored with react-email in [emails/](../emails/).

> The words "admin dashboard's" have to go: the signup confirmation is customer-facing, sent to every self-serve subbie. Leaving it would describe this set as internal-only.

- [ ] **Step 6: Lint and commit**

```bash
npm run typecheck
npm test
npm run lint
git add scripts/render-emails.tsx scripts/push-email-templates.mjs \
  supabase/email-templates/confirmation.html docs/deployment.md
git commit -m "feat(emails): push the signup confirmation template to Supabase auth config"
```

---

### Task 4: Ship it

Not a code task — a release checklist. It changes Supabase config in two projects, so it is deliberately staged, and staging is verified with a real inbox before production. **Do not batch these steps.**

**Files:** none.

**Interfaces:**
- Consumes: everything from Tasks 1–3, merged to `develop`.

- [ ] **Step 1: Open the PR and get it merged**

Use `/commit-push-pr`, which runs the pre-PR checks and refuses to open the PR if they fail. PR title must be a Conventional Commit — it becomes the squashed commit:

```
feat(emails): brand the signup confirmation email
```

- [ ] **Step 2: Push to staging**

Requires `SUPABASE_ACCESS_TOKEN` (a Supabase PAT) in `.dev.vars` or the environment.

```bash
npm run push:email-templates -- --test
```

Expected: `✓ pushed confirmation + magic_link + ... to test (jrfyfzmvrepjnlefimwm)`.

- [ ] **Step 3: Sign up on staging with a real address and read the email**

Go to the staging `/signup` and register an address you can actually open. Then confirm, in the received message:

- the subject is "Confirm your email to finish signing up to Quibo", not "Confirm your email address";
- the Quibo logo renders (it is fetched from production at open time);
- the button works and completes signup;
- the pasted URL is visible, wraps inside the card, and matches the button's destination;
- the footer says the address was used to sign up, **not** that a sign-in was requested.

If the logo is missing, check `https://quibo.co.uk/brandmark-email.png?v=3` is live before touching anything else.

- [ ] **Step 4: Push to production**

Only after Step 3 passes on a real inbox.

```bash
npm run push:email-templates -- --live
```

Expected: `✓ pushed confirmation + magic_link + ... to live (symmsokstcriudmhjdna)`.

- [ ] **Step 5: Verify production and record the result**

Sign up on production with a real address. Then, for the deliverability question this task exists to answer, send one to an **Outlook/Hotmail** address and read the raw headers for `X-MS-Exchange-Organization-SCL`.

Record the value in the Things task (`6ZZ98ivZHDtcxjSKJX2zZa`) against the **5** measured on 17 Aug. Expect an improvement, **not necessarily a pass** — the missing `text/plain` part is the other half of the signature and is Stage 2's job. A still-junked email is not a failure of this work; it is the measurement that justifies Stage 2.

- [ ] **Step 6: Close the loop**

Mark the Things task complete, noting the before/after SCL and that Stage 2 (the Send Email Hook) carries the remaining `text/plain` half.

---

## Notes for the executor

- **This changes no Worker code.** The templates live in Supabase config, so nothing here needs a deploy, a `wrangler` command, or `npm run preview`.
- **The push is a full overwrite** of the five template fields and is idempotent — re-running it is safe.
- **If the confirmation email needs a later copy change**, the sequence is always: edit `emails/confirmation.tsx` → `npm run render:emails` → commit the regenerated HTML → `push:email-templates -- --test` → verify → `-- --live`. Skipping the render step pushes stale HTML with no warning.
- **Do not "fix" the four existing templates' text-to-link ratios** while you are in here. That is explicitly out of scope (spec §7) and would churn four committed HTML files that Task 1 Step 5 exists to keep still.
