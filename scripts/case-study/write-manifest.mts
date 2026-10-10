/** Record the seeded case so the capture stage shoots the same one. */
import { HERO, serviceClient } from "./cohort.mts";
import { loadEnv } from "./env.mts";
import { writeManifest } from "./manifest.mts";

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
  adminEmail: "gabriel@move37.fun",
});
console.log("manifest written for", HERO.name, lead.id);
