/** Real staging admin authentication, with no email delivery or application bypass. */
import { chmodSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { signInAs } from "../case-study/session.mjs";
import {
  ADMIN_EMAIL,
  CDP_URL,
  loadTestingTarget,
  PRIVATE_DIR,
} from "./config.mjs";

let phase = "validating the target";

async function main() {
  const env = loadTestingTarget();
  const headed = process.argv.includes("--headed");
  phase =
    "checking the app's login route (start the dev server and enable ADMIN_DASHBOARD_ENABLED)";
  const login = await fetch(`${env.origin}/login`, { redirect: "manual" });
  if (!login.ok) throw new Error("Login is unavailable.");
  phase = "provisioning the staging test admin";
  mkdirSync(PRIVATE_DIR, { recursive: true, mode: 0o700 });
  chmodSync(PRIVATE_DIR, 0o700);
  const sb = createClient(env.supabaseUrl, env.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Only this reserved test identity can be provisioned or promoted by this command.
  const { data: existing, error: readError } = await sb
    .from("profiles")
    .select("id, role")
    .eq("email", ADMIN_EMAIL)
    .maybeSingle();
  if (readError) throw new Error("Could not read the test admin profile.");
  let userId = existing?.id;
  if (!userId) {
    const { data, error } = await sb.auth.admin.createUser({
      email: ADMIN_EMAIL,
      email_confirm: true,
    });
    if (error || !data.user)
      throw new Error(
        "Could not create the test admin; check Auth and profiles for this address.",
      );
    userId = data.user.id;
  }
  const { data: profile, error: roleError } = await sb
    .from("profiles")
    .upsert(
      {
        id: userId,
        email: ADMIN_EMAIL,
        role: "admin",
        display_name: "Browser Test Admin",
      },
      { onConflict: "id" },
    )
    .select("id, role")
    .single();
  if (roleError || profile?.role !== "admin")
    throw new Error("Test admin role could not be verified.");

  // The persistent profile belongs only to this app's tests. MCP attaches to its loopback CDP port.
  phase =
    "launching Edge (close any existing Quibo testing window using port 9222)";
  const context = headed
    ? await chromium.launchPersistentContext(
        resolve(PRIVATE_DIR, "edge-profile"),
        {
          channel: "msedge",
          headless: false,
          viewport: null,
          args: [
            "--remote-debugging-address=127.0.0.1",
            "--remote-debugging-port=9222",
          ],
        },
      )
    : await (await chromium.launch({ channel: "msedge" })).newContext();
  try {
    phase = "redeeming the magic link through the app";
    await signInAs(context, ADMIN_EMAIL, env);
    phase = "verifying the rendered admin page";
    const page = context.pages()[0] ?? (await context.newPage());
    const response = await page.goto(`${env.origin}/admin`, {
      waitUntil: "networkidle",
    });
    if (!response?.ok() || new URL(page.url()).pathname !== "/admin")
      throw new Error(
        "Admin page refused access; check the app origin and ADMIN_DASHBOARD_ENABLED.",
      );
    await expect(
      page.getByRole("link", { name: "Leads", exact: true }).first(),
    ).toBeVisible();
    await context.storageState({ path: env.statePath });
    chmodSync(env.statePath, 0o600);
    console.log(`Admin verified: ${ADMIN_EMAIL} on ${env.origin}`);
    console.log(`Private storage state: ${env.statePath}`);
    if (headed) {
      console.log(
        `Edge ready for manual testing and DevTools MCP at ${CDP_URL}. Close the testing window to stop.`,
      );
      await new Promise<void>((done) => context.once("close", () => done()));
    }
  } finally {
    await context.browser()?.close();
  }
}

// Playwright errors can embed credential-bearing callback URLs. Keep those out of logs.
main().catch(() => {
  console.error(
    `Admin setup failed while ${phase}. No session was exported by this attempt.`,
  );
  process.exitCode = 1;
});
