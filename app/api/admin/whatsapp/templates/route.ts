/**
 * Admin-only: list the approved WhatsApp templates the inbox may send.
 *
 * Feeds the template picker that ChatThread shows when the 24-hour window has closed.
 * Read-only metadata about our OWN templates — no customer data, no credential — so
 * unlike the file-url / login-link / cis-documents routes this is deliberately NOT
 * fail-closed on audit, and writes no audit row at all. What gets audited is the SEND
 * (app/api/admin/whatsapp/send), which is where a customer is actually contacted.
 *
 * 502 rather than an empty list when Twilio is unreachable: "no templates exist" and
 * "we could not ask" must not look the same in the picker, or an operator concludes
 * there is nothing to send when in fact the lookup failed.
 */

import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { fetchSendableTemplates } from "@/lib/whatsapp/templates";

export async function GET() {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;

  const result = await fetchSendableTemplates();
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 502 });
  }
  return NextResponse.json({ templates: result.templates });
}
