# Three offer videos

## Intent

Show each Campaign 3 lead the explainer for the price and service they were offered. Use the three approved MP4 files Gabriel supplied on 9 November 2026. The £49 and £149 videos belong in their existing offer-page hero. The £99 video belongs above the upload area on the existing private Documents page reached from Ad1's WhatsApp link. Keep later video changes possible through Quibo admin without a code deployment.

## Current state

- Both paid offer pages, public and tokenized, render `OfferHeroMedia`, but all four routes read one `offer_hero_video` URL. Admin can enter only one YouTube/Vimeo URL, so the paid offers cannot have different videos.
- The £99 ad opens the tokenized Documents journey, which is shared with other leads. It has a general journey walkthrough button but no offer video. Intake persists the paid offer as a billing cohort; it does not persist an equivalent marker for Ad1.
- The supplied files are H.264/AAC, 1920 × 1080 MP4s, approximately 8.6 MB (£49), 9.5 MB (£99), and 7.3 MB (£149).

## Goals and boundaries

- Match £49, £99, and £149 videos to the exact offer flow on desktop and mobile, including the paid offers' public and private variants.
- Show the £99 video only for leads mapped to Ad1 by the trusted server-side ad configuration. Unknown or unmapped ads retain their existing journey and message fallback.
- Preserve the current private-link, consent, checkout, and upload behavior. Video failure must never block the primary action.
- Keep an admin URL override for **each** offer. Clearing an override restores that offer's supplied MP4. Do not introduce an admin MP4 upload flow in this release.
- Do not change or edit the supplied video content, pricing, or payment terms. Do not send a private token to a video provider.
- Existing leads without a stored offer marker retain their current Documents page. No historical ad-attribution backfill is part of this launch; the campaign has not yet sent real leads through this new mapping.

## Approaches

1. **Chosen: ship the three MP4s as Quibo static assets, with per-offer admin URL overrides.** This puts the supplied videos on the site in the launch deployment. Staff may later paste a public YouTube/Vimeo URL for any one offer without redeploying. Replacing a bundled MP4 itself would require a deployment.
2. Host all three on YouTube/Vimeo first and store three admin URLs. This avoids bundled assets but requires an external upload and public playback verification before launch.
3. Add direct video uploads to Quibo admin with a media bucket. This allows later MP4 replacement without a deployment but adds storage, upload, access, and operational work before the campaign.

## Design

1. Place the three files under a stable `/videos/` static path. Use an HTML video player for the local MP4s with controls, a poster, and metadata-only preload. Keep the existing click-to-play YouTube/Vimeo embed for overrides. The player must be keyboard accessible, show a useful fallback if media fails, and never autoplay with sound.
2. Replace the shared offer-video setting with three keyed settings (`upfront_49`, `when_ready_99`, `guided_149`). Migrate any existing shared URL to both paid offers so an existing admin choice is not silently lost. The admin screen edits and previews each key independently; an empty override means that offer's bundled MP4. Keep admin writes authenticated and audited.
3. Resolve the selected offer at intake from the already trusted Meta form and ad mapping, then persist a nullable marketing-offer marker on the lead. Only the known Ad1 mapping sets `when_ready_99`; the default/unknown-ad path leaves it null. The paid mappings set their corresponding markers as well. This marker is presentation context, not billing authorization.
4. The £49 and £149 public and tokenized routes each load their own video setting. The tokenized £99 Documents route passes the £99 video only when the resolved lead carries `when_ready_99`. Both stepped and unstepped token routes use `CisStepBody`, so the visible placement is defined once. Expired links and unrelated customers do not get the offer media. The general journey walkthrough remains a separate help control.
5. The player uses Quibo's existing hero dimensions, brand tokens, and responsive spacing. On Documents it sits between the step header and the upload manager without changing the manager or its buttons. All private routes remain non-indexed. External overrides continue to send an origin-only referrer.

## Verification

- Unit/integration tests cover exact ad-to-offer persistence, unknown-ad fallback, three independent admin settings, local and external players, and both Documents route shapes.
- Browser checks at desktop and mobile widths cover all three offers, video playback, link/CTA continuity, and the £99 video's absence on unrelated or expired cases. Check the three supplied files render and play. Capture review screenshots in a visible Downloads folder.
- Run the repo's required test, typecheck, build, and Cloudflare preview checks for affected runtime paths before proposing a merge or production deployment.

## Builder choices

Use the existing campaign ad mapping as the only authority for the marketing-offer marker. Name the static assets and keyed settings consistently with the existing paid-offer keys. Preserve any existing offer-video URL through migration. Keep source video files unchanged.

## Follow-up: poster and classic calculator page

Gabriel asked to remove the stock photograph from the video player and use a frame from each supplied video. The poster for each bundled MP4 is an unmodified frame extracted at 16 seconds, where that offer's price is visible. External URL overrides retain a neutral branded preview instead of the stock photograph.

The classic calculator homepage describes the £99 service. It shows the same £99 video and admin override below the calculator and trust strip, where it does not push the primary estimate widget down on a phone. Trade calculator pages remain unchanged. The private Documents page still shows the £99 video only for a trusted Ad1 marker.
