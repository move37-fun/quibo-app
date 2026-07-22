#!/usr/bin/env node
/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Seed / promote admins on the CONFIGURED Supabase project (reads SUPABASE_URL +
 * SUPABASE_SERVICE_ROLE_KEY from .dev.vars or the environment — point these at
 * quibo-test for dev). Idempotent: invites new emails, promotes existing users.
 *
 * Usage:
 *   node scripts/seed-admins.mjs gabriel@move37.fun aaron@… rich@… laurence@…
 *
 * Emails are passed explicitly on the command line — this script never hardcodes
 * or guesses addresses. Safe to re-run.
 */

import { readFileSync, existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

// Merge .dev.vars (KEY=value lines) into process.env so local runs "just work".
function loadDevVars() {
  const path = ".dev.vars";
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1];
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

async function main() {
  loadDevVars();

  const emails = process.argv.slice(2).map((e) => e.trim()).filter(Boolean);
  if (emails.length === 0) {
    console.error(
      "Usage: node scripts/seed-admins.mjs <email> [<email> ...]\n" +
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

  console.log(`Seeding ${emails.length} admin(s) on ${url}`);
  for (const email of emails) {
    const { data, error } = await supabase.auth.admin.inviteUserByEmail(
      email,
      redirectTo ? { redirectTo } : undefined,
    );

    if (error) {
      // Already registered ⇒ promote the existing profile.
      if (/already|registered|exists/i.test(error.message)) {
        const { error: updErr, count } = await supabase
          .from("profiles")
          .update({ role: "admin" }, { count: "exact" })
          .eq("email", email);
        if (updErr) {
          console.log(`  ✗ ${email}: promote failed — ${updErr.message}`);
        } else if (!count) {
          console.log(`  ✗ ${email}: exists in auth but no profile row yet`);
        } else {
          console.log(`  ✓ ${email}: already existed → promoted to admin`);
        }
        continue;
      }
      console.log(`  ✗ ${email}: ${error.message}`);
      continue;
    }

    const userId = data.user?.id;
    if (!userId) {
      console.log(`  ✗ ${email}: invite returned no user`);
      continue;
    }
    const { error: upsertErr } = await supabase
      .from("profiles")
      .upsert({ id: userId, email, role: "admin" }, { onConflict: "id" });
    if (upsertErr) {
      console.log(`  ✗ ${email}: invited but role upsert failed — ${upsertErr.message}`);
    } else {
      console.log(`  ✓ ${email}: invited + set admin`);
    }
  }
  console.log("Done.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
