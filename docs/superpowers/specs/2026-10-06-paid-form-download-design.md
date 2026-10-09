# Paid Form download without previews or filing questions

Date: 2026-10-06

Branch: `feature/calculator-flow`

Status: Approved and implemented on `feature/calculator-flow`, 6 October 2026. Verification and local testing notes are in the implementation plan.

## Intent and agreed scope

Make Form the final payment and PDF download step. Customers see their exact
calculated refund and the price before paying, without receiving a PDF preview
or answering another questionnaire. Customers pay once to obtain an official
return pack containing their saved financial figures. They complete the blank
personal and filing fields themselves, check the pack, sign it and file it.

Gabriel approved the following design in this conversation:

- Remove the PDF preview entirely, including access through its API.
- Show the exact calculated refund, a one-time £99 download fee, and the
  three-month full-fee-refund guarantee in the top card.
- Remove all Form questions, including the declaration questionnaire and the
  entire Prepare your return flow.
- Leave personal details, unanswered filing fields and signatures blank in
  the paid PDF for the customer to complete after downloading.
- Keep the amounts and calculation explanation, collapsed by default.
- Prepare the PDF privately before charging and release it after successful
  payment. Customers who already paid retain access without another charge.

This work changes the existing final Form station. It does not add a new journey
station or move payment into Questions or AI review.

## Customer experience

The top card presents these items in order:

1. **Your calculated refund: £X.XX.** Use the saved case calculation's
   `overpaidPence`, formatted as GBP to two decimal places. This is a single
   calculated amount, not the earlier marketing estimate range or an amount
   reduced by our fee. The UI must not present it as an HMRC repayment decision.
2. **One-time PDF download fee: £99.** Make clear that payment buys the return
   pack and that the customer files it with HMRC themselves.
3. **Fee refund guarantee.** Display:
   “Claim a full refund of your £99 fee within three months of your filing date
   if HMRC pays you nothing or less than £99.”
4. A short explanation that the PDF contains the calculated figures and that
   the customer must complete the blank details, check it, sign it and file it.
5. Payment controls and the final action, **Pay £99 and download my PDF**.

Only card-payment details remain to be entered. Remove tax questionnaires,
declaration checkboxes, filing-details confirmation screens and the associated
Prepare your return wizard. Payment consent must not be recorded as acceptance
of the removed tax declaration.

Keep the existing calculation explanation on Form behind one accessible
disclosure, closed on every initial page load. Opening it reveals the existing
amounts, expense decisions and calculations. It does not fetch or display a PDF.
Keep the Questions correction link for customers who need to change a figure.

After a successful charge, offer a download and attempt the existing automatic
download. A visible download action remains available if the browser prevents
the automatic download. A returning paid customer sees the completed-payment
state and can download again without entering details or paying again.

The guarantee is customer-facing policy wording in this change. An automated
refund claims portal, HMRC repayment integration and automatic refund issuance
are outside this scope. Do not substitute authorization, payment or download
timestamps for the customer's actual filing date.

## PDF contents

Use the existing handwritten-identity return mode rather than inventing missing
answers. Populate the supported official forms using the same verified case
figures used to calculate the refund and the same explanation of those figures.

Leave the following blank wherever they appear, including headers:

- Full name, address, UTR, National Insurance number and date of birth.
- Repayment bank details and any other personal fields previously collected
  by Prepare your return.
- Filing questions whose answers are not already established, including
  trading-period questions, dependent accounting-date fields and TR2
  supplementary-page answers.
- Signatures and signature/filing dates.

Do not insert defaults such as “No” for unanswered questions. Do not copy a
previously saved filing draft's personal fields into this new pack. Retain known
business information and verified financial figures where the generator supports
them independently of personal details.

Reuse the handwritten pack's cover-sheet checklist. Ensure it describes every
field left for the customer and explains that other circumstances may require
additional supplementary pages. Remove claims that the customer has already
completed an online tax declaration, and instructions referring to the removed
wizard. The pack is ready to complete, check, sign and file, not already signed
or filed.

Already-paid historical artifacts retain their existing contents. This change
does not erase or rewrite a previously purchased return.

## Preparation, authorization and release

Both `/upload/[token]/return` and `/dashboard/return` use the shared close flow.
Both must use the same preparation and payment rules, differing only in their
ownership proof and existing route feature gates.

Before accepting payment, the server reloads the verified case and confirms that
its required financial answers are complete. It validates the existing supported
tax year, region, short-form turnover limit, loss restrictions and PDF template
availability. Missing personal details and unmade on-screen tax declarations
are allowed in this handwritten pack; unresolved financial answers are not.

