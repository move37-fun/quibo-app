# n8n Facebook lead-form runbook

How to bring the Facebook → n8n → `POST /api/leads/from-lead-form` pipeline live, and
what to do once it is. **Started here (Task 5); finished in Task 11**, once the endpoint
(Task 7), the intake sequence (Task 6) and the workflow itself exist to run.

## Before the first lead

Facebook's Instant Form gives no CSV to import from — n8n watches the Google Sheet the
Meta connector writes to and posts each lead to Quibo one at a time, over HTTP, as it
arrives. `scripts/import-lead-cohort.ts` therefore cannot mint a `lead_import_batches`
row as a side effect of importing rows, the way it does for a CSV cohort. Instead, mint
the batch **up front**, once, before the workflow is switched on — using the script's
`--create-batch` mode:

```bash
npm run import:lead-cohort -- --create-batch \
  --cohort fb-lead-form-sep-2026 \
  --platform meta_lead_ads \
  --imported-by you@example.com \
  --consent-statement-file ./fb-form-consent.txt \
  --consent-statement-source meta_form_definition \
  --yes
```

- `--consent-statement-file` must hold the **verbatim** wording shown on the live
  Facebook form at the time it was checked — not a paraphrase, and not the wording of an
  earlier or draft version of the form. This is what `whatsappNamedInConsent` is derived
  from downstream (Task 7's route reads it off the batch, never off the request), so an
  inaccurate snapshot silently mis-decides whether WhatsApp may be used for every lead
  this batch ever accounts for.
- `--consent-statement-source` is `meta_form_definition` if the wording was read
  straight from the form (preferred) or `operator_attestation` if a human is attesting
  to it (`not_captured` is not offered — a batch minted today has no excuse for not
  knowing what the form said).
- Preview first with `DRY_RUN=1` (prints the row it would insert, writes nothing);
  `--yes` is required for the real write. The target Supabase project is whichever
  `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are configured (`.dev.vars` locally) —
  printed loudly before anything is written, because this writes to a real project.
- The command **REFUSES** to run without every one of `--cohort`, `--platform`,
  `--imported-by`, `--consent-statement-file` and `--consent-statement-source`, naming
  whatever is missing, and refuses `--csv` alongside `--create-batch` (this mode imports
  nobody — it only mints the provenance row). That refusal is the safety property the
  whole pipeline rests on: no batch, no recorded consent wording, no leads may flow.

On success the command prints the new `lead_import_batches.id` (a UUID) to stdout and
nothing else — capture it.

**Where the id goes:** into the n8n workflow itself, as the static `batchId` field in
the HTTP Request node's JSON body that calls `POST /api/leads/from-lead-form` (alongside
`leadgenId`, `name`, `mobile`, `email` read per-row from the sheet). It is not an env var
on the Quibo side — every submission from this workflow carries the same `batchId` until
the batch is superseded (a new form, a new consent statement, or a corrected wording all
mean minting a new batch and updating the node, never editing this one:
`lead_import_batches` is append-only).

**Gate: no real lead may flow through this pipeline before the n8n Cloud sub-processor
disclosure is live in production.** `config/subprocessors.ts` records n8n GmbH as an
`active` sub-processor (added in this feature's Task 1), but that only reaches a real
data subject once the branch carrying it has shipped to `quibo.co.uk` — a disclosure
sitting on an unmerged branch satisfies nobody. Confirm `/privacy` on production names
n8n before switching the n8n workflow on, not just before merging the PR.

_The rest of this runbook — wiring the n8n workflow itself, the Google Sheet trigger,
`LEAD_FORM_TOKEN`, and the go-live checklist — lands in Task 11._

## Secrets

- **`OPS_ALERT_NUMBER`** — the on-duty staff mobile (bare `+E164`, e.g.
  `+447911123456`) that receives an SMS the moment a subbie's CIS documents or bank
  statements land (`lib/ops/notify.ts`). It exists because `AI_PARSE_ENABLED` and
  `EXPENSE_CATEGORISE_ENABLED` are both admin-triggered by choice — nothing else tells
  anyone the wait for that click has started, and with ads running and leads arriving
  outside UK hours that is where the journey can stall silently, after the subbie has
  done everything asked of them. Unset ⇒ alerts are OFF, not an error — local dev and
  preview have no number, and an upload behaves identically either way. Set it per
  environment with `wrangler secret put OPS_ALERT_NUMBER`, **in a real terminal**: run
  non-interactively (a coding agent's bash tool, a `!`-prefixed command, CI without a
  pipe) it reads the value from **stdin**, happily uploads an **empty string**, and
  still prints `✨ Success! Uploaded secret` — so `wrangler secret list` shows the name
  is set while the value is `""`, and only `readEnv`'s `length > 0` check notices
  (alerts silently stay off rather than erroring).
