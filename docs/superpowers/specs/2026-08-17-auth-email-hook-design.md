# Branding the signup confirmation email, and taking auth mail off Supabase's mailer — design

Fixes the gap recorded in Things `6ZZ98ivZHDtcxjSKJX2zZa`, found on 17 Aug 2026
while proving the magic-link front door delivers for ten at once
(`UbuTmXVgqD3kSqr9uGEzz1`).

**The gap.** A brand-new customer gets Supabase's *default* template — subject
"Confirm your email address", body "Follow the link below to confirm this email
address and finish signing up". An existing user gets the branded "Your Quibo
sign-in link". So the single email every subbie the ads bring in ever receives
is the only one we never branded.

**Why it exists.** [scripts/push-email-templates.mjs](../../../scripts/push-email-templates.mjs)
pushes exactly four templates — `magic_link`, `invite`, `email_change`,
`reauthentication` — and [emails/](../../../emails/) holds exactly those four
sources. Nothing sets `mailer_subjects_confirmation` /
`mailer_templates_confirmation_content`. That set was written when accounts came
only from a staff invite, so "confirm your signup" was an email nobody could
receive. Self-serve [app/signup/page.tsx](../../../app/signup/page.tsx) shipped
14 Aug 2026 and started using the one template we never wrote.

It is **a build, not a re-push**: running `npm run push:email-templates` today
changes nothing here, because there is no confirmation source to push.

It pairs with the SendGrid link-branding task, and both want to be done before
the Facebook batch (`UnqvrYCqjHQAJsSjacxXQD`, go/no-go item 2).

