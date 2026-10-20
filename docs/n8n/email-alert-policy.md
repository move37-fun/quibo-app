# Quibo failure email policy

[Shared error handler](https://move-37.app.n8n.cloud/workflow/dWnJZ4ZB740vzWBv), updated October 20, 2026.

Email immediately for failed lead processing, `needs_manual`, credentials, permissions,
unknown errors, and failures from the other linked workflows. Only HTTP 500/503 errors
from the staging importer's Google Sheets polling trigger receive a delay. Individual
failures remain visible in the importer's execution history.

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
two string columns, `workflow_id` and `state_json`. Its single row uses workflow ID
`VCvh0OvwyEa52rmo`; the initial JSON is `{}`. The JSON holds only first/last error
timestamps, a count, and a notification flag. No customer data is stored.

Storage or JSON-decoding failures fail open to email. Immediate failures bypass storage
entirely. The importer, its polling frequency, lead processing, and linked error-workflow
settings are unchanged.

To rebuild elsewhere, create that table in the error handler's project, seed the row,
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

## Repository validation

On Node 24.15.0, `npm test -- --maxWorkers=1` passed all 6,297 tests, with 44 skipped.
All eight exported-policy checks passed as well. Earlier runs alongside the application
build had intermittent failures in unchanged application tests; running the complete suite
on its own with one worker passed without changing application code, tests, or timeouts.
