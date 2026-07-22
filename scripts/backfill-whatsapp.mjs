#!/usr/bin/env node
/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Backfill WhatsApp/SMS history from the Twilio API into public.whatsapp_messages
 * on the CONFIGURED Supabase project (point env at quibo-test for dev).
 *
 * - Reads the FULL Twilio message log (not the Google Sheet, which holds only the
 *   latest reply per lead).
 * - Matches each message to a lead by phone: both leads.mobile and the message's
 *   customer number are normalised to E.164 (GB default). lead_id stays null when
 *   there's no match.
 * - Idempotent: upserts on the unique twilio_sid, so re-running inserts nothing new.
 *
 * Env (from .dev.vars or the environment): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 * TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN. Set DRY_RUN=1 to report without writing.
 * Optional MAX=<n> to cap how many messages are fetched (debugging).
 *
 * Usage: node scripts/backfill-whatsapp.mjs
 */

import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import twilio from "twilio";

function loadDevVars() {
  const path = ".dev.vars";
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(m[1] in process.env)) process.env[m[1]] = val;
  }
}

// Same rule as lib/admin/phone.ts (kept in sync; that logic is unit-tested).
function normalizeE164(raw) {
  if (!raw) return null;
  const cleaned = String(raw)
    .replace(/^whatsapp:/i, "")
    .trim();
  if (!cleaned) return null;
  const parsed = parsePhoneNumberFromString(cleaned, "GB");
  return parsed?.isValid() ? parsed.number : null;
}

function normalizeDirection(d) {
  return d === "inbound" ? "inbound" : "outbound";
}

function channelOf(from, to) {
  return /^whatsapp:/i.test(from ?? "") || /^whatsapp:/i.test(to ?? "")
    ? "whatsapp"
    : "sms";
}

async function main() {
  loadDevVars();
  const dryRun = process.env.DRY_RUN === "1";
  const max = process.env.MAX ? Number(process.env.MAX) : undefined;

  const {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
    TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN,
  } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.");
    process.exit(1);
  }
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) {
    console.error("Missing TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN.");
    process.exit(1);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const tw = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);

  // 1. Build the lead phone index (leads.mobile → lead id).
  const leadIndex = new Map();
  let collisions = 0;
  const { data: leads, error: leadsErr } = await supabase
    .from("leads")
    .select("id, mobile");
  if (leadsErr) {
    console.error(`Failed to read leads: ${leadsErr.message}`);
    process.exit(1);
  }
  for (const lead of leads ?? []) {
    const e164 = normalizeE164(lead.mobile);
    if (!e164) continue;
    if (leadIndex.has(e164) && leadIndex.get(e164) !== lead.id) collisions++;
    leadIndex.set(e164, lead.id);
  }
  console.log(
    `Lead phone index: ${leadIndex.size} unique numbers from ${leads?.length ?? 0} leads` +
      (collisions ? ` (${collisions} number collisions — last wins)` : ""),
  );

  // 2. Fetch Twilio message history (auto-paged).
  console.log(
    `Fetching Twilio messages${max ? ` (max ${max})` : " (full history)"}…`,
  );
  const messages = await tw.messages.list(max ? { limit: max } : {});
  console.log(`Fetched ${messages.length} messages.`);

  // 3. Map → rows, matching to leads.
  const rows = [];
  let matched = 0;
  const unmatchedNumbers = new Set();
  for (const m of messages) {
    const direction = normalizeDirection(m.direction);
    const custRaw = direction === "inbound" ? m.from : m.to;
    const custE164 = normalizeE164(custRaw);
    const leadId = custE164 ? (leadIndex.get(custE164) ?? null) : null;
    if (leadId) matched++;
    else if (custE164) unmatchedNumbers.add(custE164);

    rows.push({
      lead_id: leadId,
      direction,
      channel: channelOf(m.from, m.to),
      from_number: normalizeE164(m.from) ?? String(m.from ?? ""),
      to_number: normalizeE164(m.to) ?? String(m.to ?? ""),
      body: m.body ?? null,
      twilio_sid: m.sid,
      status: m.status ?? null,
      sent_at:
        (m.dateSent ?? m.dateCreated ?? null)
          ? new Date(m.dateSent ?? m.dateCreated).toISOString()
          : null,
    });
  }

  console.log(
    `Prepared ${rows.length} rows — ${matched} matched to a lead, ` +
      `${rows.length - matched} unmatched (${unmatchedNumbers.size} distinct unmatched numbers).`,
  );

  if (dryRun) {
    console.log("DRY_RUN=1 — not writing. Done.");
    return;
  }

  // 4. Count before, upsert in chunks (idempotent on twilio_sid), count after.
  const { count: before } = await supabase
    .from("whatsapp_messages")
    .select("*", { count: "exact", head: true });

  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const { error } = await supabase
      .from("whatsapp_messages")
      .upsert(chunk, { onConflict: "twilio_sid" });
    if (error) {
      console.error(`Upsert failed at chunk ${i}: ${error.message}`);
      process.exit(1);
    }
  }

  const { count: after } = await supabase
    .from("whatsapp_messages")
    .select("*", { count: "exact", head: true });

  console.log(
    `Upserted ${rows.length} rows. Table count ${before ?? 0} → ${after ?? 0} ` +
      `(${(after ?? 0) - (before ?? 0)} new, rest updated). Done.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
