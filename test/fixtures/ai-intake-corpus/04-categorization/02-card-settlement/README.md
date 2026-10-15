# Card purchases and matching bank settlement

**SPECIMEN — NOT A REAL CLAIM.**

The bank and card PDFs are monthly statements for May 2025. The bank statement
identifies a business current account and uses bank balance labels; the card
statement uses credit card labels. The bank bill payment must be excluded while
the two card purchases remain available for customer confirmation. After the
scripted confirmation, the total must be £500, not £1,000.

Edit `inputs/bank-source.json` and `inputs/card-source.json` together with the
matching facts in `expected.json`, then run
`npx tsx scripts/ai-corpus/build-card-settlement-fixture.mts`. Review both
extracted PDFs before accepting the refreshed hashes.

Expected result type: `expected`. See `expected.json` for the assertions.
