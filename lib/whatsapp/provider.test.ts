import { beforeEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({}) as Record<string, string>);
vi.mock("@/lib/env", () => ({ readEnv: (key: string) => env[key] }));

import {
  metaRecipientAllowed,
  metaSessionIntakeEnabled,
  whatsappProvider,
} from "./provider";

const staging = {
  origin: "https://staging.quibo.co.uk",
  phone: "1156673040873524",
  from: "+447414145403",
};
const production = {
  origin: "https://quibo.co.uk",
  phone: "1283969978125193",
  from: "+447728327316",
};
function configure(sender: typeof staging) {
  Object.assign(env, {
    WHATSAPP_PROVIDER: "meta",
    BASE_URL: sender.origin,
    SUPABASE_URL:
      sender === staging
        ? "https://jrfyfzmvrepjnlefimwm.supabase.co"
        : "https://symmsokstcriudmhjdna.supabase.co",
    META_WHATSAPP_PHONE_NUMBER_ID: sender.phone,
    META_WHATSAPP_FROM: sender.from,
    META_WHATSAPP_BUSINESS_ACCOUNT_ID: "1140247398511626",
    META_WHATSAPP_TEST_RECIPIENTS: "+33639980000",
  });
}
beforeEach(() => {
  for (const key of Object.keys(env)) delete env[key];
});

it.each([staging, production])(
  "accepts the correct real sender for $origin",
  (sender) => {
    configure(sender);
    expect(whatsappProvider()).toBe("meta");
  },
);
it.each([staging, production])(
  "refuses swapped sender identities on $origin",
  (sender) => {
    configure(sender);
    const other = sender === staging ? production : staging;
    env.META_WHATSAPP_PHONE_NUMBER_ID = other.phone;
    expect(whatsappProvider()).toBe("disabled");
    env.META_WHATSAPP_PHONE_NUMBER_ID = sender.phone;
    env.META_WHATSAPP_FROM = other.from;
    expect(whatsappProvider()).toBe("disabled");
  },
);
it("refuses the Facebook test sender on either deployed origin", () => {
  for (const sender of [staging, production]) {
    configure(sender);
    env.META_WHATSAPP_FROM = "+15556485608";
    env.META_WHATSAPP_PHONE_NUMBER_ID = "1162597370267284";
    expect(whatsappProvider()).toBe("disabled");
  }
});
it("keeps staging allowlisted and denies an absent list", () => {
  configure(staging);
  expect(metaRecipientAllowed("+33639980000")).toBe(true);
  expect(metaRecipientAllowed("+447700900001")).toBe(false);
  delete env.META_WHATSAPP_TEST_RECIPIENTS;
  expect(metaRecipientAllowed("+33639980000")).toBe(false);
});
it("allows production customers only with a valid production configuration", () => {
  configure(production);
  delete env.META_WHATSAPP_TEST_RECIPIENTS;
  expect(metaRecipientAllowed("+447700900001")).toBe(true);
  expect(metaRecipientAllowed("invalid")).toBe(false);
  env.META_WHATSAPP_FROM = staging.from;
  expect(metaRecipientAllowed("+447700900001")).toBe(false);
});
it("never enables session intake in production", () => {
  configure(production);
  env.META_WHATSAPP_SESSION_INTAKE = "true";
  expect(metaSessionIntakeEnabled()).toBe(false);
});
it("refuses an unknown host and mismatched database", () => {
  configure(staging);
  env.BASE_URL = "https://staging.quibo.co.uk.evil.test";
  expect(whatsappProvider()).toBe("disabled");
  env.BASE_URL = staging.origin;
  env.SUPABASE_URL = "https://symmsokstcriudmhjdna.supabase.co";
  expect(whatsappProvider()).toBe("disabled");
});

it("refuses the old Twilio-funded messaging account on either deployed origin", () => {
  for (const sender of [staging, production]) {
    configure(sender);
    env.META_WHATSAPP_BUSINESS_ACCOUNT_ID = "2210115749786416";
    expect(whatsappProvider()).toBe("disabled");
  }
});
