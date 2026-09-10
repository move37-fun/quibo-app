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
 * WHY THE BODY IS NO LONGER BYTE-IDENTICAL to the approved text-only template. It was,
 * deliberately, so that a rejection would be attributable to the picture rather than the
 * words. That trade was re-decided on 2026-09-10: the picture and the come-back wording
 * now ship in ONE submission, because the two cycles are strictly sequential — the second
 * only means anything once the first comes back — and two Meta review rounds do not fit
 * before the 14 September launch with a weekend inside it. The attribution was worth less
 * than it looked: a rejection breaks nothing, because the text-only `lead_form_intake`
 * stays approved and configured, so campaign 3 runs on it either way. Against that, a
 * rejection burns the template NAME for 30 days — so two cycles meant two chances to burn
 * one, the first of them spent on wording we intended to discard.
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

/**
 * The FALLBACK intake body — sent when there is no quotable figure (VAT gate, unsupported
 * region, no refund due, unparseable pay). `intakeTemplateFor` prefers the three-variable
 * `lead_form_intake_estimate_expectations` whenever a figure exists, so most leads never
 * see this one; that is exactly why it drifted, and why it is now modelled on that
 * approved variant clause for clause. Two reasons: a body close to one Meta has already
 * passed is a safer review, and the two must not disagree about what the subbie is being
 * asked to do. Hence Rich's 30-minute framing in place of the old "takes about two
 * minutes", and the tax year spelled out.
 *
 * ⚠️ EXACTLY TWO VARIABLES, AND IT MUST NOT END ON ONE. The fallback branch supplies the
 * name and the link and nothing else; an undefined variable is delivered to the subbie as
 * the SAMPLE value, and Meta rejects a body whose final token is a placeholder.
 *
 * ⚠️ NO "check your junk folder for our email" line, unlike the estimate variant that
 * carries one. No mail is sent at lead-form intake — `createCustomerAccount` passes
 * `email_confirm: true`, which suppresses it — so that line promises post that never
 * arrives, which Rich vetoed (00:40:12). Its presence in the estimate template is a live
 * copy bug, tracked separately; do not copy it here.
 *
 * The 90-day clause is Rich's come-back wording (abandonment worry, 00:37:30). The STOP
 * line brings this template into line with every other one in the intake family — the
 * text-only `lead_form_intake` it replaces was the only one lacking it.
 */
const BODY =
  "Hi {{1}}, it's Quibo — thanks for asking for your CIS refund check. " +
  "Here's your link to finish it: {{2}}. Please set aside about 30 minutes and do it " +
  "sat down with your paperwork rather than on the go — it's not a five-minute job, " +
  "and you'll need your CIS and bank statements for the tax year 6 April 2025 to " +
  "5 April 2026. Your link stays live for 90 days, so whatever you send is saved and " +
  "you can pick up where you left off. " +
  "Reply STOP if you'd rather we didn't message you.";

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
