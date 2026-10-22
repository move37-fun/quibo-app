import "server-only";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { getPaymentStore } from "@/lib/billing/store";

/** Call after ownership verification, before rendering any editable case surface. */
export async function redirectPaidCase(leadId: string, formHref: string) {
  if (await getPaymentStore().successfulPaymentForLead(leadId))
    redirect(formHref);
}

/** Use after resolving ownership and before changing customer document evidence. */
export async function paidCaseEditResponse(leadId: string) {
  try {
    if (await getPaymentStore().successfulPaymentForLead(leadId))
      return NextResponse.json(
        { ok: false, error: "contact_support" },
        { status: 409 },
      );
    return null;
  } catch {
    return NextResponse.json(
      { ok: false, error: "unavailable" },
      { status: 503 },
    );
  }
}
