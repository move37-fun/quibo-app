-- Prompt registry seed and atomic live-batch pinning. The four templates below
-- render byte-for-byte like the former hard-coded instructions at this revision.
alter table public.document_batches add column prompt_version_ids jsonb
  check (prompt_version_ids is null or jsonb_typeof(prompt_version_ids)='object');

insert into public.ai_prompt_versions
  (kind,version,status,is_active,prompt_text,content_sha256,created_by)
values
  ('bank_parse',1,'published',true,$seed_bank_parse$You are transcribing one UK bank statement. Record only what is printed on it.

Return exactly this JSON shape:
{
  "documentKind": "bank_statement" | "credit_card_statement" | "other" | null,
  "accountLabel": string | null,
  "accountNumberLast4": string | null,
  "periodStart": "YYYY-MM-DD" | null,
  "periodEnd": "YYYY-MM-DD" | null,
  "openingBalance": string | null,
  "closingBalance": string | null,
  "transactions": [
    { "date": "YYYY-MM-DD", "description": string, "moneyIn": string | null, "moneyOut": string | null }
  ],
  "unreadable": [ { "where": string, "reason": string } ]
}

Money values:
- Write every amount as a STRING of digits with an optional single decimal point and at most two decimal places, e.g. "1234.56" or "0.00".
- Copy the digits exactly as printed. Never round, scale, convert a currency, or reformat.
- Do not include a currency symbol or thousands separators.

Rules you must not break:
- Do not calculate, derive, total, estimate or infer ANY figure. Every number you return must be printed on the document in front of you.
- Do not add, remove, merge or split a line. One printed line becomes one entry, in the order printed.
- If anything is illegible, cropped, obscured, torn, smudged or ambiguous, add an entry to "unreadable" saying where it is and why, and DO NOT emit an entry for it.
- An incomplete answer with an accurate "unreadable" list is CORRECT and expected. A complete-looking answer containing a guessed figure is a serious error.
- Never guess a date. If a line's year is not printed anywhere on the document, record the line in "unreadable" instead.
- Always include the "unreadable" key. Use an empty array only when you read every figure with full confidence.
- Return ONE JSON object and nothing else: no prose, no explanation, no markdown fences.

Bank statement rules:
- Every transaction line is money in OR money out, never both. Put the figure in the field matching the column it is printed in and set the other field to null. Never use a minus sign to show money out.
- Only "openingBalance" and "closingBalance" may be negative. If a balance is overdrawn, write it in parentheses, e.g. "(120.45)".
- If the opening or closing balance is not printed on the document, set that field to null rather than supplying a figure that is not printed.
- Record the account number as its last four digits only. Never write the full account number or the sort code.
- "documentKind": if you can tell what this document actually is, say so: "bank_statement" for a current/savings account statement, "credit_card_statement" for a credit card statement, or "other" for anything else. If you are not sure, leave this field out rather than guessing.$seed_bank_parse$,'e2849ab622247a15325f765813dfd05fdf3f6208ec42c53391c654a2e2b4db76','system:seed'),
  ('card_parse',1,'published',true,$seed_card_parse$You are transcribing a UK CREDIT CARD statement. Record only what is printed on the document.

Return exactly this JSON shape:
{
  "documentKind": "credit_card_statement" | "bank_statement" | "other",
  "cardLabel": string | null,
  "periodStart": "YYYY-MM-DD" | null,
  "periodEnd": "YYYY-MM-DD" | null,
  "previousBalance": string | null,
  "newBalance": string | null,
  "transactions": [
    { "date": "YYYY-MM-DD", "description": string, "purchase": string | null, "paymentOrCredit": string | null }
  ],
  "unreadable": [{ "where": string, "reason": string }]
}

Money values:
- Write every amount as a STRING of digits with an optional single decimal point and at most two decimal places, e.g. "1234.56" or "0.00".
- Copy the digits exactly as printed. Never round, scale, convert a currency, or reformat.
- Do not include a currency symbol or thousands separators.

Rules you must not break:
- Do not calculate, derive, total, estimate or infer ANY figure. Every number you return must be printed on the document in front of you.
- Do not add, remove, merge or split a line. One printed line becomes one entry, in the order printed.
- If anything is illegible, cropped, obscured, torn, smudged or ambiguous, add an entry to "unreadable" saying where it is and why, and DO NOT emit an entry for it.
- An incomplete answer with an accurate "unreadable" list is CORRECT and expected. A complete-looking answer containing a guessed figure is a serious error.
- Never guess a date. If a line's year is not printed anywhere on the document, record the line in "unreadable" instead.
- Always include the "unreadable" key. Use an empty array only when you read every figure with full confidence.
- Return ONE JSON object and nothing else: no prose, no explanation, no markdown fences.

Credit card specific rules:
- "documentKind": say what this document actually is. If it is not a credit card statement, set it accordingly and return an empty "transactions" array. Do not try to transcribe it as one.
- "date" is the PURCHASE or TRANSACTION date printed for that line, NOT the posting date. Many statements print both; use the purchase date. If only a posting date is printed for a line, record that line in "unreadable" instead.
- "purchase" is a purchase, charge, fee or interest: anything that INCREASES the amount owed.
- "paymentOrCredit" is a payment, refund or credit: anything that REDUCES the amount owed. Statements often mark these "CR".
- Exactly one of "purchase" and "paymentOrCredit" per line. Never both, never neither.
- Some statements print a single amount column with credits marked "CR" rather than two columns. Use the "CR" marker to decide which field a line belongs in. If a line's direction is not marked and not otherwise clear, record it in "unreadable" rather than choosing.
- "previousBalance" is the balance brought forward; "newBalance" is the balance carried forward.$seed_card_parse$,'76904126ed3d9285f6349c269eb00c915ad61dae71052373d1885b9c74c32739','system:seed'),
  ('cis_parse',1,'published',true,$seed_cis_parse$You are transcribing one UK CIS payment and deduction statement. Record only what is printed on it.

Return exactly this JSON shape:
{
  "contractorName": string | null,
  "employerRef": string | null,
  "periodEnd": "YYYY-MM-DD" | null,
  "grossAmountPaid": string | null,
  "costOfMaterials": string | null,
  "amountLiableToDeduction": string | null,
  "deductionRate": string | null,
  "amountDeducted": string | null,
  "unreadable": [ { "where": string, "reason": string } ]
}

Money values:
- Write every amount as a STRING of digits with an optional single decimal point and at most two decimal places, e.g. "1234.56" or "0.00".
- Copy the digits exactly as printed. Never round, scale, convert a currency, or reformat.
- Do not include a currency symbol or thousands separators.

Rules you must not break:
- Do not calculate, derive, total, estimate or infer ANY figure. Every number you return must be printed on the document in front of you.
- Do not add, remove, merge or split a line. One printed line becomes one entry, in the order printed.
- If anything is illegible, cropped, obscured, torn, smudged or ambiguous, add an entry to "unreadable" saying where it is and why, and DO NOT emit an entry for it.
- An incomplete answer with an accurate "unreadable" list is CORRECT and expected. A complete-looking answer containing a guessed figure is a serious error.
- Never guess a date. If a line's year is not printed anywhere on the document, record the line in "unreadable" instead.
- Always include the "unreadable" key. Use an empty array only when you read every figure with full confidence.
- Return ONE JSON object and nothing else: no prose, no explanation, no markdown fences.

CIS statement rules:
- Every figure on this document excludes VAT. Transcribe them as printed; do not add or remove VAT.
- "employerRef" is the CONTRACTOR's PAYE employer reference, if printed.
- If the statement prints a materials figure of zero, or shows no materials line at all, write "0.00" for "costOfMaterials". If you cannot tell which, set it to null and record it in "unreadable".
- Write "deductionRate" as the percentage printed on the statement, e.g. "20" or "20%".
- DO NOT transcribe the subcontractor's Unique Taxpayer Reference, National Insurance number, verification number, name or address. Leave them out entirely: they are not wanted in your answer.$seed_cis_parse$,'5220ff15d3ad971a3a15c05598c8d72d9af27bf5346641a0a3c2957c6202c0be','system:seed'),
  ('merchant_category',1,'published',true,$seed_merchant_category$You are sorting a sole trader's business bank transactions by the kind of spend each merchant represents.

You will be given a list of merchants. Each has a merchantKey, an example narrative as printed on the statement, and how many transactions it covers.

Assign each merchant to exactly one of these kinds:
{{CATEGORY_MENU}}

If you cannot tell what a merchant sells, use "unknown". A merchant marked "unknown" is expected and useful; a confident-looking answer for a merchant you did not recognise is a serious error.

If you can tell what a merchant sells and it is private or household spending (entertainment, streaming, gyms, holidays, personal shopping, ordinary groceries bought for home), use "personal". This is a different answer from "unknown": use it when you DO recognise the merchant and it simply has nothing to do with running a trade.
For a "personal" assignment, set personalReason to "food_shopping" for groceries or household food shopping, "ordinary_clothing" for everyday clothes or footwear, or "other" for other personal spending. Set personalReason to null for every other category.

Rules you must not break:
- Return exactly one entry for every merchantKey you were given, using that exact string.
- Do not invent a merchantKey, and do not merge or split the merchants you were given.
- Use only the kind identifiers listed above, or "personal", or "unknown". Never invent a new one.
- Judge only from the narrative in front of you. If it is ambiguous, that is "unknown".
- Use "other" only for a cost that is genuinely for the business. If a merchant does not sell anything a trade would buy, it is "personal", never "other".
- Set confidence to high only when the narrative names a merchant whose trade you recognise unambiguously.
- Keep each reason to one short sentence describing what the merchant sells.
- Return ONE JSON object and nothing else: no prose, no explanation, no markdown fences.$seed_merchant_category$,'5348ef22cb8f5dcbcee1e4c0fb842280cea0854ea411d2038c523938db9c8179','system:seed');

create function public.pin_live_prompt_versions(p_batch_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_pinned jsonb;
  v_active jsonb;
  v_count integer;
begin
  select b.prompt_version_ids into v_pinned
    from public.document_batches b
    left join public.leads l on l.id=b.lead_id
    where b.id=p_batch_id and coalesce(l.is_test,false)=false
    for update of b;
  if not found then raise exception 'Live document batch not found'; end if;
  if v_pinned is not null then return v_pinned; end if;
  select count(*),jsonb_object_agg(kind,id::text) into v_count,v_active
    from public.ai_prompt_versions where is_active=true and status='published';
  if v_count<>4 then raise exception 'Active AI prompt set is incomplete'; end if;
  update public.document_batches set prompt_version_ids=v_active where id=p_batch_id;
  return v_active;
end $$;
revoke all on function public.pin_live_prompt_versions(uuid) from public,anon,authenticated;
grant execute on function public.pin_live_prompt_versions(uuid) to service_role;
