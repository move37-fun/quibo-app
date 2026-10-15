# Financed van, bank and card specimen

The PDFs are fictional, reproducible source documents. The bank has one finance line identifiable by its wording and a second line identifiable only after the customer names Cairnbridge Fleet. Quayridge Capital stays unfamiliar, and Motor Market Parts is not a finance payment. The Barclays card settlement on the bank is excluded while the card purchase remains available for explicit review.

The current product asks **“Is the van on finance?”** and then **“Who is the finance with?”**. A deterministic payment matcher adds a finance badge after that answer. The AI categorizer does not receive the answer and does not select payments; an explicit finance narrative may be proposed as motor spending or held as unplaceable. Every motor payment starts unticked; the customer chooses the work payments, and the saved private-use percentage reduces the selected actual costs. The mileage alternative excludes those actual costs.

Run `npx tsx scripts/ai-corpus/build-van-fixture.mts` after changing `expected.json`. Review the resulting PDF text and hash changes before committing.
