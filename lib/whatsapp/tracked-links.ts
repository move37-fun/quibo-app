/** Prepare first-party redirect links before an outbound WhatsApp send. */
import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { SendPayload } from "./send";

type LinkRow = { id: string; message_id: string; destination_url: string };

/** Literal links in approved template wording cannot be replaced via variables. */
export function hasFixedQuiboLink(body: string): boolean {
  return /https:\/\/(?:staging\.)?quibo\.co\.uk(?=$|[^a-z0-9.-])/i.test(body);
}

/** A URL-safe 192-bit identifier, independent of the private case token. */
function newLinkId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/** Keep sentence punctuation outside a URL without changing the message around it. */
function splitTrailingPunctuation(value: string): [string, string] {
  const trailing = value.match(/[.,!?;:)}\]]+$/)?.[0] ?? "";
  return [value.slice(0, value.length - trailing.length), trailing];
}

/**
 * A redirect row exists before provider submission. Its message UUID can be reused by
 * the later message-history insert, while the link survives if that insert fails.
 */
export async function prepareTrackedWhatsAppPayload(
  payload: SendPayload,
  origin: string,
): Promise<{
  payload: SendPayload;
  messageId: string | null;
  trackingIds: string[];
}> {
  const values =
    payload.kind === "text" ? [payload.body] : Object.values(payload.variables);
  // Ordinary replies can still send if BASE_URL is temporarily absent; no
  // redirect configuration is needed when there is no HTTPS link to inspect.
  if (!values.some((value) => value.includes("https://")))
    return { payload, messageId: null, trackingIds: [] };
  const canonical = new URL(origin).origin;
  const rows: LinkRow[] = [];
  let messageId: string | null = null;

  function rewrite(text: string): string {
    return text.replace(
      /https:\/\/[^\s<>"']+/g,
      (candidate, offset: number) => {
        let [rawUrl, punctuation] = splitTrailingPunctuation(candidate);
        const marker = rawUrl.at(-1);
        if (marker && "*_~`".includes(marker) && text[offset - 1] === marker) {
          rawUrl = rawUrl.slice(0, -1);
          punctuation = marker + punctuation;
        }
        let url: URL;
        try {
          url = new URL(rawUrl);
        } catch {
          return candidate;
        }
        if (
          url.origin !== canonical ||
          url.username ||
          url.password ||
          url.pathname === "/go" ||
          url.pathname.startsWith("/go/")
        )
          return candidate;
        messageId ??= crypto.randomUUID();
        const id = newLinkId();
        rows.push({ id, message_id: messageId, destination_url: rawUrl });
        return `${canonical}/go/${id}${punctuation}`;
      },
    );
  }

  const prepared: SendPayload =
    payload.kind === "text"
      ? { kind: "text", body: rewrite(payload.body) }
      : {
          kind: "template",
          contentSid: payload.contentSid,
          variables: Object.fromEntries(
            Object.entries(payload.variables).map(([key, value]) => [
              key,
              rewrite(value),
            ]),
          ),
        };
  if (rows.length === 0) return { payload, messageId: null, trackingIds: [] };

  const client = getServiceSupabase();
  if (!client) throw new Error("Could not prepare tracked WhatsApp link.");
  const { error } = await client.from("whatsapp_tracked_links").insert(rows);
  if (error) throw new Error("Could not prepare tracked WhatsApp link.");
  return {
    payload: prepared,
    messageId,
    trackingIds: rows.map((row) => row.id),
  };
}
