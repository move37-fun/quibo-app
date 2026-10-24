# Quibo failure email policy

[Shared error handler](https://move-37.app.n8n.cloud/workflow/dWnJZ4ZB740vzWBv), updated October 24, 2026.

Email immediately for failed lead processing, `needs_manual`, credentials, permissions,
unknown errors, and failures from the other linked workflows. HTTP 500/502/503/504 errors
from either lead importer's Google Sheets polling trigger receive a delay. Individual
failures remain visible in each importer's execution history. Both staging and production
importers point to this shared handler.

The first polling failure starts an incident. Repeated failures spanning at least ten
minutes, with at least ten failures, produce one email. Further failures in that incident
do not produce more email after successful delivery. Gmail gets three delivery attempts;
the incident is marked notified only after delivery succeeds, so the next polling failure
can try again if all delivery attempts fail.

Successful empty polls do not emit executions to the error handler. Continuity is therefore
inferred from error timing: a gap greater than two minutes resets the incident. This tolerates
poll timing jitter and brief recoveries; it does not prove an uninterrupted outage. It also
does not monitor a disabled workflow or a scheduler that stops emitting errors.

## Persistent state and rebuilding

The GABRIEL project's `quibo_polling_alert_state` data table (`Gvla4L5XwWMtQEZV`) has
two string columns, `workflow_id` and `state_json`. The handler keys each incident by
the failing importer's workflow ID (`VCvh0OvwyEa52rmo` for staging,
`DpzvwzhHUErpmMPR` for production), creating a row on the first error if needed.
The JSON holds only first/last error timestamps, a count, and a notification flag.
No customer data is stored.

Storage or JSON-decoding failures fail open to email. Immediate failures bypass storage
entirely. Polling frequency and lead processing are unchanged. Production's importer
was linked to this handler on October 24; staging was already linked.

To rebuild elsewhere, create that table in the error handler's project,
replace the table IDs in the export, and reconnect the Gmail credential reference.
The export contains credential references but no credential secrets, is inactive by
default on import, and contains no pinned test data. Do not link the handler to itself.

## Verification

Run `node --test docs/n8n/verify-email-alert-policy.cjs`. The tests exercise the actual
Code-node source in the workflow export, including the ten-minute threshold, reset,
successful-delivery suppression, failed-delivery retry, immediate alerts, and state failures.

n8n synthetic executions 487–495 and 497 verified isolated suppression, threshold escalation,
immediate processing and permission alerts, already-notified suppression, state read/write,
and storage-failure escalation, including malformed state. Gmail was pinned off in every test. The real synthetic
state write was reset to `{}` before publication. No leads were replayed or messages sent.

On October 24, the live alert handler classified the captured staging 502 payload as
transient in a local replay. Checks also covered a production 500, authentication
failure, and processing failure. The repository's exported-policy checks cover both
importers and all four deferred 5xx statuses. Both published workflow settings were
read back. No synthetic failure was sent through the live handler, so no test email
or lead replay occurred.

## Repository validation

On October 24, `npm test -- --maxWorkers=2` passed 6,742 tests with 47 skipped.
All nine exported-policy checks, typecheck, lint, and the Next build passed. Lint
reported existing warnings and infos but no errors.
