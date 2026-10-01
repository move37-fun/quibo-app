# Autonomous Calculator Close: 2025/26 Design

## Intent and boundary

An eligible subcontractor starts at the calculator input, captures a lead, uploads relevant 2025/26 CIS and bank/credit-card documents, checks AI-extracted information, answers every required question, verifies a populated return, pays, and receives the final PDF without staff intervention. Earlier uploads for the same claim count. Other tax years and return types are outside this release. An unsupported case receives a precise explanation before payment; the app never guesses a tax rule or produces an incomplete filing pack.

AI extracts source-document facts and proposes categories. The customer confirms facts and work use. Pure, signed-off rules calculate the tax figures. AI output never supplies an authoritative tax decision or PDF field directly.

## One case, one calculation

The server derives a readiness result from the current 2025/26 case: processing, customer action needed, unsupported, transient failure, or ready. It distinguishes a pending CIS confirmation, unanswered question, missing or unreconciled document, unsupported form, withheld deduction, and unsupported tax treatment. A ready result carries the exact inputs and figures used by preview, authorization and filing. New uploads or changed answers invalidate readiness and require a new review before payment.

The PDF uses the existing official SA100/SA103S templates and exact box mapping. It includes a calculation appendix that names each answered question, document-derived source, claimed expense category and formula/box total. Raw bank statements and CIS documents remain separate records; they are not attached as HMRC filing pages. Before payment the same financial pages are watermarked and omit identity. After payment the final PDF is generated from the authorized snapshot and the customer's validated identity fields.

## Close and payment

The customer answers the filing-eligibility and SA100 identity questions before any charge. The server validates them without releasing a clean PDF. The customer then authorizes the frozen figure and pays. A saved authorization is not proof of payment: for a chargeable case, the clean PDF and online handover require a server-confirmed successful payment. A pending charge waits; a failed charge offers a new card and retry without creating a second authorization or double charge. A free cohort bypasses only the payment requirement. On successful charge, the browser automatically requests and downloads the clean PDF. The page also retains a manual download control for browser download restrictions and retries. Re-entry can ask for identity again without staff, preserving the current no-identity-at-rest design.

## Error behavior

Processing leads to progress; customer-fixable states link to the relevant step; unsupported states explain the unsupported rule or form and take no payment; transient failures offer retry. The generic "needs one of us" 409 message is removed from the autonomous path. Unsupported cases cannot be pushed through by a staff override or a browser-only flag.

## Verification

Tests cover each readiness reason, preview/paid figure equality including disposal box 10, every populated PDF field, missing/changed source evidence, unsupported form answers before charge, failed and pending payment, successful automatic download, and a complete local browser journey. Run unit tests, typecheck, lint, build, and a Cloudflare preview for Worker-facing changes.
