#!/usr/bin/env node
/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Create and submit a corrected version of the ESTIMATE lead-form WhatsApp template
 * (`lead_form_intake_estimate_expectations`) to Meta, via the Twilio Content API.
 *
 * WHY. The approved template tells the subbie:
 *
 *     "If you can't see our email with your sign-in link, please check your junk folder."
 *
 * No email is sent at lead-form intake. `lib/lead-form/intake.ts` calls
 * `createCustomerAccount`, which passes `email_confirm: true` to `auth.admin.createUser`,
 * and that flag SUPPRESSES the confirmation mail; nothing in that path mints or sends a
 * sign-in link. So the line sends the subbie hunting for post that was never sent — at
 * the exact moment we are asking them to hand over bank statements. Rich vetoed precisely
 * this wording (00:40:12); it reached this template because it was authored separately.
 *
 * IT IS NOT A COSMETIC FIX. `intakeTemplateFor` PREFERS this template whenever there is a
 * quotable figure, so it is the majority path — the two-variable `lead_form_intake`
 * fallback only fires when there is no figure (VAT gate, unsupported region, no refund
 * due, unparseable pay).
 *
 * WHY A SECOND TEMPLATE RATHER THAN AN EDIT. Twilio content templates are immutable — the
 * Console offers "duplicate", not "edit". So this is necessarily a new template with a new
 * Content SID, and `LEAD_FORM_ESTIMATE_TEMPLATE_SID` has to move with it.
 *
 * WHY A NEW NAME. A WhatsApp template name is unique per WABA, and the existing name
 * belongs to the approved template still in service. Separately, a REJECTION burns a name
 * for 30 days — so never retry under a name that has just been rejected either.
 *
 * ⚠️ WHY THE DELETION IS THE *ONLY* CHANGE, and why the come-back wording is deliberately
 * NOT added here. At the moment this was submitted the 90-day come-back clause was still
 * UNREVIEWED, sitting in Meta's queue on `lead_form_intake_media`. Putting an unreviewed
 * clause on both submissions at once risks losing BOTH to the same cause, and the cost of
 * losing this one is that the false promise stays live on the majority path. So this
 * template changes by one deletion and nothing else — as close to an unrejectable
 * submission as it gets.
 *
 * That clause has SINCE been approved on `lead_form_intake_media`, so it is now proven and
 * could be added here in a later cycle. Weigh that against spending another review round:
 * the deletion is the part that stops us lying to people, and it is already in flight.
 *
 * (To be exact: the deletion is the only change to the WORDS. `--media` below changes the
 * HEADER as well, which is a different axis — same BODY, picture added above it.)
 *
 * ⚠️ DRY RUN BY DEFAULT. This WRITES to Twilio and submits to Meta — pass --yes to do it
 * for real. Both are external, and the submission is visible to Meta's reviewers.
 *
 * --media SUBMITS THE SAME BODY WITH THE "what to send" PICTURE as a media header, and
 * that variant is the one the estimate slot should end up on. Reason: intakeTemplateFor
 * checks the estimate branch FIRST and returns whenever there is a quotable figure, so a
 * text-only estimate template reaches MOST leads while the picture would only reach the
 * figure-free minority — backwards, since James Barlow's ask was that subbies do not know
 * what a CIS statement looks like, which is true of all of them. Both variants share the
 * ONE `BODY` constant below, so the wording cannot drift between them.
 *
 * Usage:
 *   npm run submit:whatsapp-estimate-template                    # dry run, text variant
 *   npm run submit:whatsapp-estimate-template -- --yes           # submit text variant
 *   npm run submit:whatsapp-estimate-template -- --media         # dry run, WITH picture
 *   npm run submit:whatsapp-estimate-template -- --media --yes   # submit WITH picture
 *
 * Credentials come from the environment (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN); load
 * them from .dev.vars the way the other probe scripts do.
 */

