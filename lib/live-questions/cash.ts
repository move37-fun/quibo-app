/**
 * Cash-withdrawal detection.
 *
 * The categoriser is amount-blind and has NO concept of cash, so an ATM line
 * comes back `unknown` -> `unplaceable` and arrives looking like an unsure
 * merchant. "What does this merchant sell?" is a meaningless question about a
 * cash machine, which is why this gets its own question kind.
 */
import { CASH_WITHDRAWAL_MARKERS } from "@/config/live-questions";
import type { MerchantGroup } from "@/lib/expense-categorise/types";

/** True when this group is money leaving as cash rather than paid to a merchant. */
export function isCashWithdrawal(group: MerchantGroup): boolean {
  const haystacks = [
    group.merchantKey.toLowerCase(),
    group.exampleDescription.toLowerCase(),
  ];
  return CASH_WITHDRAWAL_MARKERS.some((marker) =>
    haystacks.some((text) => text.includes(marker)),
  );
}
