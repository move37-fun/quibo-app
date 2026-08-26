# Capturing a WhatsApp opt-in, and honouring a "no"

**Date:** 2026-08-25
**Status:** superseded 2026-08-26 for the capture design — see the dated addendum at the
foot of this document. The enforcement half below (three-state rule, send-path gate)
still describes the shipped code unchanged.
**Task:** Things — "Wire the productised WhatsApp opt-in at signup" (`FPeob341aUKUBmuzQk8uhP`, project: Self-filing engine, due 2026-08-26)

## The problem, restated correctly

The task says: capture a WhatsApp opt-in "in the productised self-serve signup form", and
warns that the Google path must not "silently skip the question the magic-link path asks".
Both halves rest on a premise that the shipped code does not support.

**The signup form has no mobile number.** [app/signup/page.tsx](../../../app/signup/page.tsx)
and [components/auth/SignupForm.tsx](../../../components/auth/SignupForm.tsx) collect one
field — an email address — and call `signInWithOtp` with `shouldCreateUser: true`. They
write no `leads` row at all: an auth user is provisioned, `handle_new_user` creates a
`profiles` row, and `/dashboard` then binds that session to a case by matching the
**verified session email** against `leads` via `findAdoptableCases`. There is nowhere on
that surface for a WhatsApp opt-in to mean anything, because we would be recording consent
to message a number we do not hold.

**So the Google warning dissolves — but not reassuringly.** The task feared an asymmetry
between the two auth paths. There is none: neither path collects a mobile, so the
magic-link path asks nothing either. The concern was not that Google would skip a
question, it was that no auth path has a question to ask.

**The surface that actually collects a mobile** is the calculator's capture step —
[components/calculator/steps/CaptureStep.tsx](../../../components/calculator/steps/CaptureStep.tsx)
→ `POST` [app/api/leads/route.ts](../../../app/api/leads/route.ts) → `leads.mobile`. That is
the productised self-serve moment the task is really about, and it is where this design puts
the opt-in.

**The task's reassurance about the existing cohort is not evidenced.** It states that
"First-20 messaging is already on a valid consent basis (opt-in captured on the FB lead
form)". Checked against quibo-live on 2026-08-25: the single `lead_import_batches` row
(`Quibo_UK_First20_Leads`, 28 rows, imported 2026-07-28) has `consent_statement = NULL` and
`consent_statement_source = 'not_captured'`. The wording those 28 people were shown is not
recoverable, so we cannot demonstrate that they opted into WhatsApp specifically, or into
anything verbatim. This does not make messaging them unlawful and this design does not
change their treatment — but the claim must not be leaned on when choosing the enforcement
rule, which is exactly where it would otherwise have been load-bearing.

**Two further facts that shape the design.**

*WhatsApp is absent from our consent wording, and that absence is already doing work.*
`WEB_CONSENT_STATEMENT` ([config/consent-statements.ts](../../../config/consent-statements.ts))
says "by phone, text or email". [lib/whatsapp/templates.ts](../../../lib/whatsapp/templates.ts)
rule 3 excludes every MARKETING template default-closed and says why: "WEB_CONSENT_STATEMENT
does not name WhatsApp at all (it says 'phone, text or email')… Widen this only alongside the
consent wording."

*The send path enforces nothing about consent.*
[app/api/admin/whatsapp/send/route.ts](../../../app/api/admin/whatsapp/send/route.ts) guards
admin authentication, the 24-hour free-form window, and approved-template status. It does not
consult any consent state. An opt-in column added without an enforcement point would be
decoration, so this design adds both together.

## Live state at design time

Read from quibo-live 2026-08-25 (read-only):

| Cohort | Consent method | Rows |
| --- | --- | --- |
| `first-20-free` | `meta_lead_form` | 28 |
| `internal` | `web_form` | 5 |

