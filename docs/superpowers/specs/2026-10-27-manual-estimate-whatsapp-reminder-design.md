# Manual estimate WhatsApp reminder

## Intent

Give staff a manual way to remind calculator signups who have uploaded no documents to continue their Quibo case. The customer receives their name, the same estimated refund range shown in the existing estimate flow, and a private upload link. No scheduler or automatic follow-up is added.

## Goals and limits

- Add the requested wording as a new English (UK), body-only Utility WhatsApp template. Put the private upload URL above the paragraph so “link above” is true. Use three positional variables: first name, refund range, link.
- Keep the existing admin template picker as the sole send surface. Make it available whether the 24-hour reply window is open or closed, on both the WhatsApp inbox and lead detail. Staff can choose **any** approved Utility text template; the new reminder is one choice in that list.
- On a lead's Messages tab, fill this reminder's variables from server-side lead data when the lead is a calculator signup, has no uploaded documents, and has a positive, supported estimate. Use `loadDeclaredMonthlyPay` and `declaredEstimateFrom`, with the same low-to-high GBP range used by calculator intake. Reuse a live upload token where possible; mint one when needed, through an authenticated admin route. Never put a private token in server-rendered HTML or audit metadata.
- Show the fully rendered body, including URL, before the first confirmation click. Preserve the existing second “Confirm send” click and the server's approved-template, consent, STOP, test-lead, and audit checks. Staff can edit variables before confirming. The amount variable contains the full formatted range (`£1,200 - £1,800`), so the body does not add a second pound sign.
- If lead data, document status, amount, or link cannot be established, leave the fields for manual entry and show why the reminder was not filled. Do not insert a sample refund amount or dead link. The general Utility picker must still work.
- Confirm provider acceptance with a synthetic or allowlisted recipient where available. A real customer message is not part of testing.

## Constraints

The WhatsApp 24-hour window requires an approved template for this follow-up. The admin picker reads approved Utility text templates from the active provider (Meta or Twilio); code alone cannot make a pending template sendable. Quibo's Meta templates are submitted to the separate Quibo WABA and may await approval. The selected provider and sender must stay bound to their configured environment. An upload token is a credential and must remain out of logs and audit metadata. `WhatsApp` opt-out is enforced by the existing send route.

## Approaches

1. **Chosen: existing picker with a prepared reminder.** Add the template to the provider, fill its variables for eligible lead records, and retain the existing preview and confirmation. This fits the current workflow and keeps all approved Utility templates available. It requires a narrow data preparation route for the private link.
2. A dedicated “Send estimate reminder” action on the lead page. This could minimize staff input, but adds another send surface and was declined in favor of the picker.
3. A manual-only template with staff typing all fields. This needs less code but makes a wrong refund or copied link more likely, so the picker will prefill eligible records while leaving editing possible.

## Implementation shape

Add a versioned template payload beside the existing calculator templates and extend the submission script to select it explicitly, avoiding resubmission of signup templates. Give the template a stable name that the picker recognizes for preparation; never infer variable meaning from arbitrary Utility templates. Add a guarded admin endpoint that looks up the lead and current document state, calculates the range, obtains the same lead's live upload URL, and returns only the three values to the authenticated lead-detail composer. An unknown/unreadable state cannot claim “no uploads.” Show the template picker in open as well as closed reply windows; keep free-form replies restricted to open windows. The picker fills the values only for this template, displays the rendered body and link, and sends through the current `/api/admin/whatsapp/send` route. The route still revalidates that the selected template is approved Utility text at send time.

## Verification

Unit and route tests cover eligibility, the exact wording and variable order, range matching, token reuse/mint, no sample values on missing data, generic Utility templates remaining selectable, preview before confirmation, and all existing send guards. Run the documented test, lint, typecheck and build gates, then verify the lead-detail picker in the dedicated Edge profile at desktop and mobile widths and capture screenshots. Submit the provider template and check its approval status. If approval or an allowlisted sender is unavailable, report provider acceptance as unverified rather than claiming a message was delivered.
