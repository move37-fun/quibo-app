/** Record the seeded case so the capture stage shoots the same one. */

import { ADMIN_EMAIL } from "../browser-testing/config.mjs";
import { HERO, serviceClient } from "./cohort.mjs";
import { loadEnv } from "./env.mjs";
import { writeManifest } from "./manifest.mjs";

const env = loadEnv();
const token = process.argv[2];
if (!token) throw new Error("usage: write-manifest.mts <token>");

const sb = serviceClient(env);
const { data: lead } = await sb
  .from("leads")
  .select("id")
  .eq("email", HERO.email)
  .single();
if (!lead) throw new Error(`hero lead ${HERO.email} not found`);

writeManifest({
  seededAt: new Date().toISOString(),
  token,
  heroLeadId: lead.id,
  heroEmail: HERO.email,
  heroName: HERO.name,
  adminEmail: ADMIN_EMAIL,
});
console.log("manifest written for", HERO.name, lead.id);
