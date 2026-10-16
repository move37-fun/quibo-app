import "server-only";
import { readEnv } from "@/lib/env";

/** Unknown selectors fail closed; production continues using Twilio by default. */
export function whatsappProvider(): "twilio" | "meta" | "disabled" {
  const provider = readEnv("WHATSAPP_PROVIDER");
  if (!provider || provider === "twilio") return "twilio";
  if (provider !== "meta") return "disabled";
  try {
    const url = new URL(readEnv("BASE_URL") ?? "");
    return url.origin === "https://staging.quibo.co.uk" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname))
      ? "meta"
      : "disabled";
  } catch {
    return "disabled";
  }
}

export function metaSessionIntakeEnabled(): boolean {
  return (
    whatsappProvider() === "meta" &&
    readEnv("META_WHATSAPP_SESSION_INTAKE") === "true"
  );
}

export function metaRecipientAllowed(contact: string): boolean {
  return (
    /^\+[1-9]\d{6,14}$/.test(contact) &&
    (readEnv("META_WHATSAPP_TEST_RECIPIENTS") ?? "")
      .split(",")
      .map((s) => s.trim())
      .includes(contact)
  );
}
