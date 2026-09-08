-- Which document family a parsed statement came from.
--
-- Credit-card statements share this table with bank statements rather than
-- getting their own (as CIS did) because card purchases feed the SAME expense
-- set as bank money-out lines. Two tables would mean two queries and two chances
-- for a later reader to forget one.
--
-- NOT NULL DEFAULT because parsed_statements is APPEND-ONLY: the
-- tg_parsed_statements_append_only trigger raises on UPDATE, so a backfill is
-- impossible by design. The default is what keeps every existing row valid.
alter table public.parsed_statements
  add column if not exists source_type text not null default 'bank'
    check (source_type in ('bank', 'credit_card'));

comment on column public.parsed_statements.source_type is
  'Document family: bank | credit_card. Decides which reconciliation identity was applied — a bank statement reconciles on opening + in - out = closing, a card on previous + purchases - payments = new. Never infer this from the payload.';
