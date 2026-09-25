import "server-only";
import { WAITLIST_WHATSAPP_NOTICE_VERSIONS } from "@/config/consent-statements";
import { waitlistHomepageEnabled, waitlistOnlyMode } from "@/config/waitlist";
import { normalizeE164 } from "@/lib/admin/phone";
import { createCustomerAccount } from "@/lib/auth/customer-account";
import { configuredLaunchPricePence } from "@/lib/billing/waitlist-price";
import {
  type CisDocumentStore,
  getCisDocumentStore,
} from "@/lib/cis-documents/store";
import { readEnv } from "@/lib/env";
import { estimateLinkFor } from "@/lib/estimate/link";
import { sendIntakeLink } from "@/lib/whatsapp/intake-send";
import { fetchSendableTemplates } from "@/lib/whatsapp/templates";
import { getWaitlistStore, type WaitlistStore } from "./store";

export interface LaunchReadiness {
  ready: boolean;
  reasons: string[];
}

interface ReadinessOptions {
  publicOpen?: boolean;
  homepageOff?: boolean;
  pricePence?: number | null;
  templateSid?: string | null;
  baseUrl?: string | null;
  fetchTemplates?: typeof fetchSendableTemplates;
}

/** Check external approval immediately before claiming a batch, not only in the UI. */
export async function launchReadiness(
  options: ReadinessOptions = {},
): Promise<LaunchReadiness> {
  const reasons: string[] = [];
  if (!(options.publicOpen ?? !waitlistOnlyMode()))
    reasons.push("customer_routes_closed");
  if (!(options.homepageOff ?? !waitlistHomepageEnabled()))
    reasons.push("waitlist_home_still_enabled");
  const price =
    options.pricePence === undefined
      ? configuredLaunchPricePence()
      : options.pricePence;
  if (price === null || !Number.isSafeInteger(price) || price <= 0)
    reasons.push("launch_price_unset");
  const base =
    options.baseUrl === undefined ? readEnv("BASE_URL") : options.baseUrl;
  if (!base || !/^https:\/\/[^/]+\/?$/.test(base))
    reasons.push("base_url_unavailable");
  const sid =
    options.templateSid === undefined
      ? readEnv("WAITLIST_LAUNCH_TEMPLATE_SID")
      : options.templateSid;
  if (!sid) reasons.push("launch_template_unset");
  if (sid) {
    const result = await (options.fetchTemplates ?? fetchSendableTemplates)();
    const template = result.ok
      ? result.templates.find((entry) => entry.sid === sid)
      : null;
    if (
      !template?.body.includes("{{1}}") ||
      !template.body.includes("{{2}}") ||
      Object.keys(template.variables).some((key) => key !== "1" && key !== "2")
    ) {
      reasons.push("launch_template_not_approved_utility");
    }
  }
  return { ready: reasons.length === 0, reasons };
}

type LaunchTokenStore = Pick<
  CisDocumentStore,
  "tokenForLeadState" | "createUploadLink"
>;

export async function usableTokenForLaunch(
  leadId: string,
  tokenStore: LaunchTokenStore = getCisDocumentStore(),
): Promise<{ ok: true; value: string } | { ok: false; reason: string }> {
  const state = await tokenStore
    .tokenForLeadState(leadId)
    .catch(() => ({ kind: "error" }) as const);
  if (state.kind === "active") return { ok: true, value: state.value };
  if (state.kind === "revoked") return { ok: false, reason: "token_revoked" };
  if (state.kind === "error") return { ok: false, reason: "token_read_failed" };
  let minted: Awaited<ReturnType<LaunchTokenStore["createUploadLink"]>>;
  try {
    minted = await tokenStore.createUploadLink(leadId);
  } catch {
    return { ok: false, reason: "token_refresh_failed" };
  }
  return minted.ok && minted.token
    ? { ok: true, value: minted.token }
    : { ok: false, reason: "token_refresh_failed" };
}

interface BatchOptions {
  readiness?: () => Promise<LaunchReadiness>;
  store?: Pick<WaitlistStore, "claimBatch" | "markSent" | "markHeld">;
  tokens?: LaunchTokenStore;
  ensureAccount?: typeof createCustomerAccount;
  send?: typeof sendIntakeLink;
  linkFor?: typeof estimateLinkFor;
}

/** Only an authenticated staff API invokes this. Nothing runs on signup or a cron. */
export async function sendWaitlistBatch(
  limit: number,
  options: BatchOptions = {},
): Promise<{ sent: number; held: number }> {
  const gate = await (options.readiness ?? launchReadiness)();
  if (!gate.ready) return { sent: 0, held: 0 };
  const store = options.store ?? getWaitlistStore();
  const tokens = options.tokens ?? getCisDocumentStore();
  const ensureAccount = options.ensureAccount ?? createCustomerAccount;
  const sender = options.send ?? sendIntakeLink;
  const linkFor = options.linkFor ?? estimateLinkFor;
  const candidates = await store.claimBatch(
    Math.max(1, Math.min(20, Math.floor(limit))),
  );
  let sent = 0;
  let held = 0;

  async function hold(
    leadId: string,
    reason: string,
    claimedAt: string,
  ): Promise<void> {
    held += 1;
    try {
      await store.markHeld(leadId, reason, claimedAt);
    } catch {
      // A sending row is deliberately never re-claimed automatically.
      console.error("[waitlist] invitation needs manual review", {
        leadId,
        reason,
      });
    }
  }

  for (const lead of candidates) {
    if (
      !WAITLIST_WHATSAPP_NOTICE_VERSIONS.includes(
        lead.noticeVersion as (typeof WAITLIST_WHATSAPP_NOTICE_VERSIONS)[number],
      )
    ) {
      await hold(lead.id, "notice_not_recognized", lead.claimedAt);
      continue;
    }
    if (!lead.mobile || !normalizeE164(lead.mobile)) {
      await hold(lead.id, "missing_mobile", lead.claimedAt);
      continue;
    }
    const account = await ensureAccount(lead.email, lead.name).catch(() => ({
      ok: false,
    }));
    if (!account.ok) {
      await hold(lead.id, "account_unavailable", lead.claimedAt);
      continue;
    }
    const token = await usableTokenForLaunch(lead.id, tokens);
    if (!token.ok) {
      await hold(lead.id, token.reason, lead.claimedAt);
      continue;
    }
    const link = linkFor(token.value);
    if (!link?.startsWith("https://")) {
      await hold(lead.id, "estimate_link_unavailable", lead.claimedAt);
      continue;
    }
    let outcome: Awaited<ReturnType<typeof sendIntakeLink>>;
    try {
      outcome = await sender({
        leadId: lead.id,
        mobile: lead.mobile,
        name: lead.name,
        declaredMonthlyPay: String(lead.declaredMonthlyPay ?? ""),
        link,
        source: "waitlist_launch",
        whatsappNamedInConsent: true,
      });
    } catch {
      await hold(lead.id, "send_unconfirmed", lead.claimedAt);
      continue;
    }
    if (!outcome.messageSent || !outcome.messageSid) {
      await hold(lead.id, "send_unconfirmed", lead.claimedAt);
      continue;
    }
    try {
      if (await store.markSent(lead.id, outcome.messageSid, lead.claimedAt)) {
        sent += 1;
      } else {
        await hold(lead.id, "sent_status_unconfirmed", lead.claimedAt);
      }
    } catch {
      await hold(lead.id, "sent_status_unconfirmed", lead.claimedAt);
    }
  }
  return { sent, held };
}
