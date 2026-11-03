# Admin chat refresh

## Intent

Make the admin inbox feel closer to the supplied Admincn chat template while retaining Quibo's real WhatsApp and SMS workflows. This is the first change in a broader admin dashboard review, so use a dedicated, reusable admin-dashboard branch and worktree rather than a chat-specific short-lived checkout.

## Goals and boundaries

- Remove the inbox card shadow.
- Animate opening a thread on mobile with the reference's horizontal slide, and give desktop thread selection a restrained entry transition. Respect reduced-motion preferences.
- Replace the separate mobile back bar and thread header with one header containing an icon back button on mobile, contact identity, window status, lead link, and existing dismissal action.
- Start every selected thread with WhatsApp selected, including when its 24-hour free-form window is closed. Keep template sending and SMS as explicit alternatives.
- Restyle the message composer toward the reference's borderless textarea and compact toolbar, reusing Quibo controls and preserving its confirmation step, errors, channel selection, and template mode. Do not add demo-only attachment, emoji, or formatting actions without working backend support.
- Preserve URL-selected conversations, browser Back behavior, accessibility, and send safeguards.

## Approach

Chosen: adapt the reference layout and motion to the existing inbox components. This keeps the real thread data and send flow while matching the template where its behavior fits. A direct component copy would bring demo-only features and conflict with Quibo's channel rules. A purely cosmetic CSS pass would leave the duplicate mobile header and miss the chat-opening behavior.

## Implementation shape

Use a broad `admin-dashboard` branch and dedicated worktree for this and later admin changes. Keep the page's server-side inbox loading and URL selection. Consolidate the back control into `ChatThreadHeader`; make the chat panes animate on mobile entry and the selected thread animate subtly on desktop. Apply transition classes only where they do not obstruct pointer or keyboard interaction, with reduced-motion handling. Update the existing composer layout and shadcn controls without changing the API or message model.

## Verification

Run focused chat tests, lint, typecheck, and the repository's required build checks. Start a development server from the new worktree and leave its URL available for live review. Verify the interaction in the dedicated Edge test profile at desktop and mobile widths; capture review screenshots using synthetic data and share their full paths.
