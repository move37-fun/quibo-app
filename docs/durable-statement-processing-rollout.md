# Durable statement processing rollout

Bank, credit card, and CIS parsing share one Queue transport per environment. The database claim, saved parse, AI request ledger, and processing hold remain the source of truth. Queue messages contain only an opaque ID, family discriminator, version, and hop.

## Resources and gates

| Environment | Worker | Queue | Dead letter queue | Execution gate |
| --- | --- | --- | --- | --- |
| Staging (`preview`) | `quibo-staging` | `quibo-statement-processing-preview` | `quibo-statement-processing-preview-dlq` | `DURABLE_STATEMENT_QUEUE_ENABLED` |
| Production | `quibo` | `quibo-statement-processing-production` | `quibo-statement-processing-production-dlq` | `DURABLE_STATEMENT_QUEUE_ENABLED` |

`wrangler.jsonc` binds each producer and consumer with one message per invocation and three bounded delivery retries. The gate defaults off in code. It is set to `"true"` in staging after schema/resource preparation and remains absent in production. `AUTO_PIPELINE_ENABLED` continues to control automatic processing as a whole; the new gate selects the Queue transport only after it is explicitly enabled. The legacy authenticated step routes stay deployed until existing HTTP hops drain.

Create each named Queue and dead letter queue with `npx wrangler queues create <name>`. Check `npx wrangler queues list` before creating them. A missing Queue binding prevents deploy; an unbound dead letter queue loses failure visibility.

## Ordered staging release

1. Run lint, typecheck, full Vitest, Next build, Cloudflare preview, and the opt-in local Postgres/Workerd integration tests. The latter use synthetic identifiers and no customer documents.
2. Link the **test** Supabase project `jrfyfzmvrepjnlefimwm`. Run `supabase db push --dry-run --include-all` and confirm only the four `20261022` migrations are pending. Apply them with `supabase db push --include-all`; verify all four appear in migration history before deploying code. The migrations add hold/permit evidence, guarded send functions, a 14-minute claim lease, and a transactional recovery row for a reviewed retry.
3. Provision the staging Queue and dead letter queue. Deploy `npm run deploy:staging` with `DURABLE_STATEMENT_QUEUE_ENABLED` still absent. Verify the deployed Worker has both the `STATEMENT_QUEUE` producer and `quibo-statement-processing-preview` consumer binding. The new hold guard already applies to manual and legacy HTTP parse routes.
4. Run the read-only uncertainty count below. Active statements with an earlier AI request and no persisted parse must enter `needs_review`; **do not replay them automatically**. This includes the affected staging bank statement with repeated HTTP 200, pending AI ledger rows. An operator must inspect and audit any deliberate retry.
5. Set the staging Worker variable `DURABLE_STATEMENT_QUEUE_ENABLED="true"` through reviewed staging configuration and redeploy. Verify the final deployed version carries that variable and the Queue bindings before submitting synthetic bank, card, and CIS files.
6. For each synthetic family, verify one model request per intentional send, saved parse/reconciliation, successor scheduling, and customer/admin status. Inject a controlled response over 30 seconds and a forced interruption; the first must finish, while the second must become `needs_review` without a second model request. Send a duplicate Queue message and rerun the recovery sweep to confirm idempotence. Inspect the staging dead letter queue after bounded pretransmission failures.
7. Capture dedicated Edge desktop and mobile screenshots of `reading`, `waiting`, and `needs_review` with synthetic data. Record final Worker version, Queue consumer binding, migration versions, test commands, and model-request counts in the PR.

Read-only count, with no filenames, paths, tokens, or financial values:

```sql
select d.document_type, count(*) as uncertain_documents
from public.documents d
join public.document_batches b on b.id=d.batch_id
join lateral (
  select r.document_id,r.started_at
  from public.ai_api_requests r
  join public.documents source on source.id=r.document_id
  where r.lead_id=d.lead_id and r.test_run_id is null
    and source.document_type=d.document_type
    and (source.sha256=d.sha256 or (d.sha256 is null and source.id=d.id))
    and r.stage=case d.document_type when 'bank' then 'bank_parse'
      when 'credit_card' then 'card_parse' else 'cis_parse' end
  order by r.started_at desc,r.id desc limit 1
) latest on true
where d.removed_at is null and b.superseded_at is null
  and latest.started_at<=clock_timestamp()-interval '14 minutes'
  and not exists (
    select 1 from public.document_parse_attempts a
    where a.document_id=latest.document_id and a.parsed is not null
      and a.parsed_at>=latest.started_at
  )
group by d.document_type order by d.document_type;
```

## Review and rollback

The admin documents page lists active holds. A staff member reviews the ledger and document evidence, records a reason of at least ten characters, and chooses an audited resolution. An approved retry creates one permit for that lead, family, and SHA-256; the guarded model begin consumes it atomically. A second send requires a new review. A missing fingerprint cannot receive a retry permit until the document identity is repaired.

If staging Queue processing fails, remove the staging gate and redeploy. This stops new Queue dispatch while preserving queued messages, parsed results, ledger rows, holds, and staff audit evidence. Do not delete the Queue or replay held documents as a rollback. Check the dead letter queue and admin holds before re-enabling. The old HTTP routes remain available for existing work and authorised manual fallbacks.

Production Queue resources may be provisioned ahead of time, but **production activation is a separate release decision** after staging verification. Keep its gate absent and do not merge an enabled production variable with this rollout.

Local integration commands:

```bash
RUN_STATEMENT_DB_INTEGRATION=1 npx vitest run lib/pipeline/processing-hold.integration.test.ts
RUN_STATEMENT_QUEUE_INTEGRATION=1 npx vitest run worker/statement-queue.integration.test.ts
```

The Postgres test expects a disposable local container named `supabase_db_quibo_statement_integration` with repository migrations applied. `STATEMENT_DB_CONTAINER` overrides that name. The Workerd test creates its own local Queue and delays a synthetic runner for 31 seconds.

**Staging schema-first observation, 22 October 2026:** The first three migrations applied with no pending migrations afterward. A no-send recovery pass recorded 29 active uncertain statements as review holds. The separately reported bank case with ten HTTP-200/pending requests and no parse changed from `waiting` to `needs_review` without another model request. Its legacy blocked-queue record remains stored; the customer projection suppresses that old pause banner once no file is waiting. The fourth migration followed after a local regression test proved that an approved retry must rearm a blocked bank batch for sweep recovery.
