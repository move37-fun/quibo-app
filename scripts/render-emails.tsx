/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Render the branded react-email templates to static HTML under
 * supabase/email-templates/. The committed HTML is what scripts/push-email-templates.mjs
 * uploads to Supabase, and it's reviewable in the PR diff. Supabase Go-template
 * placeholders ({{ .ConfirmationURL }} etc.) are preserved verbatim by the renderer.
 *
 * Usage: tsx scripts/render-emails.tsx  (or: npm run render:emails)
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { render } from "@react-email/render";
import Confirmation from "../emails/confirmation";
import EmailChange from "../emails/email-change";
import Invite from "../emails/invite";
import MagicLink from "../emails/magic-link";
import Reauthentication from "../emails/reauthentication";

const OUT_DIR = "supabase/email-templates";

const templates = [
  // Highest-volume email: every self-serve signup gets one.
  { name: "confirmation", element: <Confirmation /> },
  { name: "magic-link", element: <MagicLink /> },
  { name: "invite", element: <Invite /> },
  { name: "email-change", element: <EmailChange /> },
  { name: "reauthentication", element: <Reauthentication /> },
];

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const { name, element } of templates) {
    const html = await render(element, { pretty: true });
    const path = `${OUT_DIR}/${name}.html`;
    writeFileSync(path, html);
    console.log(`  ✓ ${path}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
