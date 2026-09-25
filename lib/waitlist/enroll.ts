import { WAITLIST_WHATSAPP_NOTICE } from "@/config/consent-statements";
import { DEFAULT_TAX_REGION, TAX_YEAR } from "@/config/tax-rates";
import { CATCH_ALL_TRADE } from "@/config/trades";
import { normalizeE164 } from "@/lib/admin/phone";
import { createCustomerAccount } from "@/lib/auth/customer-account";
import { looksLikeEmail } from "@/lib/leads/email";
import { parsedMonthlyPay } from "@/lib/leads/monthly-pay";
import { provisionCapturedLead } from "@/lib/leads/provision";
import { getLeadStore, type Lead, type LeadStore } from "@/lib/leads/store";
import { getWaitlistStore, type WaitlistStore } from "./store";

export interface WaitlistInput {
  name: string;
  mobile: string;
  email: string;
  monthlyPay: number;
  ref?: string;
  sessionId?: string;
  analyticsGranted?: boolean;
  fbp?: string;
  estimateInputs?: Partial<
    Record<
      "cis" | "materials" | "expenses" | "assetPurchases" | "assetDisposals",
      number
    >
  >;
}

const ESTIMATE_INPUT_KEYS = [
  "cis",
  "materials",
  "expenses",
  "assetPurchases",
  "assetDisposals",
] as const;

function shortText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length > 0 && text.length <= max ? text : null;
}

export function parseWaitlistRequest(raw: unknown): WaitlistInput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  const name = shortText(body.name, 120);
  const mobile = shortText(body.mobile, 40);
  const email = shortText(body.email, 320);
  const pay = parsedMonthlyPay(body.monthlyPay);
  if (
    body.consent !== true ||
    !name ||
    !mobile ||
    !normalizeE164(mobile) ||
    !email ||
    !looksLikeEmail(email) ||
    email.includes("*") ||
    !pay.ok ||
    pay.value === undefined
  )
    return null;
  let estimateInputs: WaitlistInput["estimateInputs"];
  if (body.estimateInputs !== undefined) {
    if (
      !body.estimateInputs ||
      typeof body.estimateInputs !== "object" ||
      Array.isArray(body.estimateInputs)
    )
      return null;
    const rawInputs = body.estimateInputs as Record<string, unknown>;
    if (
      Object.keys(rawInputs).some(
        (key) =>
          !ESTIMATE_INPUT_KEYS.includes(
            key as (typeof ESTIMATE_INPUT_KEYS)[number],
          ),
      )
    )
      return null;
    estimateInputs = {};
    for (const key of ESTIMATE_INPUT_KEYS) {
      const value = rawInputs[key];
      if (value === undefined) continue;
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
        return null;
      estimateInputs[key] = value;
    }
  }
  return {
    name,
    mobile,
    email,
    monthlyPay: pay.value,
    ref: shortText(body.ref, 120) ?? undefined,
    sessionId: shortText(body.sessionId, 120) ?? undefined,
    analyticsGranted: body.analyticsGranted === true,
    fbp: shortText(body.fbp, 200) ?? undefined,
    estimateInputs,
  };
}

interface EnrollmentDependencies {
  leadStore: Pick<
    LeadStore,
    "findLeadByEmail" | "save" | "nameFor" | "emailFor"
  >;
  waitlistStore: Pick<
    WaitlistStore,
    "enrollExisting" | "registerNew" | "registerExisting"
  >;
  provision: typeof provisionCapturedLead;
  ensureAccount: (email: string, name: string) => Promise<unknown>;
}

export async function enrollWaitlist(
  input: WaitlistInput,
  deps: Partial<EnrollmentDependencies> = {},
): Promise<{ newMembership: boolean; leadId: string | null }> {
  const leadStore = deps.leadStore ?? getLeadStore();
  const waitlistStore = deps.waitlistStore ?? getWaitlistStore();
  const provision = deps.provision ?? provisionCapturedLead;
  const ensureAccount = deps.ensureAccount ?? createCustomerAccount;

  const existing = await leadStore.findLeadByEmail(input.email);
  if (existing) {
    const storedEmail = await leadStore.emailFor(existing.id);
    const storedName = await leadStore.nameFor(existing.id);
    if (storedEmail && storedName)
      waitlistStore.registerExisting?.({
        id: existing.id,
        email: storedEmail,
        name: storedName,
        mobile: existing.mobile ?? "",
        declaredMonthlyPay: existing.declaredMonthlyPay,
      });
    const newMembership = await waitlistStore.enrollExisting(
      existing.id,
      WAITLIST_WHATSAPP_NOTICE.version,
    );
    if (storedEmail && storedName)
      await ensureAccount(storedEmail, storedName).catch(() => undefined);
    return { newMembership, leadId: existing.id };
  }

  const now = new Date().toISOString();
  const lead: Lead = {
    product: CATCH_ALL_TRADE.id,
    source: "waitlist",
    name: input.name,
    mobile: input.mobile,
    email: input.email,
    consent: true,
    consentAt: now,
    consentMethod: "web_form",
    consentStatementVersion: WAITLIST_WHATSAPP_NOTICE.version,
    whatsappOptIn: true,
    taxYear: TAX_YEAR,
    taxYearSource: "assumed",
    taxRegion: DEFAULT_TAX_REGION,
    declaredMonthlyPay: input.monthlyPay,
    assetPurchases: input.estimateInputs?.assetPurchases,
    assetDisposals: input.estimateInputs?.assetDisposals,
    waitlistEstimateInputs: input.estimateInputs,
    ref: input.ref,
    sessionId: input.sessionId,
    waitlistJoinedAt: now,
    waitlistNoticeVersion: WAITLIST_WHATSAPP_NOTICE.version,
    waitlistDiscountPercent: 50,
    waitlistInviteStatus: "pending",
  };
  const saved = await leadStore.save(lead);
  if (saved.duplicateWaitlistEmail) {
    const raced = await leadStore.findLeadByEmail(input.email);
    return { newMembership: false, leadId: raced?.id ?? null };
  }
  if (!saved.ok || !saved.id) return { newMembership: false, leadId: null };
  waitlistStore.registerNew?.({
    id: saved.id,
    name: lead.name,
    email: lead.email,
    mobile: lead.mobile,
    declaredMonthlyPay: input.monthlyPay,
    noticeVersion: WAITLIST_WHATSAPP_NOTICE.version,
  });
  await provision({
    leadId: saved.id,
    email: lead.email,
    name: lead.name,
  }).catch(() => undefined);
  return { newMembership: true, leadId: saved.id };
}
