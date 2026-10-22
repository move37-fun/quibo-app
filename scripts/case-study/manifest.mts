/**
 * What stage 1 (seed) hands to stage 2 (shoot).
 *
 * Capture must not have to rediscover which lead and token the seeding run produced, or
 * the two stages could drift onto different cases. The manifest sits beside the PNGs so a
 * human can see what a given batch of screenshots was taken from.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OUTPUT_DIR } from "./env.mjs";

export interface Manifest {
  /** ISO timestamp of the seeding run that produced this case. */
  seededAt: string;
  /** Tokenised journey link for the hero case. */
  token: string;
  heroLeadId: string;
  heroEmail: string;
  heroName: string;
  /** Account used for admin screenshots. */
  adminEmail: string;
}

const PATH = join(OUTPUT_DIR, "manifest.json");

export function writeManifest(manifest: Manifest): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(PATH, `${JSON.stringify(manifest, null, 2)}\n`);
}

export function readManifest(): Manifest {
  if (!existsSync(PATH)) {
    throw new Error(`No manifest at ${PATH}. Run the seed stage first.`);
  }
  return JSON.parse(readFileSync(PATH, "utf8")) as Manifest;
}
