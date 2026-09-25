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
import type { SavedEstimateInputs } from "./declared-estimate";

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
/**
 * Turn a raw `leads.declared_monthly_pay` cell into a figure, or null.
 *
 * ⚠️ PARSED, NEVER CAST. `numeric` arrives from PostgREST as a string or a number
 * depending on driver and precision, so a `row.declared_monthly_pay as number | null`
 * type-asserts something that may be `"2500.00"` at runtime: `typeof === "number"`
 * is then false and every caller branching on it silently takes its no-figure path.
 * Non-finite and non-positive values are reported as null too, because a confident
 * £0 refund is worse than asking the question again.
 *
 * Exported so `SupabaseLeadStore.findLeadByEmail` (lib/leads/store.ts) reads the
 * column by the same rule this module already applies: it chooses the estimate link
 * over the upload link on exactly this value, and two rules for one column would
 * eventually disagree about which page a returning subbie belongs on.
 */
export function parseDeclaredMonthlyPay(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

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

  return parseDeclaredMonthlyPay(data?.declared_monthly_pay);
}

const SAVED_KEYS = [
  "cis",
  "materials",
  "expenses",
  "assetPurchases",
  "assetDisposals",
] as const;

/** Only the optional calculator figures are read from the waitlist snapshot. */
export async function loadWaitlistEstimateInputs(
  leadId: string,
): Promise<SavedEstimateInputs | null> {
  const client = getServiceSupabase();
  if (!client) return null;
  const { data, error } = await client
    .from("leads")
    .select("waitlist_estimate_inputs")
    .eq("id", leadId)
    .maybeSingle();
  if (error) {
    console.error("[estimate] waitlist inputs read failed", error.message);
    return null;
  }
  const raw: unknown = data?.waitlist_estimate_inputs;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const values = raw as Record<string, unknown>;
  if (
    Object.keys(values).some(
      (key) => !SAVED_KEYS.includes(key as (typeof SAVED_KEYS)[number]),
    )
  )
    return null;
  const saved: SavedEstimateInputs = {};
  for (const key of SAVED_KEYS) {
    const value = values[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
      return null;
    saved[key] = value;
  }
  return saved;
}
