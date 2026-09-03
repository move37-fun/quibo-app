# Honour a WhatsApp STOP — opt-out handling in the inbound webhook

**Date:** 2026-09-01
**Task:** Things `M4J2Rm7hRTcLWfjqxxkvWd` (Self-filing engine)
**Status:** approved for implementation

## The gap

PR #398 made Quibo record a WhatsApp permission at capture and refuse a send to anyone
who declined: `leads.whatsapp_opt_in`, enforced by `lib/whatsapp/opt-in.ts` at two send
sites. There is no route to a LATER "no". Nothing in `app/api/twilio/incoming/route.ts`
inspects the message body, and no admin control or customer surface can change a recorded
value in either direction.

The asymmetry is the problem, not the absence. We honour a refusal given at capture and
cannot honour the same refusal given a day later by the obvious means — replying STOP.
That is a WhatsApp Business Policy expectation and a PECR one.

It is also why `false` is currently unreachable: nothing but direct SQL can set it, so the
one state the guard exists to honour has never occurred.

Confirmed by reading the code on 2026-09-01, not inferred from the task note:

- `app/api/twilio/incoming/route.ts` records inbound messages and never reads `Body`
  beyond storing it.
- `lib/whatsapp/opt-in-lookup.ts` is shared by the admin composer and the unattended
  Facebook lead-form intake, and applies "a decline on ANY matched row wins". One write
  is therefore enough to stop both senders.
- No Messaging Service is in use — `lib/whatsapp/send.ts` sends against a bare `From`
  (proven 2026-08-21 by three delivered sends returning `messaging_service_sid=null`), so
  no Twilio-level opt-out intercepts anything. A STOP reaches our webhook and is swallowed.

## Decisions taken before design

Answered by Gabriel, 2026-09-01:

