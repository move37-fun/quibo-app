# AI intake specimen corpus

This directory holds fictional test documents and reviewed expected results. It has **85 registered scenarios and 183 PDFs**. The PDF bytes, source facts, scripted customer answers, and per-scenario `assertions.json` files are versioned together. The original Downloads folder is not needed at runtime.

`10-uk-bank-statements/` contains 22 user-supplied synthetic bank-layout PDFs. They are fake specimens, not authentic statements from the named providers. Their live staging runs are model probes; review parsed periods, balances, transaction rows, currency, and category proposals against each PDF before marking a provider case verified. Four known non-GBP or mixed-currency samples explicitly assert safe currency rejection.

For staging credentials, migration verification, and the first live run, see [the staging setup guide](../../../docs/ai-corpus-staging-setup.md).

`11-current-bank-statements/` adds 22 marked 2026/27 GBP fixtures (60 pages), one per historical layout. Their independent ledgers and exact transaction/category assertions require successful reconciliation and seven merchant proposals. Historical rejection probes are unchanged. Generate with `python scripts/ai-corpus/build-current-bank-fixtures.py` in an environment containing PyMuPDF 2.1. The generator uses only committed historical PDFs; Downloads originals are never modified. Every generated page is prominently marked and all account data is fictional. Per-layout reconstruction deviations are recorded in `layout.json`. Bank names identify tested specimen layouts, not universal format support.

## Commands

```bash
npm run corpus:validate
npm run corpus:refresh-hashes -- --id 02-parser-formats/03-phone-photo
npm run corpus:local
npm run corpus:run -- --id 09-van-finance/01-bank-card-payments --max-model-calls 20
npm run corpus:run -- --all --max-model-calls 300
npm run corpus:update-derived
```

`corpus:run` requires the staging-only `AI_CORPUS_URL` and `AI_CORPUS_RUN_TOKEN`. It creates a test case for each PDF and an additional grouped case where documents interact, uploads the original PDF bytes, runs the parser and categorizer, applies scripted answers, and compares canonical actual JSON with the reviewed assertions. It writes `actual.json`, `diff.json`, and `summary.md` per scenario under `.superpowers/ai-corpus/reports/`; a restart resumes from `.superpowers/ai-corpus/journal.json`. A failed, blocked, or unreviewed result exits nonzero. Raw model responses are private artifacts. Do not publish them or add them to this corpus.

The van-finance scenario contains a bank and card PDF. The UI asks **“Is the van on finance?”** and then **“Who is the finance with?”**; the provider name can badge a likely bank payment. A badge does not select a payment or make a tax claim. The scripted answer selects three lines and applies 20% private use. A mileage alternative is in `inputs/mileage-answers.json`. The fixture tests statement parsing, categorization, provider matching, card settlement exclusion, payment selection, and recompute independently.

## Updating expectations

Changing a PDF, assertion, or scripted customer answer starts a new run; an interrupted run of the same version resumes from its saved IDs. The explicit model-call budget applies to the selected current versions.

The phone-photo JPEG is a separate transport probe: it passes when the PDF-only upload rejects the image and the legacy image request block accepts its bytes. The app does not offer JPEG upload or grade the transcribed OCR numbers in this case.

After reviewing an imported specimen change, refresh only its registered byte inventory with `npm run corpus:refresh-hashes -- --id <scenario>`, then run validation. This accepts changed bytes; it does not verify their meaning.

Edit source facts or merchant labels only after checking the PDF or reviewed requirement. Regenerate the van PDFs with `tsx scripts/ai-corpus/build-van-fixture.mts` after changing its printed facts, then run validation. Calculation changes use `npm run corpus:update-derived`; this writes candidate `assertions.json` files and a field-level `diff.json` under `.superpowers/corpus-derived-candidates/`. Review the candidate and copy it into the corpus in a separate PR. This command never reads model output and never edits checked-in expectations. CI uploads candidates on PRs and opens a review PR after a change reaches `develop`; only an approved merge accepts a new financial baseline.

The scheduled/dispatch workflow runs the entire live suite only against staging, with a strict model-call budget. CI PR checks run the static validator and local negative scenarios without model calls. Staging needs the scoped runner token and the private report migration before live use. Prompt or model changes produce differences; they do not refresh expected results.

Historical oracle maintenance (3 November 2026): exact bank transaction objects now explicitly include `runningBalancePence: null` where source tables have no running-balance column. The balance-forward series instead asserts all 349 printed row balances and restores source narratives previously clipped by two characters. Historical Halifax and Co-operative probes require independent balance evidence; the valid gap-set categorizes only its available ledger and retains partial-coverage semantics. These source-reviewed corrections do not modify PDFs or relax the comparator.

`12-running-balance-statements/` adds eight marked 2026/27 GBP PDFs (14 pages)
without printed endpoint balances. Four require automatic independent source
verification and categorization; four require safe rejection. Results explicitly
report `running_balances_verified`, never full `reconciled`. The complete corpus
now has 93 scenarios and 191 statement/input PDFs (excluding the recipe PDF).

`13-bank-pdf-graphics/` adds four marked fictional 2026/27 PDFs (11 pages).
Two must complete exact running-balance source verification and categorization;
two must safely reject covered amount text or altered regulatory artwork. These
exercise Type3 vector fonts, opaque graphics, centered narratives, prefixed GBP
columns, summaries, an empty pot page and complete regulatory-page classification.
The current release set is 34 PDFs: 22 endpoint-reconciled positives, six
source-verified running-balance positives, and six explicit negative cases.
This corpus demonstrates only the represented layouts, not universal bank support.
