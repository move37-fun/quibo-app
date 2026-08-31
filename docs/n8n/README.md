# n8n workflows

Importable n8n Cloud workflows. These are **exports, not the source of truth** — the
running workflow lives in n8n Cloud, and this directory is how it gets reviewed in a
PR and rebuilt if the instance is lost. After changing the workflow in n8n, re-export
it here in the same PR as any endpoint change it depends on.

## `facebook-leads-workflow.json`

Watches the `facebook_leads` tab of the **Quibo_Leads** spreadsheet
(`1nor3E3zAzF3F6npDdx0TQQPnrLsWMApMC8mCLoxuyzw`) and POSTs each new row to
`POST /api/leads/from-lead-form`, which creates the customer account, the lead, the
90-day upload link and the audit row, then sends the WhatsApp intake template.

```
Facebook lead row added ─► Capture lead in Quibo ─┬─► Captured? ─┬─► Record success
   (Sheets trigger,           (HTTP, 3 tries)     │              └─► Record needs-manual
    rowAdded, 1 min)                              └─► Record failure
```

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

⚠️ **`id` is the idempotency key, not a nicety.** It is stored verbatim (Meta's `l:`
prefix included) in `leads.consent_evidence_ref`, which carries a partial unique index
— that index is the only thing that stops a retry creating a second lead and sending a
**second WhatsApp to a real person**. A tab without an `id` column gets a flat
`400 leadgenId is required.`, which is the endpoint refusing to run unguarded rather
than a bug to work around.

⚠️ **`consent_at` must be TEXT, not a Google Sheets date cell.** A date-typed cell can
arrive as a serial number, `Date.parse` rejects it, and the endpoint falls back to
"now" **silently** — a processing timestamp then sits in `leads.consent_at`
indistinguishable from a real form-submission time. Format the column as plain text and
write ISO-8601 (`2026-09-01T10:04:15+01:00`).

`phone_number` may keep Meta's `p:` prefix (`p:+447831198019`) — `normalizeE164`
parses it correctly, so it needs no cleaning.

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

Two, both referenced by placeholder id in the export — create them in n8n and re-select
them on each node after importing:

- **Google Sheets OAuth2** ("Google Sheets (Quibo)") — used by the trigger and all
  three update nodes.
- **Header Auth** ("Quibo LEAD_FORM_TOKEN (staging)") — name `Authorization`, value
  `Bearer <the LEAD_FORM_TOKEN for that environment>`. **Never paste the token into
  the node itself**; a credential keeps it out of this exported JSON.

Give staging and production **separate** credentials holding **different** tokens. A
staging token that also opens production turns a test run into real leads and real
WhatsApp messages.

### 3. Before switching it on

1. Mint the batch (`--create-batch`, see the runbook) and paste the returned uuid over
   `REPLACE_WITH_BATCH_UUID` in the **Capture lead in Quibo** node.
2. Point the URL at the environment you mean. It ships pointing at **staging**.
3. Confirm `/privacy` **on production** names n8n as a sub-processor. A disclosure that
   has not shipped satisfies nobody, and this pipeline moves lead PII through n8n Cloud.

### Why failures are recorded rather than retried

The node retries three times, but **only on a thrown error — that is, a non-2xx**. The
endpoint deliberately answers `200 {ok:false}` for every state a retry cannot heal
(the lead row already exists; only the mint, the audit row or a duplicate re-read
failed). Retrying those would re-POST the same `leadgenId`, hit the duplicate branch,
get a 200 and record the run as **succeeded** — while nobody was ever messaged and
nothing said so.

So `ok:false` lands in `intake_status = needs_manual` for a human to finish. Do not
"improve" this by retrying on `ok:false`.