33 leads, **zero** `first-20` — no self-serve lead has ever arrived. (The `internal` count is
5, not the 3 recorded in CLAUDE.md: #397 labelled the two 21 Aug rehearsal leads internal.)
All 33 mobiles happen to be `+`-shaped because they are imports and staff rows; `CaptureStep`'s
validator accepts `07…` and separators, so a real self-serve lead will store whatever the
subbie typed. Phone matching must normalise.

**The timing window is open and will close.** The task argues for capturing the opt-in at the
point of signup the first time, because bolting it on later means "either a second consent
event for existing accounts or a backfill nobody can evidence". With zero self-serve leads,
that window is still genuinely open — and it shuts the moment the first `first-20` lead
arrives.

## Decisions taken

1. **The opt-in lives on the calculator capture step only.** Account signup stays untouched:
   it has no number to consent about.
2. **Three-state enforcement — refuse only an explicit "no".** `NULL` (never asked) behaves
   exactly as today, so nothing breaks for the 33 legacy rows; a recorded `false` is binding.

## What is captured, and the wording

A second, independent checkbox on `CaptureStep`, below the existing consent box, unticked by
default. It is **never a condition of submitting**: `consent !== true` remains a 400, while
`whatsappOptIn: false` is a perfectly valid capture. Bundling an optional channel preference
into the consent required to proceed is the thing UK GDPR Art. 7(4) is unhappy about, and it
would also make a "no" indistinguishable from abandonment.

New export in `config/consent-statements.ts`, following the established
`web-<YYYY-MM>-<label>` convention:

```ts
export const WHATSAPP_OPT_IN_STATEMENT: ConsentStatement = {
  version: "web-whatsapp-2026-08-interim",
  text:
    "Message me on WhatsApp about my claim, using the mobile number above. " +
    "This is optional — leave it unticked and we'll stick to phone, text and email.",
};
```

Carries a `TODO(consent-copy)` marker like its sibling. This is regulated copy and wants
Aaron's eye, but it is not a blocker: `WEB_CONSENT_STATEMENT` shipped on exactly this footing
(interim, versioned, sign-off outstanding), and a version id means a later rewrite cannot
retroactively change what an earlier opt-in meant.

## Storage

One idempotent migration adding two nullable columns to `leads`:

| Column | Type | Meaning |
| --- | --- | --- |
| `whatsapp_opt_in` | `boolean` | `NULL` never asked · `true` opted in · `false` declined |
| `whatsapp_opt_in_statement_version` | `text` | which wording they were shown |

**Nullable is the point.** "Never asked" must stay expressible — for the 33 existing rows and
for any future import — and must stay distinguishable from "declined". A `NOT NULL DEFAULT
false` would silently convert 33 people who were never asked into 33 people who said no,
which is a false record in the direction that looks responsible.

**No separate timestamp.** The opt-in rides the same form submission as `consent_at`, so a
`whatsapp_opt_in_at` would be the same value copied, one careless update away from disagreeing
with it. The column comment states this, so a later reader does not read the absence as an
oversight.

**The version is recorded even for a `false`.** Proving what someone was shown when they
declined is the same Art. 7(1) problem as proving it when they agreed.

`Lead` ([lib/leads/store.ts](../../../lib/leads/store.ts)) gains:

```ts
whatsappOptIn?: boolean;
whatsappOptInStatementVersion?: string;
```

**Optional, not required like `taxYear`.** A required field would be right if every writer had
an answer, but the cohort importer does not and never will.

In `app/api/leads/route.ts` the boolean **is** read from the request body — it is the subbie's
own answer, and the client is the only thing that knows it. The **statement version is
server-determined** from config, never from the body, exactly as `consentStatementVersion` and
`consentMethod` already are: a caller must not be able to assert which wording it showed. An
absent field becomes `undefined`, never `false` — coercing silence into a refusal would
manufacture the same false record the nullable column exists to avoid.

## Enforcement

A pure module, `lib/whatsapp/opt-in.ts`, so the rule is unit-testable away from the route and
away from Supabase. Given a resolved lead row it returns allow or refuse with a reason.

The route resolves the lead by matching **either** `leadId` **or** the normalised phone
(`normalizeE164` from [lib/admin/phone.ts](../../../lib/admin/phone.ts) against `leads.mobile`
— reusing the pattern already proven at
[app/api/twilio/incoming/route.ts:93](../../../app/api/twilio/incoming/route.ts) rather than
inventing a second one), collecting **every** row either key matches, and a decline on **any**
matched row wins. This is not the "prefer `leadId`, fall back to the number" rule the design
originally specified: during implementation that version proved to be a live bypass — a stale,
deleted, or duplicate `leadId` that matched no row returned "no record" (allow) even when a
DIFFERENT row for the same phone number was on file as declined — and commit `db80323` closed
it by matching both keys and letting the decline win. See
[app/api/admin/whatsapp/send/route.ts](../../../app/api/admin/whatsapp/send/route.ts)'s
`whatsAppOptInFor` for the rule as shipped.

```
opt_in IS NULL    -> allow  (legacy, never asked)
opt_in IS TRUE    -> allow
opt_in IS FALSE   -> 403 whatsapp_opt_in_declined + audit outcome 'denied'
lead not resolved -> allow (cannot refuse on an absence of record)
```

Live impact on deploy: **zero sends blocked**, since all 33 rows are `NULL`.

The refusal is audited the way the 24-hour window refusal already is — `action:
"message_sent"`, `outcome: "denied"`, a `reason` in metadata — because a message that was not
sent is exactly what someone will later want to find.

**Scoped to `channel === "whatsapp"` only.** Declining WhatsApp must not revoke SMS: the base
consent statement already covers "phone, text or email", so blocking texts on the strength of
a WhatsApp answer would withdraw a consent the subbie never withdrew. This asymmetry is
deliberate and belongs in a comment at the check.

**An unresolved lead allows the send.** We cannot refuse on the basis of a record we failed to
find; a lookup miss is our problem, not evidence of a refusal. Refusing on a miss would also
make the admin inbox unusable for any thread whose number does not match a lead row.

## Surfaces

`app/admin/leads/[id]/page.tsx` shows the opt-in state alongside the existing consent fields.
Without it the refusal arrives as a surprise 403 after an operator has composed a message,
and the operator has no way to see why.

## Testing

TDD, per the repo rules — tests first, and note that the PostToolUse quality hook typechecks
every edit, so a red state is observed through the hook's own failure rather than by sitting
in it.

- `lib/whatsapp/opt-in.test.ts` — the three states, plus the unresolved-lead case.
- `app/api/admin/whatsapp/send/route.test.ts` — refusal on `false` with the audit row asserted;
  allow on `NULL` and `true`; the SMS carve-out (a `false` lead can still be texted); lead
  resolution by `leadId` and by normalised number.
- `components/calculator/steps/CaptureStep.test.tsx` — unticked submits successfully and sends
  `false`; ticked sends `true`; the existing consent box remains independently required.
- `app/api/leads/route` coverage — the version is stamped from config and a body-supplied
  version is ignored; an absent field stays `undefined` rather than becoming `false`.

Then `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, and `npm run preview`
(server code and bindings change, so the Worker bundle wants validating).

## Docs to update

- `CLAUDE.md` — the Lead Capture section, noting the new columns and that the send path now has
  a consent gate.
- `.claude/rules/lead-capture.md` — the capture payload and the new provenance fields.
- `app/cookie-policy/page.tsx` — **not** affected: these are not cookies. Named here only so
  the next reader does not go looking.
- `app/privacy/page.tsx` — check whether the channel list needs WhatsApp named; Twilio is
  already declared as a sub-processor for "Sending you SMS and WhatsApp messages"
  ([config/subprocessors.ts](../../../config/subprocessors.ts)), so this is a wording check
  rather than a new disclosure.

## Out of scope

Named explicitly so none of these looks handled.

- **MARKETING templates stay excluded.** `templates.ts` rule 3 invites widening "alongside the
  consent wording", and this design does change that wording — but the two
  `first20_refund_followup` templates target the legacy cohort, who will be `NULL` rather than
  `true`. Widening buys nothing today and needs its own sign-off.
- **No STOP/opt-out handling.** There is none in the inbound webhook today (`grep` for
  STOP/unsubscribe across `lib/whatsapp/` returns nothing relevant). This is a real gap under
  WhatsApp Business Policy and PECR, and an opt-in makes it sharper: we would be recording a
  yes with no honoured route to a later no. **File as its own Things task.**
- **Consent withdrawal and erasure** remain unbuilt, as
  [docs/consent-withdrawal.md](../../../docs/consent-withdrawal.md) and
  [lib/privacy/erasure-map.ts](../../../lib/privacy/erasure-map.ts) already record.
- **`/signup` untouched.**
- **No backfill.** The 33 legacy rows stay `NULL`. That is the honest record, and inventing a
  value for them is precisely what the task warned against.

## 2026-08-26 addendum — WhatsApp folded into the main consent statement

**This supersedes the capture design above — the separate checkbox, `WHATSAPP_OPT_IN_STATEMENT`,
and the wording-version columns are all removed.** The reasoning above (why a separate record
existed, why three states, why the send path needed its own gate) is kept rather than deleted:
it is what the enforcement half of this document still describes correctly, and it is the
context that makes the change below intelligible rather than arbitrary.

**Why.** Gabriel asked whether we could force leads to tick the WhatsApp box — i.e. make it a
condition of submitting the capture form, the same way the marketing consent already is. We
can't: under UK GDPR Art. 7(4), consent that is a condition of getting the service is not
freely given, and Recital 32 rules out a pre-ticked box as consent at all. Either would fill
`whatsapp_opt_in` with `true` values that mean nothing — and on rows that, once captured,
cannot be repaired later (there is no re-consent flow).

**The legitimate route to the same outcome.** The two `false` findings above were about
*forcing* an answer, not about whether WhatsApp could be part of the required consent at all.
`WEB_CONSENT_STATEMENT` already asks the subbie to agree to being contacted "by phone, text or
email" about the service they came here for — that is not itself objectionable bundling,
because being contacted about your own claim *is* the service. WhatsApp is simply a fourth
channel for the same purpose. Naming it in that sentence, rather than carving it out into an
optional second checkbox, is not the Art. 7(4) problem the task originally avoided: nothing
about the required consent widens beyond "the ways we may reach you about the thing you asked
for", and there is no separate, unrelated purpose being bundled in.

**What changes, concretely:**
- The separate checkbox and `WHATSAPP_OPT_IN_STATEMENT` are deleted. One checkbox remains: the
  existing required consent, reworded to name WhatsApp (`WEB_CONSENT_STATEMENT`, version bumped
  to `web-2026-08-whatsapp`).
- `leads.whatsapp_opt_in` stops being a capture-time *answer* and becomes the live *permission
  state*: `true` for every new web capture (the statement they agreed to names the channel),
  `NULL` for imports and every pre-existing row (never asked under this statement), `false`
  only via a future STOP or staff action.
- `whatsapp_opt_in_statement_version` (and the matching migration column/comment) is dropped —
  the wording version doing that job is now `consentStatementVersion`, already recorded.
- The send guard (`lib/whatsapp/opt-in.ts`, `POST /api/admin/whatsapp/send`) is **unchanged**.
  Its three-state rule (`null`/`undefined` allow, `true` allows, `false` refuses) already
  behaves correctly under the new model — it never needed to know *why* a lead is `true` or
  `null`, only whether either is `false`.

**A defect this also fixes.** Under the old design an unticked optional box recorded `false` —
*declined, permanently* — which could not distinguish "I don't want WhatsApp" from "I didn't
read that second line". Under the new model there is no second line to miss: the only way to
reach `whatsappOptIn: true` is to tick the one consent box that already gates submission, so
`false` is reserved for an actual future withdrawal rather than being manufactured out of
inattention on day one.

See [task-5-brief.md](../../../.superpowers/sdd/2026-08-25-whatsapp-opt-in/task-5-brief.md) for
the implementation brief this addendum accompanies.
