# Journey walkthrough video

The app uses one externally hosted video. Update it from **Admin → Journey video**:

1. Paste a YouTube video URL (standard watch, youtu.be or embed URL), or a OneDrive embed URL.
2. Choose **Preview video** and check that it plays without requiring a provider sign-in.
3. Choose **Save video**. Customers receive the replacement the next time they open the walkthrough; already-open players continue uninterrupted.

For OneDrive, use **Embed** and copy the URL from the generated iframe's `src` attribute. Ordinary OneDrive sharing links are not embed URLs. Embedding must be enabled by the video owner. The initial placeholder is `https://youtu.be/4TYv2PhG89A`.

The Documents page opens the dialog after a successful upload, once per case in that browser. A functional local-storage preference records only the case ID and that it was shown, never the private-link token. If storage is unavailable, the preference lasts for the mounted page. Refreshes and processing polls do not reopen it. **Watch the walkthrough** in the Documents, Questions and Return headers always reopens it. Both signed-in and private-link cases share this behaviour.

Closing the dialog immediately removes the player and stops playback. Processing continues independently, and finishing a batch does not close the video. Browser autoplay rules may require the customer to press Play. Provider controls and a link to watch with the host remain available.

The migration `20261015140000_journey_video.sql` creates a singleton `journey_video` row, with RLS and service-role-only grants. It stores a URL and update metadata, never video files. Apply it through the normal migration-before-worker deployment. Before the table exists, customers receive the placeholder and admin saving is disabled. Writes require the existing admin gate and are audited as `journey_video_updated`.

`GET /api/journey-video` returns only the public content URL with `Cache-Control: no-store`. It accepts no case credentials. Only allow-listed HTTPS YouTube and OneDrive embed URLs are accepted. YouTube uses its privacy-enhanced embed host. The iframe sends an origin-only referrer, preventing case-token paths from reaching the host while retaining the origin required by embedded players.

Provider references: [YouTube embedding](https://support.google.com/youtube/answer/171780), [YouTube player parameters](https://developers.google.com/youtube/player_parameters), [OneDrive embedding](https://support.microsoft.com/en-us/onedrive/how-to-add-an-embedded-document-or-picture-into-a-webpage).
