/** Pure, repeatable chat rows for the tagged case-study leads in quibo-test. */

import { type CastMember, FIXTURE_TAG } from "./cohort.mjs";

export const CHAT_FIXTURE_SID_PREFIX = "quibo-admin-chat-fixture-v1:";
const STAGING_SENDER = "+447414145403";
const LAST_ACTIVITY_MINUTES = [
  8, 25, 60, 180, 400, 800, 1200, 2880, 4500, 7200, 10000, 14000,
];
const MESSAGE_OFFSETS = [90, 60, 30, 0];

const DIALOGUES = [
  {
    first: "Your Quibo document checklist is ready.",
    question: "Should I upload all my CIS statements together?",
    answer: "Yes, please add the statements you have for the tax year.",
    followUp: "I have uploaded three. Can you check whether March is missing?",
    closing: "Thanks, I can see the documents in your case now.",
  },
  {
    first: "Your estimate link is ready in your Quibo case.",
    question: "Does the estimate include the CIS deducted from my pay?",
    answer:
      "The estimate uses your monthly pay after CIS. We confirm the figures before filing.",
    followUp: "Thanks. I have the payment summaries if you need them.",
    closing:
      "Thanks for checking. We will review the summaries with the rest of your case.",
  },
  {
    first: "You can continue your Quibo questions whenever you are ready.",
    question: "I used my van for two different jobs. Where do I add that?",
    answer:
      "Use the vehicle section of your case and add what you can confirm.",
    followUp: "I found the van records. Can someone review the dates?",
    closing: "We have your note about the van records for review.",
  },
  {
    first: "Your bank statement upload is available in your case.",
    question: "The PDF has several pages. Is one file enough?",
    answer: "Please upload the complete statement, including every page.",
    followUp: "Done. The final page has the closing balance.",
    closing: "Thanks. The complete statement is ready for review.",
  },
  {
    first: "Your Quibo case is ready for your next step.",
    question: "Can I come back to this after the weekend?",
    answer: "Yes, your case link will take you back to the current step.",
    followUp: "I am back now. Which document should I start with?",
    closing: "Of course. Start with the CIS statements you have available.",
  },
  {
    first: "We have received your latest case update.",
    question:
      "My April statement looks different from the others. Is that okay?",
    answer: "Please upload it in full so we can review its dates and figures.",
    followUp: "Uploaded. The figures are on the second page.",
    closing: "Thanks for the detail. We will check both pages together.",
  },
] as const;

export interface ChatFixtureLead {
  id: string;
  email: string;
  mobile: string | null;
  campaign: string | null;
}

export interface ChatFixtureMessage {
  lead_id: string;
  direction: "inbound" | "outbound";
  channel: "whatsapp" | "sms";
  from_number: string;
  to_number: string;
  body: string;
  twilio_sid: string;
  status: string;
  sent_at: string;
  handled_at: string | null;
}

export function buildAdminChatFixtures(
  members: CastMember[],
  leads: ChatFixtureLead[],
  now: Date,
): ChatFixtureMessage[] {
  if (
    members.length !== LAST_ACTIVITY_MINUTES.length ||
    !Number.isFinite(now.getTime())
  )
    throw new Error("Expected twelve fixture members and a valid clock");

  const byEmail = new Map(leads.map((lead) => [lead.email, lead]));
  if (byEmail.size !== leads.length)
    throw new Error("Duplicate fixture lead email");

  return members.flatMap((member, index) => {
    const lead = byEmail.get(member.email);
    if (
      !lead ||
      lead.campaign !== FIXTURE_TAG ||
      lead.mobile !== member.mobile ||
      !member.email.endsWith("@example.com") ||
      !/^\+447700900\d{3}$/.test(member.mobile)
    )
      throw new Error(`Missing or unsafe fixture lead at position ${index}`);

    const dialogue = DIALOGUES[index % DIALOGUES.length];
    const lastDirection = index % 2 === 0 ? "inbound" : "outbound";
    const channel = index === 5 || index === 10 ? "sms" : "whatsapp";
    const bodies = [
      dialogue.first,
      dialogue.question,
      dialogue.answer,
      lastDirection === "inbound" ? dialogue.followUp : dialogue.closing,
    ];

    return bodies.map((body, step): ChatFixtureMessage => {
      const direction =
        step === 1 || (step === 3 && lastDirection === "inbound")
          ? "inbound"
          : "outbound";
      const sentAt = new Date(
        now.getTime() -
          (LAST_ACTIVITY_MINUTES[index] + MESSAGE_OFFSETS[step]) * 60_000,
      );
      return {
        lead_id: lead.id,
        direction,
        channel,
        from_number: direction === "inbound" ? member.mobile : STAGING_SENDER,
        to_number: direction === "inbound" ? STAGING_SENDER : member.mobile,
        body,
        twilio_sid: `${CHAT_FIXTURE_SID_PREFIX}${index}:${step}`,
        status:
          direction === "inbound"
            ? "received"
            : index === 5 && step === 3
              ? "failed"
              : "delivered",
        sent_at: sentAt.toISOString(),
        handled_at:
          index === 8 && step === 3
            ? new Date(sentAt.getTime() + 5 * 60_000).toISOString()
            : null,
      };
    });
  });
}
