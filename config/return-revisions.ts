import { readEnv } from "@/lib/env";

/** Enable only after the additive purchase/revision migration is installed. */
export const RETURN_REVISIONS_ENABLED =
  readEnv("RETURN_REVISIONS_ENABLED") === "true";
