import { afterEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("@/lib/env", () => ({ readEnv: () => env.value }));

import { loadFormConsent } from "./consent-config";

afterEach(() => {
  env.value = undefined;
});

it.each([true, false, null])(
  "keeps the trusted declaration %s without inferring it from wording",
  (permission) => {
    env.value = JSON.stringify({
      version: "v1",
      forms: {
        "f:1": {
          statement: "We will not contact you on WhatsApp.",
          statementSource: "meta_form_definition",
          whatsappNamedInConsent: permission,
          formName: "CIS enquiry",
        },
      },
    });
    expect(loadFormConsent("f:1")).toMatchObject({
      formId: "f:1",
      statement: "We will not contact you on WhatsApp.",
      whatsappNamedInConsent: permission,
      configVersion: "v1",
    });
    expect(loadFormConsent("f:unknown")).toBeNull();
  },
);

it.each([
  undefined,
  "{",
  '{"version":"v1","forms":{"f:1":{"statement":"Consent","whatsappNamedInConsent":"true"}}}',
])("closes intake on absent or invalid configuration", (value) => {
  env.value = value;
  expect(loadFormConsent("f:1")).toBeNull();
});

it("preserves the original consent wording byte for byte", () => {
  const statement = "  Contact me.\n";
  env.value = JSON.stringify({
    version: "v1",
    forms: {
      f: {
        statement,
        statementSource: "meta_form_definition",
        whatsappNamedInConsent: false,
      },
    },
  });
  expect(loadFormConsent("f")?.statement).toBe(statement);
});
