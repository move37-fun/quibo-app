import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * notifyOpsDocumentsReceived — the three properties that matter more than the happy
 * path (see the module doc): it never throws, it carries no PII, and an unset ops
 * number means alerts are off rather than an error.
 */
const h = vi.hoisted(() => ({
  env: {} as Record<string, string | undefined>,
  send: { sendSmsMessage: vi.fn() },
  autoPipelineEnabled: false,
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => h.env[key],
}));

vi.mock("@/lib/whatsapp/send", () => ({
  sendSmsMessage: (...args: unknown[]) => h.send.sendSmsMessage(...args),
}));

// AUTO_PIPELINE_ENABLED is a module-level const evaluated once at import, so
// vi.mocked(readEnv) cannot drive it — a getter over hoisted state, mirroring
// pipeline-runner.test.ts and pipeline.test.ts, is what lets each test flip it.
vi.mock("@/config/auto-pipeline", () => ({
  get AUTO_PIPELINE_ENABLED() {
    return h.autoPipelineEnabled;
  },
}));

import {
  nextStepFor,
  notifyOpsDocumentsReceived,
  notifyOpsPipelineStalled,
} from "./notify";

beforeEach(() => {
  h.env = { OPS_ALERT_NUMBER: "+447911123456" };
  h.send.sendSmsMessage.mockReset().mockResolvedValue({ ok: true, sid: "SM1" });
  h.autoPipelineEnabled = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("notifyOpsDocumentsReceived", () => {
  it("never throws when the alert fails, so an upload cannot be broken by it", async () => {
    h.send.sendSmsMessage.mockRejectedValue(new Error("twilio down"));
    // The customer has already handed over their documents successfully. An ops
    // alert is OUR convenience; letting it surface as an upload failure would tell
    // a subbie their statements did not arrive when they did.
    await expect(
      notifyOpsDocumentsReceived("lead_1", "cis"),
    ).resolves.toBeUndefined();
  });

  it("sends no PII — a lead id only, never a name or a number", async () => {
    await notifyOpsDocumentsReceived("lead_1", "bank");
    const [, body] = h.send.sendSmsMessage.mock.calls[0];
    expect(body).toContain("lead_1");
    expect(body).toMatch(/bank/i);
  });

  it("does nothing when no ops number is configured", async () => {
    h.env.OPS_ALERT_NUMBER = undefined;
    await notifyOpsDocumentsReceived("lead_1", "cis");
    expect(h.send.sendSmsMessage).not.toHaveBeenCalled();
  });

  it("sends the configured ops number as the recipient", async () => {
    await notifyOpsDocumentsReceived("lead_2", "cis");
    const [to] = h.send.sendSmsMessage.mock.calls[0];
    expect(to).toBe("+447911123456");
  });

  // The wording must stay correct with the flag OFF too — that is how this ships
  // and how every environment starts. Telling an operator to stand down while
  // automation is off would strand exactly the customer this build exists to
  // unblock.
  it("tells the operator to run it themselves while AUTO_PIPELINE_ENABLED is off", async () => {
    h.autoPipelineEnabled = false;
    await notifyOpsDocumentsReceived("lead_4", "bank");
    const [, body] = h.send.sendSmsMessage.mock.calls[0];
    expect(body).toContain(
      "Run parse + categorise so they can be asked their questions.",
    );
    expect(body).not.toMatch(/running automatically/i);
  });

  it("tells the operator it is automatic while AUTO_PIPELINE_ENABLED is on", async () => {
    h.autoPipelineEnabled = true;
    await notifyOpsDocumentsReceived("lead_5", "bank");
    const [, body] = h.send.sendSmsMessage.mock.calls[0];
    expect(body).toContain("Parse and categorise are running automatically.");
    expect(body).not.toMatch(/Run parse \+ categorise/i);
  });

  it("logs (without the phone number) when sendSmsMessage reports ok:false rather than throwing", async () => {
    // sendSmsMessage signals a misconfigured TWILIO_SMS_FROM/TWILIO_ACCOUNT_SID, or a
    // Twilio 4xx, by RETURNING { ok: false, error } rather than rejecting — a plain
    // try/catch around the call would miss this entirely, and the alert would stop
    // working with nobody the wiser. Still resolves to undefined either way.
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    h.send.sendSmsMessage.mockResolvedValue({
      ok: false,
      error: "SMS sending is not configured.",
    });
    await expect(
      notifyOpsDocumentsReceived("lead_3", "cis"),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalled();
    const loggedArgs = errorSpy.mock.calls.flat();
    for (const arg of loggedArgs) {
      expect(JSON.stringify(arg)).not.toContain("+447911123456");
    }
  });
});

describe("nextStepFor", () => {
  it("mirrors AUTO_PIPELINE_ENABLED, on and off", () => {
    h.autoPipelineEnabled = false;
    expect(nextStepFor()).toBe(
      "Run parse + categorise so they can be asked their questions.",
    );
    h.autoPipelineEnabled = true;
    expect(nextStepFor()).toBe(
      "Parse and categorise are running automatically.",
    );
  });
});

/**
 * notifyOpsPipelineStalled — the same three properties, plus the one that is specific
 * to it: the alert must name a reason an operator can act on WITHOUT naming anything
 * about the customer's money.
 */
describe("notifyOpsPipelineStalled", () => {
  it("does nothing when no ops number is configured", async () => {
    // Unset ⇒ alerts off, not an error. Same reasoning as its sibling: local dev and
    // preview have no number, and the pipeline must behave identically there.
    h.env.OPS_ALERT_NUMBER = undefined;
    await notifyOpsPipelineStalled({
      batchId: "batch-1",
      leadId: "lead-1",
      reason: "batch_unchained",
    });
    expect(h.send.sendSmsMessage).not.toHaveBeenCalled();
  });

  it("never throws when the send rejects", async () => {
    // It runs inside ctx.waitUntil with no request left to fail, so an unhandled
    // rejection here would be an unattributable crash in background work.
    h.send.sendSmsMessage.mockRejectedValue(new Error("twilio down"));
    await expect(
      notifyOpsPipelineStalled({
        batchId: "batch-1",
        leadId: "lead-1",
        reason: "parse_failed",
      }),
    ).resolves.toBeUndefined();
  });

  it("logs rather than throwing when sendSmsMessage reports ok:false", async () => {
    // The ok:false channel is how a misconfigured TWILIO_SMS_FROM or a Twilio 4xx
    // arrives — a try/catch alone would miss it and the alert would stop working with
    // nobody the wiser.
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    h.send.sendSmsMessage.mockResolvedValue({
      ok: false,
      error: "SMS sending is not configured.",
    });
    await expect(
      notifyOpsPipelineStalled({
        batchId: "batch-1",
        leadId: "lead-1",
        reason: "cap_exceeded",
        cap: "batch_steps",
      }),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalled();
    for (const arg of errorSpy.mock.calls.flat()) {
      expect(JSON.stringify(arg)).not.toContain("+447911123456");
    }
  });

  it("carries the two ids, the reason and the cap — and nothing else", async () => {
    await notifyOpsPipelineStalled({
      batchId: "batch-9",
      leadId: "lead-9",
      reason: "cap_exceeded",
      cap: "steps_today",
    });
    const [to, body] = h.send.sendSmsMessage.mock.calls[0];
    expect(to).toBe("+447911123456");
    expect(body).toContain("lead-9");
    expect(body).toContain("batch-9");
    expect(body).toContain("cap_exceeded");
    expect(body).toContain("steps_today");
  });

  it("says 'unknown' rather than dropping the lead when the batch has none", async () => {
    // bank_statement_uploads.lead_id is nullable, and an alert that silently omits
    // the field reads as a formatting bug rather than as "we could not attribute
    // this batch".
    await notifyOpsPipelineStalled({
      batchId: "batch-2",
      leadId: null,
      reason: "batch_missing",
    });
    const [, body] = h.send.sendSmsMessage.mock.calls[0];
    expect(body).toContain("unknown");
    expect(body).toContain("batch-2");
  });

  it("carries the underlying error when one is given", async () => {
    // The SMS is the DURABLE record of why a chain stopped — Twilio's history is
    // queryable months later, where a Worker log is gone in minutes and, when this
    // was investigated live, `wrangler tail` dropped the failing invocations
    // outright. Without this the reason code alone says "the read failed" and never
    // which failure it was.
    await notifyOpsPipelineStalled({
      batchId: "batch-3",
      leadId: "lead-3",
      reason: "batch_unreadable",
      detail: "fetch failed: too many subrequests",
    });
    const [, body] = h.send.sendSmsMessage.mock.calls[0];
    expect(body).toContain("batch_unreadable");
    expect(body).toContain("fetch failed: too many subrequests");
  });

  it("truncates a long error rather than sending an unbounded SMS", async () => {
    // An SMS is billed and segmented by length, and a driver error can be a wall of
    // text. Truncation keeps the useful head of the message without letting one
    // stalled batch send a dozen segments.
    await notifyOpsPipelineStalled({
      batchId: "batch-4",
      leadId: "lead-4",
      reason: "batch_unreadable",
      detail: "E".repeat(500),
    });
    const [, body] = h.send.sendSmsMessage.mock.calls[0];
    expect(body).toContain("EEE");
    expect(body.length).toBeLessThan(400);
  });

  /**
   * Review fix A (Task 3, 15 Sep 2026): "batch_partially_blocked" does NOT precede a
   * stop — the run continued and categorised the families that reconciled. Sending it
   * through the SAME "pipeline stopped ... Run parse + categorise from /admin" wording
   * as every other reason told an operator the opposite of what happened, and either
   * duplicated a run already in flight or sent them hunting a stall that never
   * happened.
   */
  it("says the run CONTINUED for a partial block — never 'stopped', never a manual re-run instruction", async () => {
    await notifyOpsPipelineStalled({
      batchId: "batch-7",
      leadId: "lead-7",
      reason: "batch_partially_blocked",
      detail: "credit_card:unreadable",
    });
    const [, body] = h.send.sendSmsMessage.mock.calls[0];
    expect(body).not.toMatch(/stopped/i);
    expect(body).not.toMatch(/Run parse \+ categorise/i);
    // Still names the batch, the lead and what was excluded — an operator still
    // needs to act on it, just not by re-running anything.
    expect(body).toContain("lead-7");
    expect(body).toContain("batch-7");
    expect(body).toContain("credit_card:unreadable");
  });

  it("still says the pipeline stopped, and to run it manually, for a genuine stop", async () => {
    // The control case for the fix above: every OTHER reason keeps today's wording
    // unchanged.
    await notifyOpsPipelineStalled({
      batchId: "batch-8",
      leadId: "lead-8",
      reason: "batch_unchained",
    });
    const [, body] = h.send.sendSmsMessage.mock.calls[0];
    expect(body).toMatch(/stopped/i);
    expect(body).toMatch(/Run parse \+ categorise from \/admin/i);
  });

  /**
   * Review fix B (Task 3, 15 Sep 2026): `incomplete` (a document could not be read)
   * and `unchained` (every document read fine but the batch does not join up) both
   * stop under the SAME reason code, `batch_unchained` — see pipeline-runner.ts's
   * `stopDetailFor`. Before this fix the two sent a byte-identical SMS. This proves
   * the fix at the layer that actually renders the SMS text: two calls with the
   * SAME reason but DIFFERENT `detail` must produce DIFFERENT bodies.
   */
  it("gives the two batch_unchained cases different bodies, via detail", async () => {
    await notifyOpsPipelineStalled({
      batchId: "batch-10",
      leadId: "lead-10",
      reason: "batch_unchained",
      detail: "credit_card:unreadable",
    });
    const [, unreadableBody] = h.send.sendSmsMessage.mock.calls[0];

    h.send.sendSmsMessage.mockClear();
    await notifyOpsPipelineStalled({
      batchId: "batch-10",
      leadId: "lead-10",
      reason: "batch_unchained",
      detail: "chain: broken",
    });
    const [, chainBody] = h.send.sendSmsMessage.mock.calls[0];

    expect(unreadableBody).not.toBe(chainBody);
    expect(unreadableBody).toContain("credit_card:unreadable");
    expect(chainBody).toContain("chain: broken");
  });
});
