/** Seed or remove synthetic admin chat history in the shared quibo-test project. */

import {
  buildAdminChatFixtures,
  CHAT_FIXTURE_SID_PREFIX,
} from "./admin-chat-fixtures.mjs";
import { CAST, FIXTURE_TAG, serviceClient } from "./cohort.mjs";
import { loadEnv } from "./env.mjs";

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--remove" && arg !== "--dry-run"))
  throw new Error("Usage: npm run shots:chat [-- --dry-run | -- --remove]");
if (args.includes("--remove") && args.includes("--dry-run"))
  throw new Error("Choose --remove or --dry-run");

const env = loadEnv();
if (new URL(env.supabaseUrl).hostname !== "jrfyfzmvrepjnlefimwm.supabase.co")
  throw new Error("Admin chat fixtures require the exact quibo-test project");
const client = serviceClient(env);

if (args.includes("--remove")) {
  const { data, error } = await client
    .from("whatsapp_messages")
    .delete()
    .like("twilio_sid", `${CHAT_FIXTURE_SID_PREFIX}%`)
    .select("id");
  if (error) throw new Error(`remove chat fixtures: ${error.message}`);
  console.log(`removed ${data?.length ?? 0} synthetic chat messages`);
} else {
  const members = CAST.slice(0, 12);
  const { data: leads, error: leadError } = await client
    .from("leads")
    .select("id,email,mobile,campaign")
    .eq("campaign", FIXTURE_TAG)
    .in(
      "email",
      members.map((member) => member.email),
    );
  if (leadError || !leads)
    throw new Error(`load fixture leads: ${leadError?.message ?? "no rows"}`);

  const rows = buildAdminChatFixtures(members, leads, new Date());
  if (args.includes("--dry-run")) {
    console.log(
      `would seed ${rows.length} messages across ${members.length} synthetic conversations`,
    );
  } else {
    const fixtureIds = new Set(leads.map((lead) => lead.id));
    const { data: existing, error: existingError } = await client
      .from("whatsapp_messages")
      .select("id,lead_id")
      .like("twilio_sid", `${CHAT_FIXTURE_SID_PREFIX}%`);
    if (existingError)
      throw new Error(`inspect chat fixtures: ${existingError.message}`);
    if (
      existing?.some(
        (message) => message.lead_id && !fixtureIds.has(message.lead_id),
      )
    )
      throw new Error(
        "An existing chat fixture points outside the tagged cohort",
      );

    const { data, error } = await client
      .from("whatsapp_messages")
      .upsert(rows, { onConflict: "twilio_sid" })
      .select("id");
    if (error || data?.length !== rows.length)
      throw new Error(
        `seed chat fixtures: ${error?.message ?? "incomplete write"}`,
      );
    console.log(
      `seeded ${data.length} messages across ${members.length} synthetic conversations`,
    );
  }
}
