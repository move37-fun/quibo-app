import { readEnv } from "@/lib/env";

/** Enable only after additive schema and supported-layout staging verification. */
export const isBankSourceValidationEnabled = () =>
  readEnv("BANK_RUNNING_BALANCE_VALIDATION_ENABLED") === "true";