const args = process.argv.slice(2);
const CONFIRMED = args.includes("--yes");
const MEDIA = args.includes("--media");
const baseUrlIdx = args.indexOf("--base-url");
const BASE_URL =
  baseUrlIdx !== -1 ? args[baseUrlIdx + 1] : "https://quibo.co.uk";

// The approved template this one corrects. Read at run time so the preflight below
// compares against what Meta actually holds, not against a copy pasted into this file.
const SOURCE_SID = "HXa022e76d74e3355faf9453a0598a4a9c";

// The SAME picture the fallback template carries, so both intake messages show the
// subbie the same thing rather than two different illustrations of one request.
const MEDIA_URL = `${BASE_URL}/whatsapp/what-to-send.png`;

// A WhatsApp template name is unique per WABA, so the two header variants need
// different names. ⚠️ A rejection burns a name for 30 days — never retry under one
// that has just been rejected.
const TEMPLATE_NAME = MEDIA
  ? "lead_form_intake_estimate_expectations_media"
  : "lead_form_intake_estimate_expectations_v2";
const LANGUAGE = "en_GB";
const CATEGORY = "UTILITY";

// The one sentence being removed, with its trailing space, exactly as approved.
const REMOVED_SENTENCE =
  "If you can't see our email with your sign-in link, please check your junk folder. ";

/**
 * The corrected body. Kept as a literal rather than derived, so the submitted wording is
 * reviewable in the diff of this file — but `preflightBody` below REFUSES to submit unless
 * it is exactly the live approved body minus REMOVED_SENTENCE, which is what stops a
 * retyping slip from reaching a subbie.
 *
 * ⚠️ THREE variables ({{1}} name, {{2}} refund figure, {{3}} link), and it must not end on
 * one. An undefined variable is delivered to the subbie as the SAMPLE value — on this
 * template that means a made-up refund amount, so all three must be supplied at send time.
 */
const BODY =
  "Hi {{1}}, it's Quibo - thanks for asking for your CIS refund check. " +
  "From the monthly pay you gave us, your estimated refund is {{2}}. " +
  "Here's your link to see the full figure: {{3}}. " +
  "Please set aside about 30 minutes and do it sat down with your paperwork rather " +
  "than on the go - it's not a five-minute job, and you'll need your CIS and bank " +
  "statements for the tax year 6 April 2025 to 5 April 2026. " +
  "Reply STOP if you'd rather we didn't message you.";

// Meta requires a sample for every variable, or the template is rejected unreviewed.
const SAMPLE_VARIABLES = {
  1: "Dave",
  2: "£1,240",
  3: "https://quibo.co.uk/upload/exampletoken",
};

const API = "https://content.twilio.com/v1/Content";

function auth() {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) {
    console.error(
      "✗ TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN not set.\n" +
        "  Load them from .dev.vars first, e.g.:\n" +
        "    set -a; . .dev.vars; set +a; npm run submit:whatsapp-estimate-template",
    );
    process.exit(2);
  }
  return `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`;
}

/**
 * Refuse to submit unless BODY is EXACTLY the live approved body with REMOVED_SENTENCE
 * taken out. This is the point of the script: the wording is regulated-adjacent copy that
 * has already passed Meta once, so any difference beyond the intended deletion is a
 * mistake — a retyped em dash, a lost tax year, a dropped STOP line. Catching that here
 * costs a second; catching it after approval costs another review cycle, and catching it
 * never means shipping wrong copy to every lead on the majority path.
 */
