import { normalizeE164 } from "@/lib/admin/phone";
import { readEnv } from "@/lib/env";
import { getLeadStore } from "@/lib/leads/store";
import { sendSmsMessage } from "@/lib/whatsapp/send";

function receiptBody(amountPence: number | null): string {
  const base = (readEnv("BASE_URL") ?? "https://quibo.co.uk").replace(
    /\/+$/,
    "",
  );
  const authorized =
    amountPence === null
      ? "Your tax return is authorised."
      : `Your tax return is authorised and we have charged £${(
          amountPence / 100
        ).toFixed(2)}.`;
  return `Quibo: ${authorized} If this was not you, contact us at ${base}/contact straight away.`;
}

/**
 * Text a receipt for an authorisation that has already been committed.
 *
 * This function deliberately never throws. Receipt delivery is a notification
 * after the recorded authorisation, so an SMS outage must not turn that fact
 * into a failed request or invite the customer to authorise and pay again.
 */
export async function sendAuthorizeReceipt(input: {
  leadId: string;
  amountPence: number | null;
}): Promise<void> {
  try {
    const dialable = normalizeE164(
      await getLeadStore().mobileFor(input.leadId),
    );
    if (!dialable) return;

    const sent = await sendSmsMessage(dialable, receiptBody(input.amountPence));
    if (!sent.ok) {
      console.error("[billing] receipt send failed", { lead: input.leadId });
    }
  } catch {
    console.error("[billing] receipt send threw", { lead: input.leadId });
  }
}
