# Automatic CIS parsing operations

Automatic CIS parsing is a dedicated pipeline. Each file in a `cis_documents`
submission gets its own lease in `cis_statement_pipeline_steps`; CIS files never
enter the bank batch balance chain or expense categorisation pipeline.

The upload store schedules the first hop only after metadata and storage writes
have succeeded. The internal step and sweep routes require the bearer
`PIPELINE_TOKEN`, `AUTO_PIPELINE_ENABLED`, and a non-empty `ANTHROPIC_API_KEY`.
`AI_PARSE_ENABLED` is checked before a model call. A Worker hop makes at most one
model call and dispatches the next hop only after `parsed_cis_statements` accepts
the result.

Leases expire after ten minutes. A scheduled sweep resumes quiet, lease-free
submissions through the same internal step route. Per-submission, per-lead/day,
global/day, and chain-depth caps are fail-closed. A failed file is terminal for
automatic work and is not retransmitted. If a result cannot be persisted after
transmission, the step is stopped and an error is logged; retry it only after
investigating the durable evidence gap.

For local development, `BASE_URL` in `.dev.vars` must match the running server's
origin and port. `next dev` does not run the Cloudflare cron sweep, so the CIS
runner starts a fresh local chain after ten files. It increments the submission
hop and preserves all submission and daily limits. Production still leaves
continuation at that boundary to the scheduled sweep.

Customer status exposes only filename and closed-set state/reason. It never
exposes storage paths, tokens, signed URLs, audit data, model output, or parsed
amounts. CIS status is grouped separately from bank/card reading and does not
claim that CIS statements were categorised.

Reconciled CIS values are draft tax inputs. The customer must confirm or correct
gross income and CIS deducted, and may explicitly confirm personally paid CIS
materials as an expense. Only the confirmed answer rows reach recompute and the
prepared-return PDF. Uploading new files requires a fresh review before the case
is authorised; automatic parsing never changes the return silently.

Rollback: disable `AUTO_PIPELINE_ENABLED` (and, if necessary, `AI_PARSE_ENABLED`)
to stop new automatic dispatch. Existing admin parse routes remain available for
deliberate manual recovery. Disabling the flags does not delete parsed evidence or
customer answers.
