import { readEnv } from "@/lib/env";
/** Enable only after registration-aware deployment and terminal-evidence review. */
export const isBankPromptRecoveryEnabled = () =>
  readEnv("BANK_PROMPT_RECOVERY_ENABLED") === "true";
