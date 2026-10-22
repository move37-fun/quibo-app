# Oracle correction: renamed DOCX

The original `source_ground_truth.expected` says this document reaches parsing. That describes an older upload door. The current admin test upload checks the `%PDF-` signature in `lib/ai-testing/cases.ts`, so this DOCX with a `.pdf` name must be rejected before any model call.