Prepare and store the actual clean PDF privately before recording authorization
or charging. Reuse the existing prepared-artifact store and figure digest to
bind the PDF to the exact authorized snapshot. Preparation returns only status
and internal identifiers to the client, with no PDF bytes, HTML rendition,
storage link or signed download URL.

The authorization path must stop requiring client-supplied `filingDetails` for
this case-owned download flow. It constructs the handwritten preparation input
server-side from verified case data. Client-supplied figures, personal details,
fee amounts and artifact identifiers must not determine what is charged or
printed.

Download requires verified ownership, a matching authorized artifact and a
successful payment. A failed or pending charge releases no document. Paid
downloads return the bound artifact, rather than regenerating from later answers.
Keep existing idempotency and payment-recovery behavior so retries cannot create
a second charge for the same purchase. If a required artifact has expired or
cannot be loaded before a retry, recover it from the authorized financial
snapshot before taking money; never ask the customer for the removed details.

Remove the preview UI, its fetch hook and embedded/open-in-new-tab controls.
The existing `/api/upload/return-preview` route must serve no PDF for either
ownership type, including a direct request. Audit customer-facing PDF and HTML
response branches so preflight or an alternate format cannot bypass payment.
Customer journey download actions exist only on final Form.

## £99 pricing and existing payments

New purchases in this flow cost exactly 9,900 pence, regardless of claim size or
the former introductory/banded price. The top card, payment confirmation,
mandate and charge must agree on that amount.

Previously successful payments retain download access and are not charged again.
Existing failed or unpaid mandates carrying a different price must not silently
be charged at a higher amount: establish the £99 price and obtain the customer's
explicit final payment confirmation before charging. Preserve the stored amount
and historical charge record for completed purchases.

Keep environment billing and journey gates intact. This spec does not authorize
deploying, enabling billing in a disabled environment, charging real customers
as a test or refunding an existing payment. A disabled billing environment must
not accidentally release a new paid pack through a legacy free/no-charge branch.

## Existing components and boundaries

| Area | Responsibility after the change |
| --- | --- |
| `components/upload/ReturnCloseBody.tsx` | Shared offer, collapsed calculation explanation, payment, recovery and paid download; no preview or filing questionnaire. |
| `components/upload/ReturnCalculationExplanation.tsx` | Existing explanation preserved inside a disclosure that starts closed. |
| Token and dashboard return pages | Supply the verified refund and ownership context; enforce existing readiness and route gates. |
| `app/api/prepared-return/route.ts` and filing helpers | Prepare the handwritten paid artifact privately and release it only to a paid owner. |
| `app/api/dashboard/authorize/route.ts` | Prepare from server-owned figures without filing details, bind the artifact and authorize/charge once. |
| Billing setup, charge and retry paths | Consistent £99 price for new purchases, idempotent charges and recovery without filing questions. |
| `app/api/upload/return-preview/route.ts` | No customer-accessible preview output. |

Keep unrelated anonymous/administrative tools and pure printed-identity helpers
unless they expose an unpaid customer download path. The old wizard can remain
as reusable code where it has a legitimate independent caller, but neither
customer Form route may mount it. Update obsolete comments and path-scoped rules
to describe the new paid handwritten flow without weakening unrelated callers.

## Verification and acceptance criteria

- Both Form routes show the same calculated refund, £99 offer and guarantee.
- Neither route renders or requests a preview or asks any filing questions.
- The calculation disclosure starts closed and remains accessible by keyboard.
- New checkout setup and final charge agree on £99 across former pricing cohorts
  and both sides of the old refund-size price boundary.
- Direct preview requests and unpaid PDF/HTML/download requests return no document.
- Preparation failures refuse authorization and charging; unresolved financial
  answers return the customer to Questions.
- Generated PDFs contain the authorized financial figures while every designated
  personal, unanswered filing and signature field stays blank. Inspect actual
  generated PDF output as well as the preparation input.
- No tax declaration acceptance is fabricated when the questionnaire is removed.
- Failed/pending payment cannot download; a successful payment downloads the exact
  staged artifact. Refresh, repeated clicks and recovery do not charge twice.
- Existing paid customers can download without another questionnaire or charge.
- Run focused regression tests, the full test suite, type checking and production
  build. Exercise the private preparation/download flow in the local Cloudflare
  preview because storage and PDF-template access cross runtime boundaries.
- Browser verification covers the token and session flow, collapsed disclosure,
  failed-payment recovery and successful download using local/test fixtures.

## Review checkpoint

This is the written design for review, not implementation approval. After Gabriel
approves this spec, create the implementation plan through the writing-plans
skill and present the plan with execution choices. Product code changes begin
only after that plan has been reviewed and an execution method selected.
