#!/usr/bin/env node
/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Create and submit the MEDIA-HEADER version of the Facebook lead-form WhatsApp
 * template (`lead_form_intake_media`) to Meta, via the Twilio Content API.
 *
 * WHY A SECOND TEMPLATE RATHER THAN AN EDIT. Twilio content templates are immutable —
 * the Console offers "duplicate", not "edit" — and WhatsApp fixes the header type
 * (Image / Video / Document) at approval from the sample submitted. So adding a picture
 * to the approved `lead_form_intake` is not possible: it is necessarily a new template
 * with a new Content SID, which is why LEAD_FORM_TEMPLATE_SID has to move with it.
 *
 * WHY THE BODY IS BYTE-IDENTICAL to the approved text-only template. That wording already
 * passed Meta once. Changing the picture and the words in the same submission would mean
 * a rejection tells us nothing about which one caused it, days before a campaign.
 *
 * ⚠️ DRY RUN BY DEFAULT. This WRITES to Twilio and submits to Meta — pass --yes to do it
 * for real. Both are external, and the submission is visible to Meta's reviewers.
 *
 * ⚠️ THE MEDIA URL MUST ALREADY BE PUBLIC. WhatsApp fetches it during review, so a URL
 * that 404s is a rejection rather than a retry. public/whatsapp/what-to-send.png reaches
 * https://quibo.co.uk/... only once develop has been released to main, so this script
 * REFUSES to submit until it has fetched the URL itself and seen an image come back.
 * That preflight is the point of the script — it is the one failure mode that costs a
 * day rather than a minute.
 *
 * Usage:
 *   npm run submit:whatsapp-template                 # dry run against production URL
 *   npm run submit:whatsapp-template -- --yes        # create + submit for real
 *   npm run submit:whatsapp-template -- --base-url https://staging.quibo.co.uk
 *
 * Credentials come from the environment (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN); load
 * them from .dev.vars the way the other probe scripts do.
 */

const args = process.argv.slice(2);
const CONFIRMED = args.includes("--yes");
const baseUrlIdx = args.indexOf("--base-url");
const BASE_URL =
  baseUrlIdx !== -1 ? args[baseUrlIdx + 1] : "https://quibo.co.uk";

const MEDIA_URL = `${BASE_URL}/whatsapp/what-to-send.png`;
const TEMPLATE_NAME = "lead_form_intake_media";
const LANGUAGE = "en_GB";
const CATEGORY = "UTILITY";

// Byte-identical to the approved lead_form_intake body. Do not "improve" it here.
const BODY =
  "Hi {{1}}, it's Quibo — thanks for asking for your CIS refund check. " +
  "Send us your CIS statements and bank statements through your secure link " +
  "and we'll work out what you're owed: {{2}} — takes about two minutes.";

// Meta requires a sample for every variable, or the template is rejected unreviewed.
const SAMPLE_VARIABLES = {
  1: "Dave",
  2: `${BASE_URL}/upload/exampletoken`,
};

const API = "https://content.twilio.com/v1/Content";

function auth() {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) {
    console.error(
      "✗ TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN not set.\n" +
        "  Load them from .dev.vars first, e.g.:\n" +
        "    set -a; . .dev.vars; set +a; npm run submit:whatsapp-template",
    );
    process.exit(2);
  }
  return `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`;
}

/**
 * Refuse to submit unless the media URL really serves an image right now.
 * A HEAD can be answered by a CDN edge that would 404 a real GET, so this does a GET
 * and checks the content type it actually receives.
 */
async function preflightMedia() {
  process.stdout.write(`  · fetching ${MEDIA_URL} … `);
  let res;
  try {
    res = await fetch(MEDIA_URL);
  } catch (err) {
    console.log("FAILED");
    console.error(`\n✗ Could not reach the media URL: ${err.message}`);
    return false;
  }
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.startsWith("image/")) {
    console.log("FAILED");
    console.error(
      `\n✗ ${MEDIA_URL}\n` +
        `  HTTP ${res.status}, content-type "${type}" — expected 200 and image/*.\n\n` +
        "  WhatsApp fetches this during review, so submitting now would be REJECTED.\n" +
        "  The image ships in public/, so it goes live only when the branch carrying it\n" +
        "  is deployed to that host. For quibo.co.uk that means the develop → main\n" +
        "  release. Release first, re-run this, then set LEAD_FORM_TEMPLATE_SID.",
    );
    return false;
  }
  console.log(`ok (HTTP ${res.status}, ${type})`);
  return true;
}

async function main() {
  console.log("WhatsApp media template submission");
  console.log(`  name      ${TEMPLATE_NAME}`);
  console.log(`  language  ${LANGUAGE}`);
  console.log(`  category  ${CATEGORY}`);
  console.log(`  media     ${MEDIA_URL}`);
  console.log(`  mode      ${CONFIRMED ? "LIVE — will write" : "DRY RUN"}`);
  console.log();

  if (!(await preflightMedia())) process.exit(1);

  if (!CONFIRMED) {
    console.log(
      "\n✓ Preflight passed. Nothing was created — re-run with --yes to submit.",
    );
    return;
  }

  const headers = { Authorization: auth(), "Content-Type": "application/json" };

  console.log("\n  · creating the content resource …");
  const createRes = await fetch(API, {
    method: "POST",
    headers,
    body: JSON.stringify({
      friendly_name: TEMPLATE_NAME,
      language: LANGUAGE,
      variables: SAMPLE_VARIABLES,
      types: { "twilio/media": { body: BODY, media: [MEDIA_URL] } },
    }),
  });
  const created = await createRes.json();
  if (!createRes.ok) {
    console.error(`✗ create failed (HTTP ${createRes.status})`);
    console.error(JSON.stringify(created, null, 2));
    process.exit(1);
  }
  const sid = created.sid;
  console.log(`    ✓ created ${sid}`);

  console.log("  · submitting to Meta for approval …");
  const apprRes = await fetch(`${API}/${sid}/ApprovalRequests/whatsapp`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: TEMPLATE_NAME, category: CATEGORY }),
  });
  const appr = await apprRes.json();
  if (!apprRes.ok) {
    console.error(`✗ approval submission failed (HTTP ${apprRes.status})`);
    console.error(JSON.stringify(appr, null, 2));
    console.error(
      `\n  NOTE: content ${sid} WAS created and is now an unsubmitted template.\n` +
        "  Delete it in the Console before retrying, or the account collects orphans.",
    );
    process.exit(1);
  }

  console.log(`    ✓ submitted — status "${appr.status}"`);
  console.log(
    `\n  NEXT: approval usually lands in minutes (Meta allows up to 24h).`,
  );
  console.log(`  Poll:  GET ${API}/${sid}/ApprovalRequests`);
  console.log(`  Then set LEAD_FORM_TEMPLATE_SID to ${sid} in wrangler.jsonc.`);
  console.log(
    "  If Meta REJECTS it, change nothing: the text-only lead_form_intake stays\n" +
      "  approved and configured, so campaign 3 runs on it unaffected.",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
