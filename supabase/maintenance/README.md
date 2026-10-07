# Document metadata removal

Deploy `20261007150000_document_metadata_compatibility.sql` and its matching app first.
Verify the deploy succeeded before running `remove-legacy-document-metadata.sql` against
that environment. CI runs normal migrations before deploying the Worker, so this
contract step deliberately stays outside `supabase/migrations`.

```sh
supabase db query --linked --file supabase/maintenance/remove-legacy-document-metadata.sql
```

Confirm the linked project before running this command. The development project is
`jrfyfzmvrepjnlefimwm`; production requires its own compatible app deployment first.
The SQL is transactional and repeatable. It preserves document receipts and token
consumption, strips `utr`/`nino` from saved drafts, prevents new draft identifiers,
and drops the obsolete CIS and manually entered statement-period columns. It also
removes the old identifier-bearing RPCs. It does not alter parsed statement periods
or the unrelated `question_submissions.submitted_at` column.

New PDFs leave UTR and NI blank with instructions to complete them by hand. Original
uploaded documents may contain identifiers within their contents; deleting structured
properties does not change those files or previously downloaded copies.
