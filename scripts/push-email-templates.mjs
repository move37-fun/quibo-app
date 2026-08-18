#!/usr/bin/env node
/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Push the branded auth email templates (signup confirmation, magic link, invite,
 * email change, reauthentication) to a Supabase project
 * via the Management API (PATCH /v1/projects/{ref}/config/auth). Reads the rendered
 * HTML from supabase/email-templates/ — run `npm run render:emails` first if you
 * edited the templates.
 *
 * The project is chosen explicitly (never guessed): --test → quibo-test, --live →
 * quibo-live. Idempotent: the PATCH is a full overwrite of the template fields.
 *
 * Env (from .dev.vars or the environment): SUPABASE_ACCESS_TOKEN (a Supabase personal
 * access token / PAT). Set DRY_RUN=1 to report without writing.
 *
 * Usage: node scripts/push-email-templates.mjs --test | --live   [DRY_RUN=1]
 */

import { existsSync, readFileSync } from "node:fs";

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

// Project refs — quibo-test (staging) and quibo-live (production).
const PROJECT_REFS = {
  test: "jrfyfzmvrepjnlefimwm",
  live: "symmsokstcriudmhjdna",
};

function readTemplate(name) {
  return readFileSync(`supabase/email-templates/${name}.html`, "utf8");
}

async function main() {
  loadDevVars();

  const args = process.argv.slice(2);
  const envName = args.includes("--live")
    ? "live"
    : args.includes("--test")
      ? "test"
      : null;
  if (!envName) {
    console.error(
      "Usage: node scripts/push-email-templates.mjs --test | --live",
    );
    process.exit(1);
  }

  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) {
    console.error("Missing SUPABASE_ACCESS_TOKEN (Supabase PAT).");
    process.exit(1);
  }

  const projectRef = PROJECT_REFS[envName];
  const payload = {
    mailer_subjects_confirmation:
      "Confirm your email to finish signing up to Quibo",
    mailer_templates_confirmation_content: readTemplate("confirmation"),
    mailer_subjects_magic_link: "Your Quibo sign-in link",
    mailer_templates_magic_link_content: readTemplate("magic-link"),
    mailer_subjects_invite: "You've been invited to Quibo",
    mailer_templates_invite_content: readTemplate("invite"),
    mailer_subjects_email_change: "Confirm your new email address",
    mailer_templates_email_change_content: readTemplate("email-change"),
    mailer_subjects_reauthentication: "{{ .Token }} is your verification code",
    mailer_templates_reauthentication_content: readTemplate("reauthentication"),
  };

  if (process.env.DRY_RUN === "1") {
    console.log(
      `DRY_RUN=1 — would PATCH ${envName} (${projectRef}) with confirmation + magic_link + invite + email_change + reauthentication templates. Not writing.`,
    );
    return;
  }

  const res = await fetch(
    `https://api.supabase.com/v1/projects/${projectRef}/config/auth`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    },
  );

  if (!res.ok) {
    console.error(`  ✗ ${res.status} ${await res.text()}`);
    process.exit(1);
  }
  console.log(
    `  ✓ pushed confirmation + magic_link + invite + email_change + reauthentication templates to ${envName} (${projectRef})`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
