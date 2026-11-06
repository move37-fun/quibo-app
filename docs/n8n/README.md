# n8n workflows

n8n Cloud workflow exports. These are **exports, not the source of truth** — the running
workflow lives in n8n Cloud, and this directory is how it gets reviewed in a PR and
rebuilt if the instance is lost. After changing the workflow in n8n, re-export it here in
the same PR as any endpoint change it depends on.

## Failure email policy

The shared error handler is exported in [email-workflow-failures.json](email-workflow-failures.json).
See [email-alert-policy.md](email-alert-policy.md) for thresholds, state, recovery, and verification.
Verify its exported policy with `node --test docs/n8n/verify-email-alert-policy.cjs`.

## `facebook-leads-workflow.json`

**This workflow already exists** on `move-37.app.n8n.cloud`, id **`VCvh0OvwyEa52rmo`** —
[open it](https://move-37.app.n8n.cloud/workflow/VCvh0OvwyEa52rmo). It was built through
the n8n MCP server on 31 Aug 2026 and this file is the export read back from the
instance, so the two match byte for byte. **It is INACTIVE and has no credentials
attached** — see below. Import this file only to rebuild it elsewhere.

It landed in the **personal** project (`Gabriel Guérin <gabriel@move37.fun>`), not the
**GABRIEL** team project where the Google Sheets, Twilio and WhatsApp credentials live.
If a credential is not selectable from the node, move the workflow into GABRIEL.

Watches the `facebook_leads` tab of the **Quibo_Leads** spreadsheet
(`1nor3E3zAzF3F6npDdx0TQQPnrLsWMApMC8mCLoxuyzw`) and POSTs each new row to
`POST /api/leads/from-lead-form`, which creates the customer account, the lead, the
90-day upload link and the audit row, then sends the WhatsApp intake template.

```
Google Sheets Trigger —      HTTP — Create        Lead        Google Sheets — Mark
Facebook Lead Row Added ─►   Quibo Lead      ─┬─► Captured? ─┬─►   Lead Captured
  (rowAdded, 1 min)          (3 tries)        │              │
                                              │              └─► Google Sheets — Mark
                                              │                    Lead For Manual Send
                                              └─► Google Sheets — Mark Lead Failed
```

Node and workflow names follow the house convention (the "n8n Naming Conventions"
note): workflows as `[Domain] — [Action] [Outcome]`, nodes as
`[Type or Service] — [Action] [Object]`, the trigger as
`[Service] Trigger — [Starting Event]`, and the IF node as a yes/no question.

⚠️ **Renaming a node does NOT rewrite the `$('Node Name')` expressions that reference
it** — not through the n8n MCP server's `renameNode`, which silently left all three
Sheets nodes matching rows on a trigger name that no longer existed. Nothing warns you;
the workflow just stops matching rows at runtime. After any rename, grep the export for
the old name before trusting it.

Go to [../n8n-lead-form-runbook.md](../n8n-lead-form-runbook.md) for the compliance
gates. This file covers only the wiring.

### 1. Sheet columns

The trigger reads these, and the names must match exactly (Meta's Lead Ads → Sheets
integration produces the first five; the `facebook_leads_first_20` tab already has
them all):

| Column | Maps to | Required |
| --- | --- | --- |
| `id` | `leadgenId` | **yes** |
| `full_name` | `name` | **yes** |
| `phone_number` | `mobile` | **yes** |
| `email` | `email` | **yes** |
| `consent_at` | `consentAt` | no |
| `campaign_name` | `campaign` | no |
| `offer` | `offer` | no; `upfront_49` or `guided_149` for paid-first ads, blank for the existing £99 pay-at-end journey |

Paid-first Facebook links require a separately approved WhatsApp template, configured as
`META_WHATSAPP_AD_PAYMENT_TEMPLATE` or `AD_PAYMENT_TEMPLATE_SID` in the target environment.
The existing document-first template has £99 pay-at-end instructions and must not be reused.
The £149 purchases appear in the guided follow-up panel on `/admin/payments`; staff must
review that panel and record their calls and messages in the lead notes.

⚠️ **`id` is the idempotency key, not a nicety.** It is stored verbatim (Meta's `l:`
prefix included) in `leads.consent_evidence_ref`, which carries a partial unique index
— that index is the only thing that stops a retry creating a second lead and sending a
**second WhatsApp to a real person**. A tab without an `id` column gets a flat
`400 leadgenId is required.`, which is the endpoint refusing to run unguarded rather
than a bug to work around.

⚠️ **`consent_at` must not reach the endpoint as a serial number.** A Google Sheets
date-typed cell is a number under the hood; `Date.parse` rejects it, and the endpoint
then falls back to "now" **silently** — a processing timestamp sitting in
`leads.consent_at` indistinguishable from a real form-submission time. The trigger is
configured against this: `dateTimeRenderOption: "FORMATTED_STRING"` makes Google render
dates as text rather than serials. **Do not change that option** — and, belt and braces,
prefer a plain-text column holding ISO-8601 (`2026-09-01T10:04:15+01:00`), which is
immune either way.

`phone_number` may keep Meta's `p:` prefix (`p:+447831198019`) — `normalizeE164`
parses it correctly, so it needs no cleaning.

⚠️ **A leading `+` in a hand-typed `phone_number` cell is eaten by Google Sheets.** Sheets
parses `+33695409569` as a **formula**, evaluates it to the number `33695409569`, and the
`+` is gone for good — reformatting the column afterwards does not bring it back, you have
to retype the value. Format the column as **plain text** before entering numbers by hand.
Meta's own rows are immune by accident: the `p:` prefix means the cell can never start a
formula, which is why `facebook_leads_first_20` kept every `+`.

The body parameters wrap each sheet value in `String(… ?? '')` for this reason. It does
**not** rescue a mangled number — the `+` is already lost — but it turns the endpoint's
answer from `mobile is required` (a field the sheet plainly contains) into
`mobile is invalid`, which points at the real problem.

The three write-back columns are added by hand — the workflow updates them, matching
the row on `id`:

| Column | Written |
| --- | --- |
| `intake_status` | `created` · `duplicate` · `needs_manual` · `failed` |
| `lead_id` | the Quibo lead uuid |
| `upload_link` | the tokenised upload URL |
| `message_sent` | whether the WhatsApp actually went |
| `intake_error` | the reason, when there is one |

### 2. n8n credentials

⚠️ **No credentials are attached to any node.** Nothing runs until all five are set —
one on the trigger and one on each of the three Sheets nodes and the HTTP node. This is
deliberate: a credential holds a secret, so it is created by a human in the n8n UI and
never written into this file.

**Two distinct Google credential TYPES are needed, and this catches people out.** The
Sheets *trigger* authenticates with `googleSheetsTriggerOAuth2Api`, while the Sheets
*action* nodes use `googleSheetsOAuth2Api` — different types, so an existing Sheets
credential cannot be selected on the trigger. The instance already has
**"Google Sheets account - gabriel@move37.fun"** (`googleSheetsOAuth2Api`) for the three
update nodes; the trigger needs a **new** one authorised separately.

The HTTP node uses **Custom Auth (templated)** (`httpTemplatedCustomAuth`). In the
credential editor, the **Auth template** is:

```json
{"headers":{"Authorization":"Bearer {{token}}"}}
```

A field named `token` then appears. Put the **raw** `LEAD_FORM_TOKEN` in it.

⚠️ **No `Bearer ` prefix in the field** — the template supplies it. A field holding
`Bearer abc…` sends `Authorization: Bearer Bearer abc…` and earns a 401 indistinguishable
from a wrong token. (This is the reverse of plain Header Auth, where the prefix *is* part
of the value — hence the trap.)

⚠️ **The token goes in the VALUE field, never in `Label`.** The editor has two screens and
they are easy to confuse. **Edit setup** defines the *placeholder*: its `Label` is a
human-readable name for the field (put `Token`), its `Hint` is help text, and the
`Secret` / `Plain text` radio governs how the **value** is stored — not the label. The
second screen is where the secret itself goes, in a masked input.

A token typed into `Label` **leaks it**: the label is display metadata, rendered in clear
text as the field's name on the value screen and to anyone who can view the credential,
and it is not protected the way the value is. It happened on 31 Aug 2026. The tell is that
the value screen's label reads as a base64 blob instead of the word "Token". Treat such a
token as disclosed and rotate it — `openssl rand -base64 32`, `wrangler secret put`, then
paste the new one into the value field.

Leave **Test URL**, **Accepted status codes** and **Documentation URL** blank. Test URL is
particularly tempting and useless here: n8n would GET the endpoint, which exports POST
only, so Next rejects the method before the handler runs and the 405 says nothing about
the token. Prove it with a workflow run instead.

**Do not "simplify" this to plain `httpHeaderAuth`.** It was tried on 31 Aug 2026, on the
reasoning that two labelled fields beat a JSON template for a human — but n8n's credential
setup for the HTTP Request node only offers the templated type for a *new* credential, so
the node ended up unable to attach the credential the UI actually produces. The MCP
server's `PLAIN_GENERIC_AUTH` warning says exactly this; it is right, and overriding it
cost a round trip.

Give staging and production **separate** credentials holding **different** tokens. A
staging token that also opens production turns a test run into real leads and real
WhatsApp messages.

### 3. State as of 1 Sep 2026

Done: the sheet's ten columns, the Sheets credentials on all four Sheets nodes, and the
`batchId` — set to **`a0445213-7972-4090-9abe-3977ee78e5f9`**, the
`fb-lead-form-staging-test` batch on **quibo-test**.

⚠️ **That batch is NOT a consent record.** Its `consent_statement` is draft wording
composed on 31 Aug 2026, when the Facebook form did not yet exist — nobody has ever been
shown it. Its `notes` column says exactly that, which is the only thing distinguishing it
from a real one. `whatsapp_named_in_consent` is `true` on it, so the unattended sender
*will* message leads that carry it. **Before any real lead flows, mint a fresh batch from
the live form's verbatim wording and swap the uuid.** `lead_import_batches` is
append-only, so a new form means a new batch regardless.

**Proven on staging, 31 Aug – 1 Sep 2026.** The credential is created, the workflow is
active, and a real row has been through it end to end: lead created, upload link minted
and audited, WhatsApp template delivered, and — since PR #447 — the outbound message
recorded in `whatsapp_messages` so it shows on the admin lead page. The subbie's CIS
document and bank statement both uploaded, and the bank statement parsed.

**The duplicate check has RUN AND PASSED.** Re-submitting the same sheet row returned
`duplicate` and sent no second WhatsApp — the `leads_consent_evidence_ref_key` unique
index doing its job. This is no longer an outstanding item; do not re-add it to a list.

Outstanding, and all of it is the production cutover:

1. Replace the batch (see the warning above), repoint the URL at production, and mint a
   **separate** production token — a staging token that also opens production turns a
   test run into real leads and real WhatsApp messages.
2. Confirm `/privacy` **on production** names n8n as a sub-processor. A disclosure that
   has not shipped satisfies nobody, and this pipeline moves lead PII through n8n Cloud.
3. Rotate the staging token, which was pasted into the credential's **Label** field on
   31 Aug 2026 and is therefore disclosed (see above).

Note the trigger polls every minute while active — **including against rows already in
the tab**, so anything sitting there when you switch environments will be picked up.

### Why failures are recorded rather than retried

The node retries three times, but **only on a thrown error — that is, a non-2xx**. The
endpoint deliberately answers `200 {ok:false}` for every state a retry cannot heal
(the lead row already exists; only the mint, the audit row or a duplicate re-read
failed). Retrying those would re-POST the same `leadgenId`, hit the duplicate branch,
get a 200 and record the run as **succeeded** — while nobody was ever messaged and
nothing said so.

So `ok:false` lands in `intake_status = needs_manual` for a human to finish. Do not
"improve" this by retrying on `ok:false`.
