import type { SubmissionEntry } from "@/lib/question-submissions/store";

type ActivityNote = {
  id: string;
  body: string;
  createdAt: string | null;
  authorName: string | null;
};

type ActivityAudit = {
  id: string;
  action: string;
  outcome: string;
  createdAt: string | null;
  actorName: string | null;
  isAutomation?: boolean;
  metadata?: Record<string, unknown>;
};

type ActivityEvent = Record<string, unknown>;
type ActivitySubmission = {
  id: string;
  source: string;
  profileId: string | null;
  submittedAt: string;
  entries: readonly SubmissionEntry[];
};

export type LeadActivityActorType =
  | "customer"
  | "staff"
  | "automation"
  | "import"
  | "unknown";

export type LeadActivityItem = {
  id: string;
  kind: "note" | "admin" | "event" | "submission";
  title: string;
  actor: string;
  actorType: LeadActivityActorType;
  actorContext?: string;
  createdAt: string | null;
  detail?: string;
  href?: string;
  outcome?: string;
  submission?: ActivitySubmission;
};

const ACTION_TITLES: Record<string, string> = {
  file_opened: "Opened a customer file",
  message_sent: "Sent a message",
  lead_owner_changed: "Changed lead owner",
  statements_parsed: "Parsed bank statements",
  categorise_proposed: "Sent transactions for categorisation",
  categorise_overridden: "Updated a transaction category",
  thread_handled: "Updated message follow-up",
  whatsapp_opt_in_changed: "Updated WhatsApp consent",
  upload_link_generated: "Created an upload link",
  upload_link_revoked: "Revoked upload links",
};

const SUBMISSION_SOURCE_TITLES: Record<string, string> = {
  capture: "Initial lead capture",
  meta_form: "Imported lead form",
  questions: "Question answers",
  transaction: "Transaction decisions",
};

/** Attribute customer input to the case contact, keeping its access method distinct from identity proof. */
function submissionActor(
  submission: ActivitySubmission,
  customerName: string,
): Pick<LeadActivityItem, "actor" | "actorContext" | "actorType"> {
  switch (submission.source) {
    case "meta_form":
      return {
        actor: "Import",
        actorType: "import",
        actorContext: "Imported lead form",
      };
    case "capture":
      return {
        actor: customerName,
        actorType: "customer",
        actorContext: "Customer · Via calculator",
      };
    case "questions":
    case "transaction":
      return {
        actor: customerName,
        actorType: "customer" as const,
        actorContext: submission.profileId
          ? "Signed-in customer"
          : "Customer · Via private link",
      };
    default:
      return {
        actor: "Unknown actor",
        actorType: "unknown",
        actorContext: "Unknown source",
      };
  }
}

function readable(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/^\w/, (letter) => letter.toUpperCase());
}

function eventTitle(
  event: ActivityEvent,
): { title: string; detail?: string } | null {
  const type = String(event.type ?? "activity");
  const payload =
    event.payload && typeof event.payload === "object"
      ? (event.payload as Record<string, unknown>)
      : {};

  if (type === "filing_route_chosen" && payload.route === "online") {
    return {
      title: "Chose online filing",
    };
  }
  if (type === "filing_route_chosen" && payload.route === "post") {
    return { title: "Chose paper post" };
  }
  return null;
}

function auditDetail(audit: ActivityAudit): string {
  if (audit.outcome === "denied") return "Action was blocked.";
  if (audit.outcome === "failed") return "Action could not be completed.";
  if (audit.action === "message_sent") {
    const channel = audit.metadata?.channel;
    if (channel === "whatsapp" || channel === "sms") {
      return `${channel === "whatsapp" ? "WhatsApp" : "SMS"} message sent successfully.`;
    }
    return "Message sent successfully.";
  }
  return "Completed successfully.";
}

/** Combine the lead's recorded activity into one newest-first, privacy-safe timeline. */
export function buildLeadActivity(
  leadId: string,
  input: {
    customerName?: string | null;
    notes: readonly ActivityNote[];
    auditTrail: readonly ActivityAudit[];
    events: readonly ActivityEvent[];
    submissions: readonly ActivitySubmission[];
  },
): LeadActivityItem[] {
  const customerName = input.customerName?.trim() || "Customer";
  const items: LeadActivityItem[] = [
    ...input.notes.map((note) => ({
      id: `note:${note.id}`,
      kind: "note" as const,
      title: "Lead update",
      actor: note.authorName ?? "Staff member",
      actorType: "staff" as const,
      createdAt: note.createdAt,
      detail: note.body,
    })),
    ...input.auditTrail
      .filter((audit) => Object.hasOwn(ACTION_TITLES, audit.action))
      .map((audit) => ({
        id: `audit:${audit.id}`,
        kind: "admin" as const,
        title:
          audit.action === "upload_link_generated" &&
          audit.metadata?.reused === true
            ? "Reused an upload link"
            : audit.action === "message_sent" &&
                audit.metadata?.channel === "whatsapp"
              ? "Sent WhatsApp message"
              : audit.action === "message_sent" &&
                  audit.metadata?.channel === "sms"
                ? "Sent SMS message"
                : (ACTION_TITLES[audit.action] ?? readable(audit.action)),
        actor:
          audit.isAutomation === true
            ? "Automatic processing"
            : (audit.actorName ?? "Unknown admin"),
        actorType:
          audit.isAutomation === true
            ? ("automation" as const)
            : audit.actorName
              ? ("staff" as const)
              : ("unknown" as const),
        createdAt: audit.createdAt,
        detail: auditDetail(audit),
        outcome: audit.outcome === "success" ? undefined : audit.outcome,
      })),
    ...input.events.flatMap((event) => {
      const result = eventTitle(event);
      if (!result) return [];
      const { title, detail } = result;
      return {
        id: `event:${String(event.id)}`,
        kind: "event" as const,
        title,
        actor: customerName,
        actorType: "customer" as const,
        actorContext: "Customer",
        createdAt:
          typeof event.created_at === "string" ? event.created_at : null,
        detail,
      };
    }),
    ...input.submissions.map((submission) => ({
      id: `submission:${submission.id}`,
      kind: "submission" as const,
      title:
        submission.source === "meta_form"
          ? "Imported answers"
          : "Submitted answers",
      ...submissionActor(submission, customerName),
      createdAt: submission.submittedAt,
      detail: `${SUBMISSION_SOURCE_TITLES[submission.source] ?? readable(submission.source)} · ${submission.entries.length} item${submission.entries.length === 1 ? "" : "s"} recorded`,
      submission,
      href: `/admin/leads/${encodeURIComponent(leadId)}?tab=activity#submission-${encodeURIComponent(submission.id)}`,
    })),
  ];

  return items.sort((a, b) => {
    const aTime = Date.parse(a.createdAt ?? "");
    const bTime = Date.parse(b.createdAt ?? "");
    const aHasTime = Number.isFinite(aTime);
    const bHasTime = Number.isFinite(bTime);
    if (aHasTime !== bHasTime) return aHasTime ? -1 : 1;
    if (aHasTime && bHasTime && aTime !== bTime) return bTime - aTime;
    return a.id.localeCompare(b.id);
  });
}
