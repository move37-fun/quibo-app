# Consent withdrawal — the gap, and the ledger that would close it

**Status: NOT BUILT.** This is the deliberate follow-up to the consent-provenance work
(`20260729120000_lead_consent_provenance.sql`), split out rather than folded in. Nothing
here is implemented.

## The gap

[app/privacy/page.tsx](../app/privacy/page.tsx) makes two promises to every lead:

> We rely on your **consent** to send you marketing … You can withdraw that consent
> whenever you like.

and, under *Your rights*, the right to "withdraw your consent at any time" — exercised by
emailing `hello@quibo.co.uk`.

So there *is* a route: a human reads the mailbox and acts. What there is no route for is
**recording that it happened**. `leads.consent` is a single boolean with no history, and
nothing in the schema distinguishes:

- never consented,
- consented and still consents,
- consented and has since withdrawn.

Three concrete consequences:

1. **An honoured withdrawal leaves no trace.** Flipping `consent` to false (or deleting
   the row) satisfies the person but records nothing about when they asked, what they
   asked for, or who actioned it — the same demonstrability problem Art. 7(1) poses for
   the giving of consent, now for its withdrawal. `admin_audit_log` doesn't help: no admin
   route writes consent changes, because there is no such route.
2. **A withdrawal can be silently reversed by a re-import.** `scripts/import-lead-cohort.ts`
   decides skip/adopt/insert from `consent_evidence_ref` and email. If a withdrawn lead's
   row was *deleted*, a later run over the same cohort export sees no match and inserts
   them again, with `consent = true` and provenance pointing at a form they have since
   repudiated. Nothing suppresses them, because nothing knows.
3. **`consent_at` means "when consent was given" and cannot express anything else.** It has
   no room for a second event, so re-consent after withdrawal (a real case — someone
   unsubscribes, then submits the calculator months later) overwrites rather than appends.

## What would close it

Option C from the design discussion: an **append-only `consent_records` ledger** — one row
per consent *event* rather than one flag per lead.

Sketch, following the conventions of `admin_audit_log` and `lead_notes` (RLS on, no
policies, grants revoked, append-only trigger, no FK on the actor):

| Column | Purpose |
| --- | --- |
| `lead_id` | the subject |
| `event` | `given` \| `withdrawn` \| `re_given` |
| `occurred_at` | when the subject acted (not when we recorded it) |
| `recorded_at` | server clock |
| `channel` | `web_form`, `meta_lead_form`, `email`, `whatsapp`, … |
| `consent_method` / `consent_evidence_ref` / `import_batch_id` | provenance for a `given`, reusing the vocabulary already in `lib/leads/consent-method.ts` |
| `statement_version` | for a `given` through our own form |
| `actor_email` | who actioned a withdrawal received out-of-band, denormalised |
| `evidence` | e.g. the message id of the email that asked |

`leads.consent` / `consent_at` then become a **projection** of the latest event, not the
source of truth — which is exactly why this wasn't done now: it changes the live capture
write path, and the current shape (one consent per lead, no withdrawal mechanism in
product) doesn't yet need it.

Two things the ledger buys immediately:

- **Suppression.** A `withdrawn` row is a durable "do not re-add", so the import script can
  refuse to insert or adopt that person instead of resurrecting them. Worth noting the
  tension to resolve at design time: honouring erasure means holding *less* data, while
  suppression means holding *enough* to recognise them — usually a hashed email, not the
  address itself.
- **An answer to "why are we allowed to contact this person?"** at any point in time, not
  just now.

## When to build it

Trigger conditions, roughly in order:

1. The first actual withdrawal request arrives (then the ledger is retrospective work, so
   sooner is better).
2. Marketing sends move from ad-hoc to volume, making unsubscribes routine.
3. Any second cohort import happens — the resurrection path in §2 goes from theoretical to
   reachable.

Until then the honest position is the one recorded here: withdrawal is a manual, unlogged,
email-driven process, and this document is the record of that being a known state rather
than an oversight.
