/**
 * Read the monthly pay a lead declared, for the token-prefilled estimate page.
 *
 * ONE COLUMN, and that is the whole privacy posture of this module. The page behind
 * it is reachable from a link with no account, so the less this can return the less a
 * forwarded link discloses: it will never hand back a name, a phone number, an email
 * or an id it was not given. The subbie's own figure is the one thing the page exists
 * to show them.
 */
import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";

/**
 * The declared monthly pay for `leadId`, or null.
 *
 * NULL IS THREE DIFFERENT THINGS and the caller must treat them alike: the column is
 * unset because the form never asked (every lead predating the earnings question),
 * Supabase is not configured, or the read failed. All three mean "we cannot show a
 * figure", and the page's answer to that is to ask the question — never to show zero,
 * which would render as a confident £0 refund to someone we invited by WhatsApp.
 *
 * A non-numeric or non-positive stored value is also reported as null rather than
 * passed on. `numeric` arrives from PostgREST as a string or a number depending on
 * driver and precision, so it is parsed here rather than trusted: the one thing worse
 * than no figure on this page is a wrong one, because it is the figure we advertised.
 */
export async function loadDeclaredMonthlyPay(
  leadId: string,
): Promise<number | null> {
  const client = getServiceSupabase();
  if (!client) return null;

  const { data, error } = await client
    .from("leads")
    .select("declared_monthly_pay")
    .eq("id", leadId)
    .maybeSingle();

  if (error) {
    // Message only — never the lead id, and never the row.
    console.error("[estimate] declared pay read failed", error.message);
    return null;
  }

  const raw = data?.declared_monthly_pay;
  if (raw === null || raw === undefined) return null;
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}
