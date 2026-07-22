#!/usr/bin/env node
/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Seed / promote admins on the CONFIGURED Supabase project (reads SUPABASE_URL +
 * SUPABASE_SERVICE_ROLE_KEY from .dev.vars or the environment — point these at
 * quibo-test for dev). Idempotent: creates missing users, promotes existing ones.
 *
 * By DEFAULT it provisions accounts WITHOUT sending any email (admin.createUser
 * with email_confirm: true) — the safe choice for seeding a test project without
 * emailing real colleagues. Magic-link login still works for these users because
 * they exist and are confirmed. Pass --invite to instead send real Supabase invite
 * emails (use when going live so people get a branded invite link).
 *
 * Usage:
 *   node scripts/seed-admins.mjs gabriel@move37.fun aaron@… rich@… laurence@…
 *   node scripts/seed-admins.mjs --invite <email> …     # send invite emails
 *
 * Emails are passed explicitly — this script never hardcodes or guesses addresses.
 */

import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

// Merge .dev.vars (KEY=value lines) into process.env so local runs "just work".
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

async function promoteExisting(supabase, email) {
  const { error, count } = await supabase
    .from("profiles")
    .update({ role: "admin" }, { count: "exact" })
    .eq("email", email);
  if (error) return `promote failed — ${error.message}`;
  if (!count) return "exists in auth but no profile row yet";
  return null; // ok
}

async function main() {
  loadDevVars();

  const args = process.argv.slice(2);
  const sendInvite = args.includes("--invite");
  const emails = args
    .filter((a) => !a.startsWith("--"))
    .map((e) => e.trim())
    .filter(Boolean);

  if (emails.length === 0) {
    console.error(
      "Usage: node scripts/seed-admins.mjs [--invite] <email> [<email> ...]\n" +
        "No emails given — refusing to guess. Pass the exact admin addresses.",
    );
    process.exit(1);
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.");
    process.exit(1);
  }

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const base = process.env.BASE_URL;
  const redirectTo = base ? `${base}/auth/callback` : undefined;

  console.log(
    `Seeding ${emails.length} admin(s) on ${url} ` +
      `(${sendInvite ? "sending invite emails" : "no emails — createUser + confirm"})`,
  );

  for (const email of emails) {
    // 1. Create (or invite) the auth user.
    let userId;
    let createErr;
    if (sendInvite) {
      const { data, error } = await supabase.auth.admin.inviteUserByEmail(
        email,
        redirectTo ? { redirectTo } : undefined,
      );
      userId = data?.user?.id;
      createErr = error;
    } else {
      // Provision without email: confirmed user, ready for magic-link login.
      const { data, error } = await supabase.auth.admin.createUser({
        email,
        email_confirm: true,
      });
      userId = data?.user?.id;
      createErr = error;
    }

    // 2. Already exists ⇒ promote the existing profile instead of failing.
    if (createErr) {
      if (/already|registered|exists/i.test(createErr.message)) {
        const err = await promoteExisting(supabase, email);
        console.log(
          err
            ? `  ✗ ${email}: ${err}`
            : `  ✓ ${email}: already existed → promoted to admin`,
        );
        continue;
      }
      console.log(`  ✗ ${email}: ${createErr.message}`);
      continue;
    }
    if (!userId) {
      console.log(`  ✗ ${email}: no user id returned`);
      continue;
    }

    // 3. Elevate the trigger-created profile to admin (idempotent).
    const { error: upsertErr } = await supabase
      .from("profiles")
      .upsert({ id: userId, email, role: "admin" }, { onConflict: "id" });
    console.log(
      upsertErr
        ? `  ✗ ${email}: created but role upsert failed — ${upsertErr.message}`
        : `  ✓ ${email}: ${sendInvite ? "invited" : "created"} + set admin`,
    );
  }
  console.log("Done.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
