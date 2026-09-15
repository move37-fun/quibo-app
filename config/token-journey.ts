/**
 * The stepped tokenised journey: one route segment per step behind the upload
 * token, with `/upload/[token]` redirecting to whichever step the subbie's
 * artefacts say they are on.
 *
 * DEFAULT CLOSED, and it ships dark on purpose. The single-page journey at
 * `/upload/[token]` is live and carrying real customers, so the stepped routes
 * land unreachable and are switched on per environment once they have been
 * walked end to end.
 *
 * ⚠️ THIS FLAG CHANGES WHERE A STATION LIVES, not merely whether a page exists.
 * `cis_documents` is `/upload/<token>` while it is off and `/upload/<token>/cis`
 * while it is on, so the rail and the redirector both have to be told which
 * world they are in. `stepPathFor` (lib/journey/stations.ts) is the one place
 * that answers, and it takes the flag as an argument rather than importing it,
 * so the journey module stays pure.
 */
import { readEnv } from "@/lib/env";

export const TOKEN_JOURNEY_STEPPED =
  readEnv("TOKEN_JOURNEY_STEPPED") === "true";
