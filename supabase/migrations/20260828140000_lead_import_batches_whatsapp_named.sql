-- Whether the FACEBOOK FORM's own consent wording named WhatsApp as a channel we may
-- use to contact the lead — DECLARED by the operator who minted the batch, never
-- derived from the snapshotted text.
--
-- WHY DECLARED RATHER THAN DERIVED. The first two implementations inferred this by
-- pattern-matching `lead_import_batches.consent_statement`, and both shipped defects in
-- the unrecoverable direction. A substring test scored TRUE on "we will not contact you
-- on WhatsApp"; the hardened matcher that replaced it scored TRUE on "you can message
-- US on WhatsApp" (an inbound channel, not a grant) and on "we would contact you on
-- WhatsApp IF we decide to trial that channel" — while scoring FALSE on Quibo's own
-- live web consent wording, whose active "contact me ... by phone, text, WhatsApp or
-- email" the matcher read as an inbound offer. Every false positive is an unlawful
-- send under UK GDPR Art. 6/7 and a WhatsApp Business Policy breach that cannot be
-- taken back; every false negative is a silently unmessaged campaign. Inferring a legal
-- permission from free text is the wrong tool, so the judgement now sits with a human,
-- recorded ONCE per campaign, alongside the wording that evidences it.
--
-- THREE-STATE, and NULL is the point: NULL means "never declared" — every batch minted
-- before this column existed, and every CSV import, which does not ask. It must stay
-- distinguishable from an explicit `false` ("read the wording, it does not name
-- WhatsApp"). Same discipline as leads.whatsapp_opt_in and leads.tax_year_source.
-- The unattended sender treats NULL as false: never asked means do not send.
--
-- Nullable and unbackfilled ON PURPOSE. Backfilling `false` would erase the
-- distinction; backfilling `true` would assert a permission nobody declared.
--
-- Idempotent (`if not exists`) like the rest of the schema.
alter table public.lead_import_batches
  add column if not exists whatsapp_named_in_consent boolean;

comment on column public.lead_import_batches.whatsapp_named_in_consent is
  'DECLARED by the operator at mint time, never derived from consent_statement: does '
  'that wording name WhatsApp as a channel WE may use to contact THEM, '
  'unconditionally? true = yes; false = read it, it does not; NULL = never declared '
  '(predates this column, or a CSV import, which does not ask). The unattended '
  'lead-form sender treats NULL as false — never asked means do not send. Regex '
  'inference was tried twice and failed in both directions; see the migration comment.';
