# Rich's specimen — the personalised expense form's golden master

⛔ **FICTIONAL SPECIMEN DATA. It must never be usable as a real claim.** Every file here carries
`"isSpecimen": true` (or, in `customer-answers.json`, an explicit `context` line saying so). Do not
strip those markers, and do not copy figures out of here into any customer-facing surface.

⛔ **`POST /api/dashboard/authorize` does NOT refuse a specimen case — this file used to claim it
did.** `buildExpenseForm` sets `isSpecimen` and **nothing reads it**; the guard was deliberately
deferred because "there is no route by which a real case is marked specimen, so a guard would
today be unreachable code" (the implementation plan's §16). That premise no longer holds: a tester
running this corpus through the journey **is** that route, which
[docs/document-intake-test-plan.md](../../../docs/document-intake-test-plan.md) §9 finding 6 now
does. So **never drive this corpus through authorise on production** — nothing will stop you, and
the type comments still say `"Blocks authorisation"`.

## Provenance

Rich's handover pack, emailed 4 September 2026 (`quibo-gabriel-email-pack.zip` →
`quibo-gabriel-handover/`), version 3.3. Derived from twelve specimen bank-statement PDFs and
twelve specimen CIS statements covering 6 April 2025 to 5 April 2026.

| File here | In the pack |
| --- | --- |
| `bank-form-input.json` | `quibo-bank-form-input.json` — ten grouped, source-linked payment groups plus saved answers |
| `customer-answers.json` | `quibo-sample-input/customer-answers.json` — the demonstration answer set |
| `bank-form-output.json` | `quibo-bank-form-output.json` — the form Rich's reference module generates from the input, kept as a cross-check on our own card shapes |

| `bank/*.pdf` | `quibo-sample-input/bank/` — twelve specimen bank statements, one per CIS month |
| `cis/*.pdf` | `quibo-sample-input/cis/` — twelve specimen CIS statements |

The 24 PDFs (~1.6MB) are committed **as a parser test corpus**. They are the only documents in
this repo with published expected extraction values, and the parse prompt has never met a real
document — quibo-live has run zero parses of any kind, so the first production parse would
otherwise be the first proof the prompt works. Exercising them is a **pre-launch step, not CI**:
it needs a live model call. See the design doc's §15.

Expected values for that exercise, from the question-rules doc §12:

| Check | Value |
| --- | --- |
| Bank transactions | 95 |
| Total credits | £33,600 |
| Total debits | £31,936 |
| Opening / closing balance | £5,400 / £7,064 (movement £1,664) |
| CIS gross / deductions / net | £42,000 / £8,400 / £33,600 |
| CIS stated materials | £0 |

⚠️ Two extraction quirks Rich flags explicitly: the statements contain **wrapped date years**
and the month spelling **"Sept"**. All twelve match his extraction reference only after both are
handled, so a mismatch there is a parser bug, not bad fixtures.

⚠️ These PDFs carry **specimen/test markers in the documents themselves**. A production run must
detect them and refuse to treat the result as a real claim.

## Why these are committed

`bank-form-input.json` plus `customer-answers.json` are the authority for the one number this
feature has to reproduce. From the question-rules doc §12:

> From the customer's current answers, tools/materials contribute £10,200 and the phone £319.20
> to the illustrated draft: **£10,519.20**.

and, held out of that total:

- the van's **£1,488** — until the previous method *and* the split basis are resolved.
  ⚠️ Its 80% work-use answer **is** present; that alone is not sufficient.
- Arco's **£372** — until the clothing type is known
- the accountant's **£540** — until the service split is established
- the food **£300** — a *group-level* estimate across Tesco, Greggs and Subway. Never assign it
  per-transaction and never sum it three times.
- homeworking at 5 hours/month — below the 25-hour floor, so **no** flat-rate amount

Statement-level sanity values from the same section, for the parser exercise: 95 bank
transactions; credits £33,600; debits £31,936; opening £5,400; closing £7,064; CIS gross
£42,000, deductions £8,400, net £33,600, stated materials £0.

## Why this directory is excluded from Biome

`biome.json` carries `"!test/fixtures/rich-specimen"`. These three JSON files are **verbatim
third-party artifacts**, and their whole value is being byte-identical to what Rich sent — a
reformat would quietly turn the authority record into our paraphrase of it. Biome's formatter
wanted to collapse nine `merchants` and `options` arrays onto single lines; that is a
disagreement about our house style, which does not apply to someone else's file.

⚠️ A consequence worth knowing: the PostToolUse quality hook exit-codes on edits inside
Biome-ignored directories (it reports "0 files processed", which is not a failure). If you ever
edit a file here the edit still applies — but you should not be editing these files at all.

## Reading the input

Ten groups. `not_expense` (owner drawings, CIS receipts) and `excluded` (a Self Assessment tax
payment, a parking fine) produce no card. `answers` on a group is a *saved* answer, and a saved
answer still renders as an editable field — it is `vehicleType` and `arrangementEstablished`
that suppress a question outright, not the presence of an answer.

⚠️ **Do not prefill a new customer from this file.** Rich, §5 of the rules doc: *"Do not prefill
new customers with the specimen's 80% van use, 70% phone use, £300 food estimate or five
homeworking hours."*

Design: [`docs/superpowers/specs/2026-09-08-personalised-expense-questions-design.md`](../../../docs/superpowers/specs/2026-09-08-personalised-expense-questions-design.md)
