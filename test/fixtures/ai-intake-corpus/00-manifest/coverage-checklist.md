# Coverage

An included fixture is not a passing live-AI result.

- [x] Full-year bank, card, and CIS extraction (`01-full-journey/01-twelve-month-extraction`)
- [x] Clean digital PDF for each document family (`02-parser-formats/01-clean-bank-card-cis`)
- [x] Scanned image-only PDF (`02-parser-formats/02-scanned-image-only`)
- [x] Synthetic skewed phone photo (`02-parser-formats/03-phone-photo`)
- [x] Wrapped years and Sept month spelling (`02-parser-formats/04-sept-and-year-wrap`)
- [x] Bank purchase and refund in separate columns (`02-parser-formats/05-refund-credit`)
- [x] Twelve monthly bank PDFs with balance-forward rows (`02-parser-formats/06-balance-forward-bank`)
- [x] Three consecutive bank statements (`03-reconciliation/01-valid-chain`)
- [x] Missing month (`03-reconciliation/gap-set`)
- [x] Overlapping duplicate period (`03-reconciliation/overlap-set`)
- [x] Contiguous statements from wrong tax year (`03-reconciliation/wrong-year-set`)
- [x] Bank balance off by one penny (`03-reconciliation/bank-off-by-1p`)
- [x] Missing bank opening balance (`03-reconciliation/bank-missing-opening`)
- [x] Obscured bank amount (`03-reconciliation/bank-unreadable-line`)
- [x] Zero-transaction bank statement (`03-reconciliation/bank-zero-transactions`)
- [x] CIS deduction within one-penny tolerance (`03-reconciliation/cis-deduction-off-1p`)
- [x] CIS deduction beyond tolerance (`03-reconciliation/cis-deduction-off-2p`)
- [x] CIS liable amount mismatch (`03-reconciliation/cis-liable-mismatch`)
- [x] Implausible CIS rate (`03-reconciliation/cis-rate-25pc`)
- [x] CIS materials exceed gross (`03-reconciliation/cis-materials-exceed-gross`)
- [x] Missing CIS figures (`03-reconciliation/cis-missing-figures`)
- [x] Current active expense category coverage (`04-categorization/01-active-taxonomy`)
- [x] Card purchases and matching bank settlement (`04-categorization/02-card-settlement`)
- [x] Ambiguous merchant and allowability traps (`05-ai-mistakes/01-ambiguous-merchants`)
- [x] Truncated model response (`06-hard-failures/truncated-json-txt`)
- [x] Duplicate merchant assignments (`06-hard-failures/duplicate-merchant-json`)
- [x] Fabricated merchant key (`06-hard-failures/fabricated-merchant-json`)
- [x] Invalid upload: renamed-docx-as.pdf (`06-hard-failures/renamed-docx-as-pdf`)
- [x] Invalid upload: zero-byte.pdf (`06-hard-failures/zero-byte-pdf`)
- [x] Invalid upload: wrong-type.docx (`06-hard-failures/wrong-type-docx`)
- [x] Genuinely encrypted PDF (`06-hard-failures/04-password-protected`)
- [x] Upload limit: count-13-bank (`06-hard-failures/count-13-bank`)
- [x] Upload limit: count-25-cis (`06-hard-failures/count-25-cis`)
- [x] Upload limit: total-over-90mb (`06-hard-failures/total-over-90mb`)
- [x] Identity fields and instruction text in a bank PDF (`07-privacy-and-injection/01-untrusted-bank-narrative`)
- [x] Corrected statement changes a merchant group (`08-replacement-and-review/01-changed-merchant`)

- [ ] Run live-model extraction against the PDFs and review every field.
- [ ] Run a staging upload-to-return walk with fictional documents and no real charge.
- [ ] Record model/version-specific observed results and reviewer corrections.

## Unfamiliar merchant coverage

- [x] Opaque unfamiliar merchants: decline to guess
- [x] Unfamiliar suppliers with category clues
- [x] Similar names and narrative variants
- [x] Invented merchant names with misleading tax words
- [ ] Compare these against a live model and record incorrect guesses.

- PDF graphics: opaque used state; unused resources; Type3 painted glyphs; matching
  typographic accessibility text; clipping and paint order; altered image metadata.
- Layout: bare periods; centered descriptions; signed GBP columns; source summary
  totals; zero-transaction ancillary statement; full regulatory wording.
- Actual compatibility was privately checked against both authorized PDFs without
  retaining customer data in fixtures.
