# Quibo AI intake test corpus

**All documents are fictional specimens. They are not real claims.**

This archive contains actual PDFs and a JPEG, exact pence-based source oracles, negative fixtures,
and one `expected.json` per scenario. It was assembled from the repository's own specimen generators
plus clearly marked synthetic documents. No live Anthropic call, staging upload, authorization,
payment, or HMRC filing was performed when creating it.

`result_type` distinguishes published parser expectations from cases requiring a live model probe.
An AI classification is a proposal. A tax claim requires customer answers and independent app rules.
Do not use a model's first answer as the oracle for ambiguous spending.

Run `python3 00-manifest/validator.py` from the archive root. The validator checks file presence,
PDF signatures, all positive bank/card/CIS arithmetic, deliberate one-penny failures, and ZIP
integrity when the ZIP is provided as an argument. It does not establish model accuracy.

The twelve-month bank, CIS and card sets are specimen accounts with published parser expectations.
The card account is not asserted to be settled by the bank set; a separate matched bank/card pair
is in `04-categorization/02-card-settlement`.

The unfamiliar-merchant cases add 28 invented merchant entries (27 distinct names). Their human labels are stored outside the PDFs, so they do not prompt the model.
