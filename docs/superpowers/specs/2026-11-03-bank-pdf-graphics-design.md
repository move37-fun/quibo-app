# Ordinary PDF graphics in automatic bank source verification

Status: repair within the approved automatic source-verification design. Gabriel
explicitly requested the defect fixed on 3 November 2026 after both actual PDFs
were rejected. Implementation and release authorization remain in force. No new
human approval, model, external processor, or financial evidence policy is added.

## Problem and acceptance

`requireVisibleTextPage` rejects the presence of graphics resources, even unused
ones. It also rejects all painted rules/backgrounds through a lexical regex. The
two authorized documents contain ExtGState; one also contains XObject resources.
The saved parses contain 191 and 70 rows. A resource inventory alone cannot tell
whether those objects affect the transaction table. The actual files must be
reopened through governed admin file access and examined before declaring their
layouts supported. The prior private scratch copies were correctly deleted.

Retain the approved contract in
`2026-11-03-bank-running-balance-validation-design.md`: independently enumerate
all source rows, exact ordered comparisons, exact integer-pence arithmetic,
printed period/currency/account identity, immutable versioned evidence, bounded
execution, automatic categorization, and safe refusal of ambiguous evidence.
Missing CIS is separate. Do not claim the customer is ready for Questions merely
because bank processing succeeds.

## Approaches and selected implementation direction

Removing visibility checks would accept invisible/covered ledgers and is rejected.
Adding a rendering/OCR service would change the approved processing architecture
and is unnecessary unless actual file evidence demonstrates a need. Keep the
installed LibPDF geometry extractor and replace blanket resource screening with
a bounded interpretation of the graphics operations actually used.

This technical choice is the builder's call within the existing local-PDF design,
not a claim Gabriel selected a particular implementation algorithm.

## Boundaries

- Tokenize PDF syntax correctly: comments, literal/hex strings, escaped names,
  arrays and dictionaries are operands, never accidentally interpreted as paint
  operators. Combine Contents streams before tokenization.
- Resolve only invoked resources. An unused resource cannot hide a transaction.
  Support normal fully opaque graphics state; transparency, masks, unusual blend
  modes and unknown state effects remain explicit refusals until implemented.
- Track save/restore, transformations, colors, text rendering mode, path geometry
  and rectangular clips. Ordinary rules and backgrounds can pass only when the
  resulting text stays visible. Covered, clipped, transparent, off-page, white-on-
  white, and unsupported-font transaction evidence must remain rejected.
- Preserve paint order. Later paint must not obscure extracted evidence. Earlier
  backgrounds must have supported contrast with text. Bounds may be conservative
  but must not become an unconditional whole-page graphics ban.
- The extractor must not silently omit text in Form XObjects. Invoked Forms need
  complete supported traversal or refusal; images touching a transaction region
  remain unsupported. Decorative image handling requires evidence from the actual
  documents and a reviewed explicit boundary, not a bank-name or image-size guess.
- Establish text-object geometry with the installed extractor; no copied third-
  party internals or private runtime API. Preserve original bytes and hash. Any
  temporary in-memory content views must be restored and cannot become evidence
  of a modified source file.
- Keep existing 15 MB/200 page/1M character/10k row limits and explicit decoded
  stream, operator, nesting and extraction-work caps. Prove runtime costs with
  representative multipage fixtures and the Cloudflare Worker.
- If actual tables expose a separate generic layout defect, reproduce it with
  fictional synthetic data before changing header/cell/footer parsing. Never
  change source text or parsed rows merely to make their comparison pass.

## Versioning and historical recovery

Change the validator version consistently in application and database consuming
functions through an additive migration. Old rejection/history remains immutable;
the new version is a new snapshot. The existing audited Resume automatic checks
action must accept eligible saved parses under that new version without a model
reparse or budget reset. Stale verified evidence/proposals remain unusable.

## Proof and release

Use conspicuously marked synthetic fixtures for opaque state, ordinary rules and
backgrounds, actual encountered layout cues, and negative occlusion/opacity/clip/
omitted-region cases. Add permanent corpus cases with expected results and hashes.
Run original 30 plus new cases through the live staging engine and inspect all
actual outcomes. Run a fresh synthetic automatic case and historical version
recovery with no parser resend. Full tests/lint/typecheck/build, Worker runtime,
independent review and existing production approval/deployment gates still apply.

The decisive compatibility check is the two authorized actual documents, privately
tested and then processed through the governed production UI. Do not stop at green
synthetic fixtures and call the customer fixed. No customer PDFs, transcriptions,
names, account identifiers, merchants or amounts enter permanent fixtures or logs.

## Actual-file evidence and reviewed boundaries

Governed file access is available again; both downloaded hashes match canonical
records. Both documents use normal opaque ExtGState and Type3 vector glyphs with
ToUnicode mappings. Each Tj contains one source code, with explicit positioning.
The first contains 12 transaction pages, an explicitly empty pot statement and
an FSCS information page. The second contains four transaction pages and an FSCS
information page. The only raster image is the standard FSCS logo on that page.
No private identifiers, amounts or transaction descriptions are recorded here.

The independent builder review required these refinements:

- Match the number of decoded source codes to contiguous unique integer
  `sequenceIndex` records. Synthetic inter-word spaces are not source codes.
  A code can map to several Unicode characters, so Unicode length is irrelevant.
  Missing fonts, unmapped codes, malformed Identity Type0 strings and untraversed
  Form text refuse instead of disappearing from the source enumeration.
- Interpret used Type3 CharProcs, including FontMatrix and text/page transforms,
  and compute actual painted glyph bounds. Declared d1 bounds and LibPDF's advance
  boxes alone do not prove ink exists or stays within the claimed box. Blank
  non-whitespace glyphs, hidden paint and out-of-bounds glyph paint refuse.
- Permit an inspected immutable nonfinancial regulatory-logo definition, with
  provenance and a fingerprint of its complete rendered definition (including
  dimensions, color space, decode/mask dependencies and pixel bytes). This is an
  asset check, not bank-name dispatch. Unknown images remain unsupported. Require
  placement only on positively classified information pages and no interference
  with any evidence-bearing text, including period/account/page cues. Changing
  image metadata or pixels must invalidate the match.
- Classify empty ancillary statements using an explicit no-transactions assertion,
  zero source summary values and a source period inside the main period. Nonzero
  or unexplained ancillary financial regions refuse. Information pages require
  explicit recognized regulatory text; zero model rows or a logo is insufficient.

The reviewer concluded this retains completeness without adding OCR or requiring
a new product decision. It extends the approved local verification implementation;
it does not change the evidence policy or introduce staff approval.
