# Running-balance source fixtures

Eight fictional GBP statements for May 2026, with 14 physical pages. Every page
is conspicuously marked `SYNTHETIC TEST DOCUMENT / NOT A REAL BANK STATEMENT`.
These internal fixtures contain no customer data. The original 22 provider-layout
fixtures in `11-current-bank-statements` remain unchanged.

`inputs/source.json` records independently constructed row truth, the PDF SHA-256
and the expected deterministic source-verification result. Regenerate with
`npx tsx scripts/ai-corpus/build-running-balance-fixtures.mts`.

| Fixture | Source verification expectation |
| --- | --- |
| 01-separate-columns | Verify separate IN/OUT and a separate Type column |
| 02-signed-reverse | Verify signed amounts in reverse chronological order |
| 03-headerless-continuation | Verify all three pages using consistent columns |
| 04-information-page | Verify ledger plus explicit information page |
| 05-page-gap | Reject inconsistent printed page numbers |
| 06-unknown-monetary-region | Reject an unclassified monetary line |
| 07-unclassified-page | Reject an unclassified extra page |
| 08-no-period | Reject absent printed statement period |

The PDF verifier tests also compare complete PDFs with deliberately faulty model
outputs: omitted earliest row, omitted net-zero pair, changed amounts/directions,
lost reference text and reordered rows. Agreement is ordered and exact; balances
never substitute for checking the source rows.

The initial verifier supports direct text tables with explicit dates, GBP,
account suffix, period and unambiguous columns. Images/Form XObjects and unknown
layouts safely reject. Verification concerns the supplied file, not authenticity
or whether the customer supplied every document. These examples cannot prove
compatibility with every possible bank statement format.

All eight cases are registered in corpus version 2.5.0 and run through the same live
AI Testing engine. Four must complete automatic source verification and
categorization (five source rows and three proposals each); four must safely
reject with no proposals. The no-period case may reject before local validation.
The source PDF and the parser response are separate inputs to the local verifier;
`source.json` is never used as a live success flag.

Rendering states that text extraction cannot safely validate (including invisible
text, overlays, clipping, opacity, optional layers, cropped pages and Type 3 fonts)
are outside this initial direct-text support. The source verifier's unit tests
cover these rejection cases with modified synthetic PDF bytes.