> **Superseded 18 Aug 2026 — neither is a blocker for that batch any more.** Stage 1
> shipped (PR #326), and the deliverability problem behind go/no-go item 2 was closed
> by **disabling SendGrid click/open tracking**, which took Outlook from `SCL 5` to
> `SCL 1`. The link-branding task was closed as **not needed** rather than done, and
> Stage 2 (§4) is deprioritized to optional. Auth mail reaching the inbox is the thing
> item 2 actually wanted, and it does.

---

## 1. The task's step 2 is not reachable, and that is why this doc exists

The task lists six steps. Step 2 says: *"Make sure it emits a real text/plain
alternative, not HTML only. That is the specific defect Outlook scored, so do
not skip it."*

**No change to a react-email template can do that.** Supabase composes the MIME
itself, and it composes exactly one part. From `supabase/auth`,
`internal/mailer/mailmeclient/mailmeclient.go`:

```go
func (m *Client) Mail(
	ctx context.Context,
	to string,
	subject string,
	body string,
	headers map[string][]string,
	typ string,
) error {
	mail := gomail.NewMessage()
	mail.SetHeader("From", m.From)
	mail.SetHeader("To", to)
	mail.SetHeader("Subject", subject)
	...
	mail.SetBody("text/html", body)
```

One `body string`, set as `text/html`. No `AddAlternative`, anywhere in the
file. The Management API matches: each template is a single
`mailer_templates_*_content` HTML field, with no plaintext sibling.

So this is not specific to the confirmation email. **Every Quibo auth email is
structurally HTML-only today** — magic link, invite, email change and
reauthentication included. The text part never leaves our repo, because the
repo never composes the message.

The only way to get a `multipart/alternative` is to stop letting Supabase send,
which is a materially larger build than a fifth template. Hence the two stages
below.

## 2. What we are actually fixing, in two independent halves

Measured on 17 Aug: the confirmation email is HTML-only, **1368 bytes carrying
just 123 characters of visible text, and exactly one link**. Outlook junked it
on content (`X-MS-Exchange-Organization-SCL: 5`) despite SPF, DKIM, DMARC *and*
compauth all passing.

That signature has two halves, and they are fixable independently:

| Half | Fixable in a template? | Stage |
| --- | --- | --- |
| No `text/plain` part | **No** — Supabase composes the MIME (§1) | 2 |
| 123 chars of text wrapped around a single redirect link | **Yes** — it is our copy | 1 |

Stage 1 is not a consolation prize. A thin stub around one link is a phishing
shape on its own, and the copy is entirely ours to change.

## 3. Stage 1 — the branded confirmation template (ships first)

### 3.1 `emails/confirmation.tsx`

A new source alongside the four. Copy is **reworded for a first-time reader**,
not ported from magic-link, whose *"Follow the link below to sign in. It expires
shortly and can only be used once."* assumes an account that already exists.
This reader has never seen Quibo.

The template keeps the `{{ .ConfirmationURL }}` literal, which react-email
leaves untouched and Supabase substitutes server-side — the same contract the
other four rely on.

### 3.2 The shared footer currently lies to this reader

[emails/components/QuiboEmailLayout.tsx](../../../emails/components/QuiboEmailLayout.tsx)
hardcodes, for every template:

> You received this because a sign-in was requested for your Quibo account.

For someone who has just signed up there is no "your Quibo account" yet, and no
sign-in was requested. `QuiboEmailLayout` gains an optional `footerNote` prop
**defaulting to the current string**, so the four existing templates render
byte-identically and their committed HTML does not churn. Confirmation passes a
signup-appropriate line.

### 3.3 Fattening the copy — the reachable half of the SCL fix

Confirmation carries real body copy rather than one sentence:

- one line on what Quibo is (CIS tax refunds for UK subcontractors),
- what happens after they confirm,
- the expiry,
- **a "if the button doesn't work, paste this into your browser" line rendering
  the URL as visible text.**

That last item does double duty: it lifts the text-to-link ratio, and it gives
the message a second, textual reference to its own destination — the absence of
which is part of what thin-stub scoring keys on.

This is a **copy change to one new template**. It does not touch the four
existing ones, whose text-to-link ratios are a separate question and out of
scope here.

### 3.4 Wiring

Three files, each already enumerating the four templates:

- [scripts/render-emails.tsx](../../../scripts/render-emails.tsx) — add to the
  `templates` array → `supabase/email-templates/confirmation.html`.
- [scripts/push-email-templates.mjs](../../../scripts/push-email-templates.mjs)
  — add `mailer_subjects_confirmation` +
  `mailer_templates_confirmation_content` to `payload`, **and update the two log
  strings** (the `DRY_RUN` line and the success line) that spell out
  "magic_link + invite + email_change + reauthentication". A stale log here is
  how someone later concludes the confirmation template was never pushed.
- [emails/templates.test.tsx](../../../emails/templates.test.tsx) — add a fifth
  entry to the `templates` array, which inherits the whole existing contract
  (placeholder survives, brand amber + hosted logo present, forbidden green
  absent, self-contained doc within 600px) for free.

### 3.5 Ship sequence

`npm run render:emails` → `npm run push:email-templates -- --test` → **sign up
on staging with a real address and read the email** → `-- --live`. Test first,
as the script's own header says.

## 4. Stage 2 — the Send Email Hook (default-closed)

> **⏸ OPTIONAL — DEPRIORITIZED 18 Aug 2026. Stage 1 shipped and closed the problem.**
>
> Everything in this section is still technically correct; what changed is the
> reason for building it. Outlook's `SCL 5` junking was caused by **SendGrid
> click/open tracking** rewriting every auth link to the shared
> `u111324503.ct.sendgrid.net` redirector. Turning that off moved the score to
> **SCL 1 (Inbox)** with no code and no DNS.
>
> So the `text/plain` argument below is now a tidiness argument, not a
> deliverability one: §1's finding (a template physically cannot add the part)
> still holds, but nothing observed is attributable to the part being absent —
> and the one experiment aimed at the content theory was negative (PR #326 grew
> the visible body 7.4× and the score did not move).
>
> Weigh that against §4.2's cost: the hook is on the critical path of every
> sign-in, with 5s × 3 attempts before it **fails the auth request**, and it
> cannot be enabled per template. See the plan's status banner for the full
> evidence trail.

Supabase's Send Email Hook hands the whole send to us: Supabase POSTs the user
and the token to an endpoint we own, and sends nothing itself. That is what
makes a `text/plain` part possible, because we compose the message.

### 4.1 The gate

`config/auth-email-hook.ts` → `AUTH_EMAIL_HOOK_ENABLED`, env-driven via
`readEnv`, **unset ⇒ false**, following the pattern in
[config/paper-post.ts](../../../config/paper-post.ts) and
[config/billing.ts](../../../config/billing.ts): a per-environment var, so "on
for staging" and "on for production" stay separate decisions.

### 4.2 The endpoint

`app/api/auth/send-email/route.ts`, POST only.

- **404 when the flag is off**, so the route effectively does not exist —
  matching how `/api/admin/*` behaves under `ADMIN_DASHBOARD_ENABLED`.
- **Verify the Standard Webhooks signature before parsing the body.** Supabase
  signs with a symmetric secret in `v1,whsec_<base64>` form, read from
  `AUTH_EMAIL_HOOK_SECRET`. A missing or unparseable secret is a **503 and never
  a send** — fail-closed, like the three audit-gated admin routes.
- It sits **outside** the [middleware.ts](../../../middleware.ts) matcher, which
  is `/admin/:path*`, `/login`, `/signup`, `/dashboard/:path*`,
  `/api/admin/:path*` (lines 70–76). That is correct and deliberate: Supabase
  calls this route server-to-server with no session cookie, and the signature is
  the only thing that authenticates it.

  *(Note: CLAUDE.md's Admin Dashboard section lists that matcher without
  `/signup`. The file is stale; the code is the four-plus-one above.)*

### 4.3 Templates become dual-render, from one source

Under the hook there is no `{{ .ConfirmationURL }}` — Supabase does no
substitution, so **we** build the URL from `email_data.token_hash`,
`email_action_type`, `redirect_to` and `site_url`.

Rather than fork the templates, each component takes the URL as a prop:

- the **Supabase-fallback** render passes the literal string
  `"{{ .ConfirmationURL }}"`, producing exactly today's committed HTML;
- the **hook** render passes a real URL.

One component, two outputs. The existing `templates.test.tsx` contract survives
verbatim (it renders with the literal), Stage 1's committed HTML keeps working
as the rollback layer, and there is no second copy of the markup to drift.

### 4.4 Subject lines need one source of truth

Subjects currently live as string literals in the push script's `payload`. Under
the hook, **we** set the subject too, so a second copy appears — and the symptom
of drift is a subject line that changes depending on whether the hook happens to
be on, which is close to invisible in review.

They move to `emails/subjects.ts`, read by both senders. The push script becomes
`.mts` so it can import it; `tsx` is already how `render-emails.tsx`,
`import:lead-cohort` and the `probe:*` scripts run.

One wrinkle: `mailer_subjects_reauthentication` contains `{{ .Token }}`, which
Supabase substitutes **into the subject**. Nothing substitutes it on the hook
path, so the hook does that replacement itself.

### 4.5 The plaintext part

`@react-email/render` 2.1.0 — already a dependency — supports
`render(element, { plainText: true })` and exports `toPlainText`, with a
dedicated `dist/edge/` build, so it runs on workerd.

`lib/email/sendgrid.ts` POSTs `/v3/mail/send` with both parts:

```
content: [
  { type: "text/plain", value: <plaintext render> },
  { type: "text/html",  value: <html render> },
]
```

**Order is load-bearing.** Per RFC 2046, the *last* part of a
`multipart/alternative` is the preferred one; reversing these hides the branded
HTML from every client that honours the spec. SendGrid preserves array order.

### 4.6 Provider

SendGrid's v3 HTTP API, via a new `SENDGRID_API_KEY` Worker secret declared in
[lib/env.ts](../../../lib/env.ts) `AppEnv`.

Cloudflare Workers cannot practically open an SMTP connection, so HTTP is
forced. SendGrid specifically, because it is **already relaying Quibo's auth
mail**: quibo.co.uk is SPF/DKIM/DMARC-authenticated there and passing, so there
is no new domain warm-up, no new vendor relationship, and the paired
link-branding task stays on the same provider.

> Set the secret **in a real terminal**. `wrangler secret put` with no TTY reads
> stdin and will happily upload an empty string while printing success — see
> CLAUDE.md's corrections list.

### 4.7 Sub-processor disclosure — smaller than it looks

[config/subprocessors.ts](../../../config/subprocessors.ts) lists Supabase,
Cloudflare, Twilio and Anthropic as `active`; Plaid and Stripe as `planned`.
SendGrid appears nowhere.

**SendGrid is Twilio-owned**, and `Twilio Inc.` is already an active entry. Its
`purpose` — currently *"Sending you SMS and WhatsApp messages"* — needs widening
to cover email. That is an edit to one string, not a new vendor, DPA or
privacy-page section.

**CI will not catch it if we forget.**
[test/subprocessors-gate.test.ts](../../../test/subprocessors-gate.test.ts) is
Anthropic-specific: `anthropicTransportExists()` scans for `fetch(` under
`lib/statement-parse/` (or an app-layer import of it) and forces *that one
entry* to `active`. It asserts nothing about `purpose` strings and has no
generic rule for a new transport, so widening Twilio's purpose — or failing to —
passes unaided.

The consistent move is therefore to **add a mirror rule** for the email
transport, written the same way: if `lib/email/` contains a `fetch(` (or an app
route imports it), the Twilio entry must disclose email. Without it, this
disclosure has no mechanism behind it and rots the moment someone forgets — the
exact failure the Anthropic rule exists to prevent.

Worth naming plainly: SendGrid processes customer email addresses **today**, as
Supabase's configured SMTP relay. The disclosure is arguably already owed; the
hook only makes it impossible to overlook.

### 4.8 Failure posture

Send **synchronously** and return **non-200 on failure**.

GoTrue gives the hook a **5s timeout, 3 retries, 2s backoff**
(`internal/hooks/hookshttp/hookshttp.go:27-29`), then fails the auth request
with `hook_timeout_after_retry`. Those retries are the recovery mechanism for a
transient SendGrid blip, and they only work if we report failure.

The rejected alternative is returning 200 and sending via `waitUntil`. It keeps
auth unblocked, but a send failure becomes invisible: the subbie is told to
check their email and nothing was ever sent, with no error and no retry. A
failed signup they can repeat is strictly better than a silent one they cannot.

### 4.9 Rollback is two coordinated flips, not one

This is the trap most likely to bite, so it gets a mechanism rather than a note.

Turning off `AUTH_EMAIL_HOOK_ENABLED` **alone is the dangerous move**. Supabase
would keep calling a route that now 404s, and *all* auth email would stop —
including magic link, which is the admin dashboard's only sign-in method. The
flag governs whether the endpoint exists; it does not govern whether Supabase
calls it.

The real rollback is `hook_send_email_enabled: false` in Supabase's auth config,
which reverts instantly to the built-in mailer — with the Stage 1 templates
already sitting there, branded. **This is the reason Stage 1 ships first and
stays pushed permanently:** it is the floor the hook falls back to.

Both flips therefore live in **one script**, extending the existing
push-templates pattern (explicit `--test` / `--live`, `DRY_RUN=1`), setting
`hook_send_email_enabled`, `hook_send_email_uri` and `hook_send_email_secrets`
together with the env var, so the pair cannot be half-applied.

### 4.10 The hook is all-or-nothing across email types

Enabling it takes over **every** `email_action_type`, not just `signup`:
`magiclink`, `invite`, `recovery`, `email_change`, `reauthentication`, and the
`*_notification` family (`password_changed_notification`,
`identity_linked_notification`, `mfa_factor_enrolled_notification`, …). Several
have no template in `emails/` today, and `recovery` has none at all.

Two consequences:

1. Every type must be handled **before** the hook is switched on in an
   environment.
2. An unrecognised `email_action_type` must fall through to a **generic branded
   send**, never a silent drop. Dropping is indistinguishable from delivery
   failure and would lose real mail.

## 5. Testing

**Stage 1** extends the existing `describe.each` contract in
`emails/templates.test.tsx` — the fifth entry inherits all four assertions. Plus
one confirmation-specific test: the rendered footer must not claim an existing
account.

**Stage 2**, all with `fetch` mocked — no live sends in the suite:

- signature verification: valid, tampered body, missing header, wrong secret,
  unconfigured secret (503, and asserting no send was attempted);
- URL construction per `email_action_type`;
- SendGrid payload shape: both parts present, **text/plain before text/html**;
- a SendGrid failure produces a non-200 from the route (§4.8);
- an unknown `email_action_type` still sends something (§4.10).

Plus the **sub-processor mirror rule** in `test/subprocessors-gate.test.ts`
(§4.7): once an email transport exists under `lib/email/`, the Twilio entry must
disclose email. Written to fail first, against the un-widened purpose string, so
we know the rule actually bites.

**Manual gate before enabling production:** sign up on staging, inspect the
received message's MIME for `multipart/alternative` with both parts, and re-check
the Outlook SCL against the 5 measured on 17 Aug.

## 6. Risks

- **Admin sign-in gains a dependency on our Worker and on SendGrid**, inside a
  5s × 3 budget that must also absorb Worker cold start. Mitigated by §4.9's
  two-flip rollback and by Stage 1 staying pushed underneath.
- **Cold-start latency is untested against that budget.** Worth measuring on
  staging before the production flip rather than assuming.
- The hook's blast radius is all auth mail (§4.10), which is why it is
  default-closed and enabled per environment.

## 7. Out of scope

- The four existing templates' own text-to-link ratios (§3.3).
- SendGrid link branding — the paired task.
- Anything in the SMTP/DNS half of deliverability; SPF, DKIM, DMARC and compauth
  already pass, which is precisely why the content half is what is left.
- A `recovery` template as customer-facing copy; §4.10 requires only that the
  type is *handled*, and password recovery is not part of the current journey.
