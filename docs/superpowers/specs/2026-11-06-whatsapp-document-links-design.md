# Open future WhatsApp documents in admin

## Intent

When a customer sends a document through the production Meta WhatsApp number, staff should be able to open that document from the admin conversation in a new tab, including long after Meta's temporary download URL expires.

## Goals and boundaries

- Handle new inbound `document` messages received by the signed Meta webhook after deployment. Keep the message visible in the conversation and display its supplied filename as the openable label, with a safe fallback when no filename is supplied.
- Make the link work in both the WhatsApp inbox and a lead's message thread, which share `ChatThread`. It must also work for a sender who has no matched lead.
- Store the document bytes in a new private Supabase Storage bucket, associated with the canonical `whatsapp_messages` row. Keep the bucket service-role only; no public object URLs or Meta access token in rendered HTML.
- Open through an admin-authenticated, audited, short-lived signed URL, using the existing `FileLink` interaction and `/api/admin/file-url` policy. Resolve the stored object by message ID on the server, so the browser does not choose a storage path. Preserve the existing distinction between a missing file and an audit failure.
- Continue to show the message if document retrieval fails. Do not show a working-looking link until the private copy is present; expose an unavailable state and log a diagnostic without document contents or credentials. Retry transient failures without duplicating messages or objects.
- Keep current text, other media types, reply-window, consent and SMS behavior unchanged. No historic backfill: the 4 November messages have no retained Meta media IDs and remain plain text.

## Approaches

1. **Chosen: copy each incoming document into private Supabase Storage.** Adds storage and ingestion work, but admin links remain usable independently of Meta's temporary media URLs and retention.
2. Retain Meta's media ID and fetch on each admin click. Simpler initial storage, but file availability depends on Meta continuing to retain and serve it; this does not meet the long-lived access goal.
3. Store Meta's temporary download URL on the message. Smallest change, but those URLs expire within minutes and would produce broken links.

## Implementation shape

- Extend the verified Meta webhook's document schema to retain the media ID, filename and MIME information. Look up the media ID through Meta's Graph API, download with the server-side bearer token, validate the response and size, and upload to a deterministic private object path derived from the provider message ID rather than the supplied filename. Use the actual media content type and keep the display filename as metadata only.
- Add a migration for the private bucket and message-to-object metadata. Keep the existing unique provider message ID as the retry key. A retry must be able to finish an incomplete document without repeating the message, and a concurrent webhook delivery must not change which file the message refers to. Only mark a document ready after its private upload and row update succeed. If an upload succeeds but the row update fails, retry against the same object path.
- Add a message-ID lookup mode to the admin file URL route. It may sign only a ready inbound Meta document linked to that message. Retain its fail-closed audit before disclosing the URL. The existing path and document-ID modes keep their current behavior.
- Project the document's ready state and display name through the inbox and lead-detail queries into `ChatThread`. Render a new-tab `FileLink` for ready documents. Show a non-clickable unavailable/pending label for a document that has no private copy; keep historical `[WhatsApp document]` rows non-clickable.
- Add focused tests for schema parsing, media download/upload and retry, unmatched-lead messages, admin authorization and audit, and the shared thread rendering. Verify the finished inbox at desktop and mobile widths in Edge with synthetic data.

## Builder decisions

- Set the private bucket's file-size limit to a value the Worker can safely ingest and make an over-limit document visibly unavailable rather than dropping its message. The implementation must avoid loading a maximum-size Meta document into Worker memory at once.
- Choose the migration fields and retry mechanism to fit the existing webhook's `receiving`/`received` state, while preserving the visible failure state and idempotency above.
- Keep the new bucket inaccessible through the existing client-supplied `{ bucket, path }` file URL mode; only canonical message-ID resolution may open it.

## Verification and rollout

- Apply the additive database and bucket migration before deploying the Worker. Confirm the production Meta token has media-read permission, then deploy and test a new synthetic document end to end. Check that the file remains openable after the initial Meta URL has expired and that the admin audit row records the open.
- If a future document cannot be copied, its message remains visible with an unavailable label and a diagnostic. No old message is relabeled as a link without a verified private object.
