import "server-only";
import { readEnv } from "@/lib/env";

// Bind deployed senders to their origin and database. A copied staging binding must
// never send from the production number or persist into the production inbox.
const realSenders: Record<
  string,
  { phone: string; from: string; database: string }
> = {
  "https://staging.quibo.co.uk": {
    phone: "1156673040873524",
    from: "+447414145403",
    database: "https://jrfyfzmvrepjnlefimwm.supabase.co",
  },
  "https://quibo.co.uk": {
    phone: "1283969978125193",
    from: "+447728327316",
    database: "https://symmsokstcriudmhjdna.supabase.co",
  },
};

/** Unknown selectors and mismatched environment bindings fail closed. */
export function whatsappProvider(): "twilio" | "meta" | "disabled" {
  const provider = readEnv("WHATSAPP_PROVIDER");
  if (!provider || provider === "twilio") return "twilio";
  if (provider !== "meta") return "disabled";
  try {
    const url = new URL(readEnv("BASE_URL") ?? "");
    if (url.username || url.password) return "disabled";
    if (
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(url.hostname)
    )
      return "meta";
    const expected = realSenders[url.origin];
    return expected &&
      readEnv("META_WHATSAPP_PHONE_NUMBER_ID") === expected.phone &&
      readEnv("META_WHATSAPP_FROM") === expected.from &&
      readEnv("SUPABASE_URL") === expected.database &&
      readEnv("META_WHATSAPP_BUSINESS_ACCOUNT_ID") === "2210115749786416"
      ? "meta"
      : "disabled";
  } catch {
    return "disabled";
  }
}

export function metaSessionIntakeEnabled(): boolean {
  return (
    whatsappProvider() === "meta" &&
    new URL(readEnv("BASE_URL") as string).origin !== "https://quibo.co.uk" &&
    readEnv("META_WHATSAPP_SESSION_INTAKE") === "true"
  );
}

export function metaRecipientAllowed(contact: string): boolean {
  if (whatsappProvider() !== "meta") return false;
  // Real production accepts customers; staging/local always require the test list.
  const production =
    new URL(readEnv("BASE_URL") as string).origin === "https://quibo.co.uk";
  return (
    /^\+[1-9]\d{6,14}$/.test(contact) &&
    (production ||
      (readEnv("META_WHATSAPP_TEST_RECIPIENTS") ?? "")
        .split(",")
        .map((s) => s.trim())
        .includes(contact))
  );
}
