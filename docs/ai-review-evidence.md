# AI review evidence

The live statement and categorisation pipeline stores validated outputs, not a model's private reasoning or raw response. New output rows also store the model name, SHA-256 hashes of the prompt and response schema, and a rule version. Old rows have null protocol metadata because their exact request contract cannot be reconstructed safely.

## Admin review

- `/admin/ai-review` lists recent bank, card, and CIS parses. Open the source document in the case, select the parse result, and verify individual fields. Record the correct value, error type, evidence location, and a short note. Confirm a correct field too: positive examples are needed to measure precision.
- The existing merchant review table allows a correction with an error type and note. Each correction points to the proposal it replaced and to the original model proposal. Its conclusion still only changes the question asked of the customer; the customer must confirm it before it can become a claim. An unchanged model suggestion can be positively confirmed from that table.
- Review labels are annotations. They never rewrite parsed outputs, customer answers, calculations, or returns. If a label reveals a live claim error, correct that claim through its own approved path; labelling alone has no effect.

## Evaluation export

The admin-only `/api/admin/ai-review/export?kind=fields` and `?kind=merchants` endpoints return pages of up to 500 JSON records. Use `nextOffset` until it is null. Each page is audited before it is released; an audit failure withholds the download. Field records include the extracted and verified value, source row, model/protocol metadata, error type, reviewer note, and evidence location. Merchant records include the model baseline and correction or confirmation. The export does not include raw document files. It still contains personal financial information and needs the same access, retention, and erasure treatment as the source records. Nothing automatically sends these records to a model provider or uses them to retrain a model.

Prompt and schema hashes identify a request contract but cannot reproduce it alone. Keep the corresponding code revision available when analysing old runs. Bump `PARSE_RULE_VERSION` or `CATEGORIZE_RULE_VERSION` in `lib/ai/evidence.ts` when deterministic processing rules change. The categorisation rule version also carries a hash of the category registry and deny list.

The `ai_review_labels` table blocks edits to existing rows. Privacy erasure may explicitly delete a lead's labels; there is no cascading lead foreign key. Existing parsed and proposal tables have their own append-only restrictions, so the broader erasure process still needs a reviewed implementation.

While a feature branch runs against a database that has not yet received this migration, customer-facing parse and categorization writes retry without the new evidence columns, and proposal reads use the previous column set. This keeps the calculator and return available. Admin review writes require the new schema and remain unavailable until the migration deploys.