async function preflightBody(headers) {
  process.stdout.write(`  · fetching approved ${SOURCE_SID} … `);
  const res = await fetch(`${API}/${SOURCE_SID}`, { headers });
  if (!res.ok) {
    console.log("FAILED");
    console.error(
      `\n✗ Could not read the source template (HTTP ${res.status}).`,
    );
    return false;
  }
  const json = await res.json();
  const approved = Object.values(json.types ?? {})[0]?.body;
  if (!approved) {
    console.log("FAILED");
    console.error("\n✗ The source template has no body — wrong SID?");
    return false;
  }
  console.log("ok");

  if (!approved.includes(REMOVED_SENTENCE)) {
    console.error(
      "\n✗ The approved body no longer contains the sentence this script removes.\n" +
        "  Someone has already changed it, or the wording drifted. Re-read the live\n" +
        "  template before submitting anything.\n\n" +
        `  looking for: ${REMOVED_SENTENCE}`,
    );
    return false;
  }

  // Preserve the historical deletion while applying the approved hyphen-only copy.
  const expected = approved.replace(REMOVED_SENTENCE, "").replace(/[—–]/g, "-");
  if (expected !== BODY) {
    console.error(
      "\n✗ BODY is not the approved body minus that one sentence.\n\n" +
        `  expected (${expected.length} chars):\n    ${expected}\n\n` +
        `  BODY     (${BODY.length} chars):\n    ${BODY}\n\n` +
        "  Fix BODY to match — do not 'improve' the wording here.",
    );
    return false;
  }

  console.log(`  · removing: "${REMOVED_SENTENCE.trim()}"`);
  console.log(
    `  · body ${approved.length} → ${BODY.length} chars, otherwise identical`,
  );
  return true;
}

/**
 * --media only: refuse unless the header image really serves an image right now.
 * WhatsApp FETCHES it during review, so a URL that 404s is a REJECTION rather than a
 * retry — and a rejection burns the template name for 30 days. A HEAD can be answered by
 * a CDN edge that would 404 a real GET, so this does a GET and checks the type received.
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
        "  The image ships in public/, so it is live only where the branch carrying it\n" +
        "  has been deployed. For quibo.co.uk that means the develop → main release.",
    );
    return false;
  }
  console.log(`ok (HTTP ${res.status}, ${type})`);
  return true;
}

async function main() {
  console.log(
    "WhatsApp estimate template submission (removes the email promise)",
  );
  console.log(`  name      ${TEMPLATE_NAME}`);
  console.log(`  language  ${LANGUAGE}`);
  console.log(`  category  ${CATEGORY}`);
  console.log(`  source    ${SOURCE_SID}`);
  console.log(`  header    ${MEDIA ? `IMAGE — ${MEDIA_URL}` : "text only"}`);
  console.log(`  mode      ${CONFIRMED ? "LIVE — will write" : "DRY RUN"}`);
  console.log();

  const headers = { Authorization: auth(), "Content-Type": "application/json" };

  if (!(await preflightBody(headers))) process.exit(1);
  if (MEDIA && !(await preflightMedia())) process.exit(1);

  if (!CONFIRMED) {
    console.log(
      "\n✓ Preflight passed. Nothing was created — re-run with --yes to submit.",
    );
    return;
  }

  console.log("\n  · creating the content resource …");
  const createRes = await fetch(API, {
    method: "POST",
    headers,
    body: JSON.stringify({
      friendly_name: TEMPLATE_NAME,
      language: LANGUAGE,
      variables: SAMPLE_VARIABLES,
      // Same BODY either way — only the header differs, which is the whole point of
      // sharing one constant between the two variants.
      types: MEDIA
        ? { "twilio/media": { body: BODY, media: [MEDIA_URL] } }
        : { "twilio/text": { body: BODY } },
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
  console.log(`\n  Poll:  GET ${API}/${sid}/ApprovalRequests`);
  console.log(
    `  Then set LEAD_FORM_ESTIMATE_TEMPLATE_SID to ${sid} in BOTH wrangler.jsonc blocks.`,
  );
  console.log(
    "  If Meta REJECTS it, change nothing: the current template stays approved and\n" +
      "  configured, so the campaign keeps sending — with the wrong line, which is why\n" +
      "  this wants resubmitting under a NEW name rather than left alone.",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
