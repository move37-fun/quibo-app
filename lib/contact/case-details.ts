import "server-only";
import { tradeLabel } from "@/config/capture-trades";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface CaseContactDetails {
  name: string;
  email: string;
  phone: string | null;
  trade: string | null;
}

/** Read only the contact fields needed after a route has verified case ownership. */
export async function contactDetailsFor(
  leadId: string,
): Promise<CaseContactDetails | null> {
  const client = getServiceSupabase();
  if (!client) return null;
  const { data, error } = await client
    .from("leads")
    .select("name,email,mobile,product,consent")
    .eq("id", leadId)
    .maybeSingle();
  if (error) {
    console.error("[contact] case details lookup failed", error.message);
    return null;
  }
  if (!data?.name || !data.email || data.consent !== true) return null;
  return {
    name: data.name,
    email: data.email,
    phone: data.mobile ?? null,
    trade: data.product ? tradeLabel(data.product) : null,
  };
}
