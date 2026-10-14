# Oracle correction: 13 bank PDFs

The original `source_ground_truth.expected` and generator note describe the older 12-file cap. They are retained as import provenance. Current `config/uploads.ts` sets both bank and card caps to 13, so this collection must pass upload validation. The fourteenth file is the refusal boundary. This scenario checks upload acceptance without making 13 billed model calls.
