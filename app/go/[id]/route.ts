/** Resolve a first-party WhatsApp tracking link without exposing its destination. */
import { readEnv } from "@/lib/env";
import { getServiceSupabase } from "@/lib/supabase/server";

type Context = { params: Promise<{ id: string }> };

/** Preview fetches are operationally useful but must not become staff-visible clicks. */
function isKnownPreview(request: Request): boolean {
  const purpose = `${request.headers.get("purpose") ?? ""} ${request.headers.get("sec-purpose") ?? ""}`;
  const agent = request.headers.get("user-agent") ?? "";
  return (
    /prefetch|preview/i.test(purpose) ||
    /facebookexternalhit|Facebot|Twitterbot|TelegramBot|Slackbot|LinkedInBot/i.test(
      agent,
    )
  );
}

async function redirect(
  request: Request,
  { params }: Context,
  recordVisit: boolean,
): Promise<Response> {
  const { id } = await params;
  if (!/^[a-f0-9]{48}$/.test(id)) return new Response(null, { status: 404 });
  const base = readEnv("BASE_URL");
  const client = getServiceSupabase();
  if (!base || !client) return new Response(null, { status: 503 });
  let origin: string;
  try {
    origin = new URL(base).origin;
  } catch {
    return new Response(null, { status: 503 });
  }

  const { data, error } = await client
    .from("whatsapp_tracked_links")
    .select("destination_url, first_clicked_at, preview_count")
    .eq("id", id)
    .maybeSingle();
  if (error) return new Response(null, { status: 503 });
  if (!data) return new Response(null, { status: 404 });

  let destination: URL;
  try {
    destination = new URL(data.destination_url);
  } catch {
    return new Response(null, { status: 404 });
  }
  // The stored mapping is private but still validated at use, so a bad row cannot
  // turn this public route into an open redirect.
  if (
    destination.origin !== origin ||
    destination.username ||
    destination.password ||
    destination.pathname === "/go" ||
    destination.pathname.startsWith("/go/")
  )
    return new Response(null, { status: 404 });

  // Link scanners commonly probe with HEAD. Resolving the destination must
  // never turn that metadata request into a recorded human click.
  if (recordVisit && isKnownPreview(request)) {
    // A preview follows the link but does not establish a person opened the page.
    await client
      .from("whatsapp_tracked_links")
      .update({ preview_count: data.preview_count + 1 })
      .eq("id", id)
      .is("first_clicked_at", null);
  } else if (recordVisit && !data.first_clicked_at) {
    const { error: writeError } = await client
      .from("whatsapp_tracked_links")
      .update({ first_clicked_at: new Date().toISOString() })
      .eq("id", id)
      .is("first_clicked_at", null);
    // Tracking is optional to navigation after the mapping was read. Never log the
    // destination, because it can contain the customer's case credential.
    if (writeError) console.error("[go] click write failed");
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: destination.toString(),
      "Cache-Control": "private, no-store, max-age=0",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

export function GET(request: Request, context: Context): Promise<Response> {
  return redirect(request, context, true);
}

export function HEAD(request: Request, context: Context): Promise<Response> {
  return redirect(request, context, false);
}