1. **Scope: WhatsApp only.** A STOP withdraws WhatsApp, matching the single
   `leads.whatsapp_opt_in` column and the documented scope of the existing guard ("a
   WhatsApp refusal must not block an SMS").
2. **START re-opts in.** Typing START is an unambiguous affirmative act and the
   convention people expect.
3. **The admin control ships in this PR**, rather than as a follow-up.

## Non-goals

- **A STOP arriving over SMS.** Out of scope by decision 1. The SMS send path has no
  opt-out check at all, so this is a real gap — filed separately rather than widened into
  here.
- **General consent withdrawal and erasure.** Covered by Things `FsKitu8SMCZrWFmAXQ6cBk`.
  This is narrower and channel-specific, and worth doing first because the trigger is
  already reaching our webhook today with nothing listening.
- **A customer-facing opt-out surface outside WhatsApp.**

## Approach

A pure classifier plus one impure applier, with the route staying thin. This mirrors the
shape already used on the sending side — `opt-in.ts` (pure rule) plus `opt-in-lookup.ts`
(impure resolution) — so withdrawal reads as the counterpart of permission rather than a
new idiom.

Rejected: **Twilio Messaging Service Advanced Opt-Out.** It is SMS-only and does not cover
WhatsApp; adopting it means moving every send onto a Messaging Service, which `send.ts`
deliberately avoids; and it parks the state in Twilio, where neither of our two senders
can read it. Our senders read `leads`.

Rejected: **inline in the route.** The one legally interesting rule would sit inside a
function full of signature verification and upsert plumbing, testable only over HTTP.

## Components

### 1. `lib/whatsapp/opt-out.ts` — pure

`classifyOptOutKeyword(body: string | null): "stop" | "start" | null`

Whole-message match only, after trimming and stripping surrounding punctuation,
case-insensitive. Substring matching is the trap: "don't stop chasing HMRC" must not
unsubscribe anyone, and "stop by tomorrow" is a plausible thing a subbie types.

- **STOP:** `STOP`, `STOPALL`, `UNSUBSCRIBE`, `CANCEL`, `END`, `QUIT`, `OPTOUT`,
  `OPT OUT`, `OPT-OUT`.
- **START:** `START`, `UNSTOP`.

`YES` is deliberately excluded, though Twilio's canonical START list includes it. A subbie
replying "yes" to an unrelated question would otherwise manufacture a `true` on a row that
is `null` — a consent record for a statement they never saw.

`CANCEL` and `END` are kept even though in a tax thread they might mean "cancel my claim".
Over-honouring costs one message the subbie can undo with START; under-honouring is the
unrecoverable direction. Same asymmetry `opt-in-lookup.ts` already reasons from.

### 2. `lib/whatsapp/apply-opt-out.ts` — impure

Given a Supabase client, the classified keyword, the contact E.164 and the inbound message
SID: write the state, append the event, and report what happened.

- **STOP** writes `whatsapp_opt_in = false` to EVERY lead row matching the normalised
  E.164. The webhook currently `break`s on the first match; it must collect all, because
  duplicate rows are exactly the case "decline wins on any matched row" exists for.
- **START** writes `true`, but only to rows currently `false`. A `null` row stays `null`:
  `true` means "agreed to WEB_CONSENT_STATEMENT", and typing START never showed them that
  wording. START restores; it does not invent consent.

### 3. `whatsapp_consent_events` — new append-only table

The opt-in migration already committed to this in writing: *"A future STOP/staff flow that
flips this to false will need its own append-only record anyway, not a mutable timestamp
column here."*

| Column | Notes |
| --- | --- |
| `id` | uuid pk |
| `created_at` | timestamptz not null default now() |
| `lead_id` | uuid, denormalised, NO FK — same reasoning as `admin_audit_log` |
| `contact_e164` | text not null — the number, so an unmatched STOP is still recorded |
| `previous_state` / `new_state` | boolean, both nullable — three-state, as on `leads` |
| `source` | `inbound_stop` \| `inbound_start` \| `admin` |
| `actor_email` | null when the customer did it |
| `message_sid` | the inbound message that caused it; null for an admin change |

A **unique index on `message_sid`** with `on conflict do nothing` makes Twilio's retries
idempotent. Without it a retried webhook appends a second identical consent event.

RLS enabled with no policies, and grants revoked from `anon`/`authenticated`, matching
every other table in this schema (service-role reads only).

### 4. Erasure map — `retain`

A suppression record must OUTLIVE the lead it refers to. Erasing the row while forgetting
that the person said STOP would resurrect them into messaging on the next import — the
erasure itself would cause the breach. That is an Art. 17(3)(b) legal-obligation keep, and
`lib/privacy/erasure-map.ts` has the slot for it with a mandatory rationale.

A new lead-data store not declared in that map is precisely the failure the map exists to
catch, so the entry ships in the same commit as the migration.

### 5. Honouring a STOP from a number with no lead row

`whatsAppOptInFor` returns `undefined` (allow) when nothing matches, so without this a STOP
from an unmatched number would be recorded and then ignored — the admin composer could
still message them.

The event is recorded with `lead_id = null`, and `whatsAppOptInFor` is extended so a
recorded stop with no newer start on that number also yields `false`. This GENERALISES the
rule already in that file — decline wins, whichever source says so — rather than adding a
competing one. Where both sources exist they are written in the same operation, so they
can only disagree via direct SQL, and decline-wins resolves that safely.

### 6. Acknowledgement

Free-form session send via `sendWhatsAppMessage`. Legitimate without a template because the
customer just messaged us, so the 24h window is open by definition, and one final
confirmation is accepted practice — silently absorbing a STOP is its own failure.

Recorded in `whatsapp_messages` like any other outbound, so the admin thread shows it.

Ordering and failure semantics:

- The state write and the event row happen FIRST. A failed acknowledgement never rolls
  back the opt-out.
- A failed state write returns 500 so Twilio retries; the writes are idempotent.
- The inbound message is upserted regardless, before any of this, so a STOP is always
  visible in the thread even if the rest fails.

### 7. Admin control

`PATCH /api/admin/leads/[id]/whatsapp-opt-in` — a dedicated route rather than widening the
existing lead PATCH, which routes through `lib/admin/lead-workflow.ts`. That module is
pipeline status and ownership; consent is not workflow.

It writes the same two records plus a new `whatsapp_opt_in_changed` audit action, with the
vocabulary re-comment migration the audit module's contract requires (the vocabulary is a
column comment, deliberately not a CHECK constraint).

On `/admin/leads/[id]` the read-only `OptInBadge` gains two actions. **No route back to
`null`** — "never asked" is a fact about the past, and an admin cannot un-ask.

## Testing

- `lib/whatsapp/opt-out.test.ts` — variants, casing, surrounding punctuation, and the
  negative cases that matter ("stop by tomorrow", "don't stop", "yes").
- `lib/whatsapp/apply-opt-out.test.ts` — all matching rows written, `null` left alone by
  START, retry idempotency, unmatched-number event.
- `app/api/twilio/incoming/route.test.ts` — the FIRST route test for this webhook, which
  has none today. Signature failure, a plain message, a STOP end to end, retry.
- `app/api/admin/leads/[id]/whatsapp-opt-in/route.test.ts` — gate, validation, audit row.
- Extend `lib/whatsapp/opt-in-lookup` tests for the suppression-by-number path.

## Documentation

`CLAUDE.md` (lead-capture section) and `.claude/rules/lead-capture.md` both currently say
"Still NOT built: STOP/opt-out handling". Corrected in the same commit — a doc that
understates a compliance control invites someone to build it twice.
