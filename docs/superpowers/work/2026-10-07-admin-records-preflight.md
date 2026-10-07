# Admin records preflight

The implementation moved to `feature/admin-records-documents` at
`/private/tmp/quibo-admin-records-documents` after concurrent edits appeared in the
previous dashboard worktree. Only this task's patch was transferred and reversed
from the previous worktree. Other sessions' work was preserved.

Current develop is `5082b66`; the feature includes its compatible document identity
contract. Read-only Management API inspection confirmed test project
`jrfyfzmvrepjnlefimwm` still has `cis_documents`, `bank_statement_uploads`,
`parsed_cis_statements`, `parsed_statements`, `lead_import_batches` and `tr2_refusals`.
No canonical inventory tables exist yet. No remote database writes have occurred.

An isolated Supabase database was started with the full existing migration history
on loopback port 55439, project ID `quibo-admin-records`. The other local project's
ports are untouched. Migration tests use this isolated database only.

Known relationships: lead import batch FK and append-only trigger; refusal records
have nullable lead references; document processing uses both constrained and
unconstrained batch/file references. Exact drop statements must be verified in the
isolated database before any contraction. CI applies migrations before app deployment,
so destructive SQL remains in maintenance scripts until matching code is deployed.

n8n workflow access is not configured in this session. Prepare the formId mapping
and trusted configuration; do not claim its external switch has been executed.
