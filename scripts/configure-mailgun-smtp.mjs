#!/usr/bin/env node
/** Switch an existing Supabase Auth project from SendGrid SMTP to Mailgun SMTP. */
import { existsSync, readFileSync } from "node:fs";

const PROJECT_REFS = {
  test: "jrfyfzmvrepjnlefimwm",
  live: "symmsokstcriudmhjdna",
};

const PRESERVED_AUTH_FIELDS = [
  "external_email_enabled",
  "rate_limit_email_sent",
  "mailer_subjects_confirmation",
  "mailer_templates_confirmation_content",
  "mailer_subjects_magic_link",
  "mailer_templates_magic_link_content",
  "mailer_subjects_invite",
  "mailer_templates_invite_content",
  "mailer_subjects_email_change",
  "mailer_templates_email_change_content",
  "mailer_subjects_reauthentication",
  "mailer_templates_reauthentication_content",
];

function loadDevVars() {
  if (!existsSync(".dev.vars")) return;
  for (const line of readFileSync(".dev.vars", "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match || match[1] in process.env) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

function readArgs() {
  const args = process.argv.slice(2);
  const target = args.includes("--test")
    ? "test"
    : args.includes("--live")
      ? "live"
      : null;
  const action = args.includes("--status")
    ? "status"
    : args.includes("--apply")
      ? "apply"
      : null;
  if (
    !target ||
    !action ||
    args.length !== 2 ||
    (args.includes("--test") && args.includes("--live")) ||
    (args.includes("--status") && args.includes("--apply"))
  ) {
    throw new Error(
      "Usage: npm run configure:mailgun-smtp -- --test|--live --status|--apply",
    );
  }
  return { target, action };
}

async function authConfig(projectRef, token, method = "GET", body) {
  const response = await fetch(
    `https://api.supabase.com/v1/projects/${projectRef}/config/auth`,
    {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
  );
  if (!response.ok) {
    // The Management API can echo SMTP fields on error. Never print its body.
    throw new Error(
      `Supabase Auth config ${method} failed (HTTP ${response.status}).`,
    );
  }
  return method === "PATCH" ? null : response.json();
}

function visibleStatus(config) {
  return {
    smtpHost: config.smtp_host ?? null,
    smtpPort: config.smtp_port ?? null,
    fromEmail: config.smtp_admin_email ?? null,
    senderName: config.smtp_sender_name ?? null,
    emailRatePerHour: config.rate_limit_email_sent ?? null,
    magicLinkTemplatePresent: Boolean(
      config.mailer_templates_magic_link_content,
    ),
    sendEmailHookEnabled: Boolean(config.hook_send_email_enabled),
  };
}

async function main() {
  loadDevVars();
  const { target, action } = readArgs();
  const token = requireEnv("SUPABASE_ACCESS_TOKEN");
  const projectRef = PROJECT_REFS[target];
  const before = await authConfig(projectRef, token);
  if (action === "status") {
    console.log(
      JSON.stringify({ project: target, ...visibleStatus(before) }, null, 2),
    );
    return;
  }
  if (before.hook_send_email_enabled) {
    throw new Error(
      "This project uses a Send Email Auth Hook; SMTP changes would not take effect.",
    );
  }
  if (before.external_email_enabled !== true) {
    throw new Error(
      "Email Auth is disabled for this project; SMTP alone cannot send links.",
    );
  }

  const region = requireEnv("MAILGUN_REGION").toLowerCase();
  if (region !== "eu" && region !== "us") {
    throw new Error("MAILGUN_REGION must be eu or us.");
  }
  const fromEmail = requireEnv("MAILGUN_FROM_EMAIL");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail)) {
    throw new Error("MAILGUN_FROM_EMAIL must be an email address.");
  }
  if (!/@(?:auth\.)?quibo\.co\.uk$/i.test(fromEmail)) {
    throw new Error(
      "MAILGUN_FROM_EMAIL must use quibo.co.uk or auth.quibo.co.uk.",
    );
  }
  const payload = {
    smtp_host: region === "eu" ? "smtp.eu.mailgun.org" : "smtp.mailgun.org",
    // Supabase's Management API validates this field as a string.
    smtp_port: "587",
    smtp_user: requireEnv("MAILGUN_SMTP_USER"),
    smtp_pass: requireEnv("MAILGUN_SMTP_PASSWORD"),
    smtp_admin_email: fromEmail,
    smtp_sender_name: "Quibo",
  };

  await authConfig(projectRef, token, "PATCH", payload);
  const after = await authConfig(projectRef, token);
  const changed = visibleStatus(after);
  if (
    changed.smtpHost !== payload.smtp_host ||
    String(changed.smtpPort) !== payload.smtp_port ||
    changed.fromEmail !== payload.smtp_admin_email ||
    after.smtp_user !== payload.smtp_user ||
    PRESERVED_AUTH_FIELDS.some((field) => after[field] !== before[field])
  ) {
    throw new Error(
      "SMTP update returned, but the follow-up config check did not match. Inspect Supabase Auth settings before sending email.",
    );
  }
  console.log(JSON.stringify({ project: target, ...changed }, null, 2));
  console.log(
    "SMTP settings saved. Request a real magic link and confirm delivery before switching another project.",
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
