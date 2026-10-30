import { describe, expect, it, vi } from "vitest";
import {
  fetchTwilioTemplateBody,
  renderTemplateBody,
  sendableTemplates,
} from "@/lib/whatsapp/templates";

it("reads approved media-template wording before an automated send", async () => {
  vi.stubEnv("TWILIO_ACCOUNT_SID", "AC1");
  vi.stubEnv("TWILIO_AUTH_TOKEN", "secret");
  const fetcher = vi.fn().mockResolvedValue(
    Response.json({
      contents: [
        content({
          sid: "HX_media",
          types: {
            "twilio/media": { body: "Open {{1}}", media: ["image"] },
          },
        }),
      ],
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  try {
    expect(await fetchTwilioTemplateBody("HX_media")).toBe("Open {{1}}");
    expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe("manual");
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

/**
 * The payload shape and every excluded case here are taken from the REAL Twilio account
 * (GET /v2/ContentAndApprovals, 2026-08-21), which returned 13 contents. That matters:
 * the account holds far more than the two reminder templates this work was for, and each
 * exclusion below is a thing an operator would otherwise have been offered — a MARKETING
 * template, a quick-reply whose buttons the stored record would silently drop, and three
 * of Twilio's own unsubmitted samples.
 *
 * `approval_requests` is a FLAT object with `status`/`category`, not keyed by channel.
 * That was assumed wrong when this was designed and corrected against the live payload;
 * the fixture keeps the real shape so a future refactor can't quietly reintroduce the
 * guess.
 */

/** One content entry, shaped exactly like the live API's. */
function content(over: Record<string, unknown> = {}) {
  return {
    sid: "HX0cff24ada5987b37a488fc16fd54eccf",
    friendly_name: "statements_reminder_day2",
    language: "en_GB",
    variables: { "1": "Dave" },
    types: { "twilio/text": { body: "Hi {{1}}, it's Gabriel at Quibo." } },
    approval_requests: { status: "approved", category: "UTILITY" },
    ...over,
  };
}

describe("sendableTemplates", () => {
  it("keeps an approved UTILITY twilio/text template, with its variables", () => {
    const [t] = sendableTemplates({ contents: [content()] });
    expect(t.sid).toBe("HX0cff24ada5987b37a488fc16fd54eccf");
    expect(t.name).toBe("statements_reminder_day2");
    expect(t.language).toBe("en_GB");
    expect(t.body).toBe("Hi {{1}}, it's Gabriel at Quibo.");
    // The sample value is carried through — the picker shows it as an input hint.
    expect(t.variables).toEqual({ "1": "Dave" });
  });

  it("drops an unsubmitted template — Twilio's own samples sit at this status", () => {
    const payload = {
      contents: [
        content({
          friendly_name: "verifications_2fa_template",
          approval_requests: { status: "unsubmitted", category: "" },
        }),
      ],
    };
    expect(sendableTemplates(payload)).toEqual([]);
  });

  it("drops a MARKETING template even when approved", () => {
    // first20_refund_followup is approved and live, and is deliberately NOT offered:
    // marketing carries stricter opt-in rules and WEB_CONSENT_STATEMENT does not name
    // WhatsApp. If this test starts failing, the consent wording is the thing to check.
    const payload = {
      contents: [
        content({
          friendly_name: "first20_refund_followup",
          approval_requests: { status: "approved", category: "MARKETING" },
        }),
      ],
    };
    expect(sendableTemplates(payload)).toEqual([]);
  });

  it("drops a non-text content type, so a quick-reply is never sent body-only", () => {
    const payload = {
      contents: [
        content({
          friendly_name: "expense_confirmation_nudge",
          types: { "twilio/quick-reply": { body: "Was this for work?" } },
        }),
      ],
    };
    expect(sendableTemplates(payload)).toEqual([]);
  });

  it("drops a template that pairs text WITH a richer type", () => {
    // The dangerous middle case: a body exists, so a naive reader would send it and
    // silently discard the buttons the customer actually saw.
    const payload = {
      contents: [
        content({
          types: {
            "twilio/text": { body: "Hi {{1}}" },
            "twilio/quick-reply": { body: "Hi {{1}}" },
          },
        }),
      ],
    };
    expect(sendableTemplates(payload)).toEqual([]);
  });

  it("skips a malformed entry without emptying the whole picker", () => {
    // One bad content must not cost the operator every other template.
    const payload = {
      contents: [{ sid: 42 }, null, content()],
    };
    expect(sendableTemplates(payload)).toHaveLength(1);
  });

  it("returns empty for a payload with no contents array", () => {
    expect(sendableTemplates(null)).toEqual([]);
    expect(sendableTemplates({})).toEqual([]);
    expect(sendableTemplates({ contents: "nope" })).toEqual([]);
  });
});

describe("renderTemplateBody", () => {
  it("substitutes declared placeholders", () => {
    expect(renderTemplateBody("Hi {{1}}, it's Quibo.", { "1": "Dave" })).toBe(
      "Hi Dave, it's Quibo.",
    );
  });

  it("handles named placeholders and repeats", () => {
    expect(
      renderTemplateBody("{{name}} — hello {{name}}", { name: "Sam" }),
    ).toBe("Sam — hello Sam");
  });

  it("LEAVES an unmatched placeholder visible rather than blanking it", () => {
    // Deliberate: a missing value must be obvious in the operator's preview and in the
    // stored record, not silently vanish into a sentence that still reads fine.
    expect(renderTemplateBody("Hi {{1}}, ref {{2}}", { "1": "Dave" })).toBe(
      "Hi Dave, ref {{2}}",
    );
  });

  it("tolerates whitespace inside the braces", () => {
    expect(renderTemplateBody("Hi {{ 1 }}", { "1": "Dave" })).toBe("Hi Dave");
  });
});
