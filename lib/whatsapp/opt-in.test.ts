import { describe, expect, it } from "vitest";
import { whatsAppSendAllowed } from "@/lib/whatsapp/opt-in";

/**
 * The three-state rule, kept pure so it is asserted independently of Supabase and of the
 * route's guards. The asymmetry is the whole design: only an EXPLICIT false refuses.
 */
describe("whatsAppSendAllowed", () => {
  it("refuses a lead who declined", () => {
    expect(whatsAppSendAllowed(false)).toEqual({
      allowed: false,
      reason: "whatsapp_opt_in_declined",
    });
  });

  it("allows a lead who opted in", () => {
    expect(whatsAppSendAllowed(true)).toEqual({ allowed: true });
  });

  it("allows a lead who was never asked", () => {
    // Every row that existed before the opt-in shipped, and every imported cohort.
    // Refusing here would be a self-inflicted outage of the only live nudge loop.
    expect(whatsAppSendAllowed(null)).toEqual({ allowed: true });
  });

  it("allows a lead we could not resolve at all", () => {
    // A lookup miss is our problem, not evidence of a refusal.
    expect(whatsAppSendAllowed(undefined)).toEqual({ allowed: true });
  });
});
