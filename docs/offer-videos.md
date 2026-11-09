# Campaign offer videos

The three launch videos are bundled with Quibo and play in the matching flows:

| Ad | Video | Page |
| --- | --- | --- |
| Ad2 £49 upfront | `quibo-49-explainer-v5.mp4` | £49 public and private offer page |
| Ad1 £99 when ready | `quibo-99-explainer-v3.mp4` | Private Documents page for new Ad1 leads |
| Ad3 £149 guided | `quibo-149-explainer-v4.mp4` | £149 public and private offer page |

Each MP4 has an English caption file beside it in `public/videos`. Captions are off by default and available through the browser's video controls. Playback requires a click and uses browser controls. The separate **Admin → Offer hero video** controls accept optional YouTube or Vimeo URLs. An empty field uses that offer's bundled MP4; saving one field does not change the others. Changes to URL overrides appear without a deployment. Replacing a bundled MP4 requires a deployment.

Apply `20261109111116_offer_hero_videos.sql` before deploying the worker. It copies the previous shared URL into both paid-offer settings, preserving the current video until staff clears either override. Apply `20261109111125_lead_marketing_offer.sql` next. It adds a nullable lead presentation marker and updates the atomic lead-creation function to persist it. The marker is selected only from the server-side `LEAD_FORM_AD_TEMPLATES` map. Unknown ads and older leads have no marker; they keep the existing default WhatsApp path and do not show the £99 video. Billing cohorts are independent.

For launch, confirm the admin fields are blank if the bundled files should play, open all three routes with valid test links, and play each video. Check the £99 Documents page with a new test Ad1 lead, then check an unrelated lead and an expired link do not show it. The campaign form and WhatsApp workflow need their own launch checks; video availability does not prove payment or messaging delivery.
