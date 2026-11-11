"use client";

/**
 * WhatsApp/SMS thread + reply composer. Sends a real message via
 * POST /api/admin/whatsapp/send after an inline confirm. New messages append
 * optimistically. Nothing sends when there's no contact to reply to.
 *
 * Two WhatsApp composers: free-form text within the 24-hour reply window, and
 * approved Utility templates at any time. The server enforces the free-form
 * window and revalidates each selected template (see the send route).
 *
 * `initialMessages` is re-synced whenever the parent re-renders, which is what lets the
 * inbox update live (AutoRefresh re-renders the page on a timer). The re-sync goes through
 * mergeThreadMessages so a sent-but-unpersisted message isn't erased by the next tick.
 *
 * The header began as an adaptation of the AdminCN free template's mail display
 * (see THIRD-PARTY-NOTICES.md). The inbox's list/thread surface and colored
 * bubbles now follow the Shadcn Studio chat reference supplied for this project,
 * using Quibo's existing admin theme tokens and operational controls.
 */

import { ChevronLeft, Send, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { FileLink } from "@/components/admin/FileLink";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  conversationLabel,
  dayLabel,
  initialsFor,
} from "@/lib/whatsapp/labels";
import {
  renderTemplateBody,
  type WhatsAppTemplate,
} from "@/lib/whatsapp/template-render";
import { LOCAL_ID_PREFIX, mergeThreadMessages } from "@/lib/whatsapp/thread";

export interface ChatMessage {
  id: string;
  direction: "inbound" | "outbound";
  channel: string | null;
  body: string | null;
  media_state?: "pending" | "ready" | "unavailable" | null;
  media_filename?: string | null;
  status: string | null;
  sent_at: string | null;
  /** Set when staff marked this inbound message as needing no reply (see the header). */
  handled_at: string | null;
  /** Separate from provider delivery/read receipts; old rows are not tracked. */
  linkClickStatus?:
    | "not_tracked"
    | "no_click_recorded"
    | "click_recorded"
    | "unavailable";
  firstClickedAt?: string | null;
}

// Pin the timezone so server (UTC) and client (local) render the same time —
// otherwise message timestamps hydrate mismatched. UK product → London.
const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

type Channel = "whatsapp" | "sms";

/** Both approved document-reminder versions use the same three prepared values. */
function isEstimateDocumentReminder(name: string): boolean {
  return (
    name === "calculator_estimate_document_reminder_v2" ||
    name === "calculator_estimate_document_reminder_v3"
  );
}

/** Explain why the reminder needs staff review without echoing any private data. */
function reminderPreparationMessage(reason?: string): string {
  switch (reason) {
    case "documents_uploaded":
      return "This lead has already uploaded documents. Check their journey before using this reminder.";
    case "documents_unavailable":
      return "Document status could not be checked. Check the case before entering values.";
    case "estimate_unavailable":
      return "No refund estimate is available for this lead. Check the case before entering an amount.";
    case "not_calculator_signup":
      return "This is not a calculator signup. Check the case before using this reminder.";
    case "name_unavailable":
      return "The lead's name is missing. Check the case before entering it.";
    case "link_unavailable":
      return "No usable upload link is available. Check the case before entering a link.";
    case "audit_unavailable":
      return "The private link could not be released because the audit log is unavailable. Try again later.";
    default:
      return "This lead's reminder could not be filled automatically. Check the case before entering values.";
  }
}

export function ChatThread({
  contact,
  leadId,
  leadName,
  leadHref,
  backHref,
  initialMessages,
  windowOpen,
  smsConfigured = false,
  canReply = true,
}: {
  contact: string | null;
  /** Still used only in the send payload — see send() below. Not used for navigation. */
  leadId?: string | null;
  /** The matched lead's name, when there is one. Null keeps the number as the label. */
  leadName?: string | null;
  /**
   * Name-link target. Explicit rather than derived from `leadId`, so a self-referential
   * link (the lead-detail page's own WhatsApp card) is impossible by construction: that
   * call site has a `leadId` but no reason to link to the page it's already on, so it
   * simply omits this prop instead of having to remember to suppress a derived link.
   */
  leadHref?: string | null;
  /** Inbox list target; omitted when the thread is embedded in a lead page. */
  backHref?: string;
  initialMessages: ChatMessage[];
  windowOpen: boolean;
  /** Whether TWILIO_SMS_FROM is set — controls whether SMS can be sent here. */
  smsConfigured?: boolean;
  canReply?: boolean;
}) {
  const router = useRouter();
  const [messages, setMessages] =
    React.useState<ChatMessage[]>(initialMessages);
  const [text, setText] = React.useState("");
  const [confirming, setConfirming] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Dismissal state, derived from the messages themselves rather than a prop: the newest
  // message decides, and the AutoRefresh re-sync already keeps `messages` current, so
  // there is nothing extra to keep in step. `pendingHandled` holds the optimistic value
  // between the click and the next server render.
  const [pendingHandled, setPendingHandled] = React.useState<boolean | null>(
    null,
  );
  // Deliberately separate from the composer's `error`: that state only ever renders inside
  // the `canSendOnChannel` branch of the composer, which is FALSE exactly when the WhatsApp
  // window is closed and SMS isn't configured — precisely the state this button exists for.
  // Reusing `error` would optimistically revert the flag on a failed dismissal while showing
  // the staff member nothing. This renders in the header instead, which is unconditional.
  const [handledError, setHandledError] = React.useState<string | null>(null);
  // In-flight guard for the dismiss/undo button, mirroring `sending` above: without it a
  // real double-click sends `next` and then its negation as two concurrent POSTs, and
  // whichever response lands last — not the click order — would decide the final state.
  // `handledSending` drives the button's `disabled` prop for the UI; the actual
  // re-entrancy check below reads `handledInFlight` (a ref), because React batches state
  // updates — two clicks dispatched back-to-back, before the next render flushes, would
  // both read the SAME (stale) `handledSending` value from their closures. A ref is
  // mutated and read synchronously, so it can't race with itself that way.
  const [handledSending, setHandledSending] = React.useState(false);
  const handledInFlight = React.useRef(false);
  const newest = messages[messages.length - 1];
  const canDismiss = newest?.direction === "inbound";
  const isHandled = pendingHandled ?? Boolean(newest?.handled_at);
  const [channel, setChannel] = React.useState<Channel>("whatsapp");
  // Approved templates, for the composer shown when the WhatsApp window has closed.
  // `null` means "not fetched yet"; an empty array means Twilio answered with nothing
  // sendable. Those two must stay distinguishable — see templatesError below, which is
  // the third case ("we could not ask"), and is why this isn't a bare list plus a
  // loading boolean.
  const [templates, setTemplates] = React.useState<WhatsAppTemplate[] | null>(
    null,
  );
  const [templatesError, setTemplatesError] = React.useState<string | null>(
    null,
  );
  const [selectedSid, setSelectedSid] = React.useState<string | null>(null);
  const [templateMode, setTemplateMode] = React.useState(false);
  const [preparationStatus, setPreparationStatus] = React.useState<
    string | null
  >(null);
  const preparationRequest = React.useRef(0);
  // Values for the selected template's placeholders, keyed by placeholder name.
  const [templateVars, setTemplateVars] = React.useState<
    Record<string, string>
  >({});
  const messageListRef = React.useRef<HTMLDivElement>(null);

  // Server props are truth, but carry forward any optimistic row the server will never
  // have (see mergeThreadMessages). This runs on every re-render of the parent — including
  // each AutoRefresh tick on the inbox — which is how new messages arrive without a reload.
  React.useEffect(() => {
    setMessages((shown) => mergeThreadMessages(initialMessages, shown));
    // Server truth supersedes the optimistic flag; keeping it would pin the button to a
    // stale value after an undo made elsewhere (or in another tab).
    //
    // This reset fires on EVERY AutoRefresh tick (initialMessages gets a new identity
    // each poll, changed or not), so a tick landing between the click and the server
    // commit can briefly show the button's pre-click state before the next server render
    // corrects it. That flicker is expected and self-healing — do not remove this reset to
    // "fix" it, which would instead pin the button to a stale value indefinitely.
    setPendingHandled(null);
  }, [initialMessages]);
  // Keep auto-scroll inside the message list so opening a thread cannot scroll
  // the entire lead page to its bottom.
  // messages.length is the intentional trigger for newly arrived messages.
  // biome-ignore lint/correctness/useExhaustiveDependencies: length is the intended scroll trigger
  React.useEffect(() => {
    const list = messageListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  async function send() {
    const value = text.trim();
    if (!value || !contact) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/whatsapp/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          to: contact,
          body: value,
          leadId: leadId ?? undefined,
          channel,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: ChatMessage;
        error?: string;
        sentBody?: string;
        linkClickStatus?: ChatMessage["linkClickStatus"];
      } | null;
      if (res.ok && data?.ok) {
        // No `message` means the send succeeded but the row didn't persist, so this
        // bubble is the only record on screen — a local id keeps it through refreshes.
        // Random, not index-based: these now outlive a re-render, so `local-<length>`
        // could collide and duplicate a React key.
        const appended: ChatMessage = data.message ?? {
          id: `${LOCAL_ID_PREFIX}${crypto.randomUUID()}`,
          direction: "outbound",
          channel,
          body: data.sentBody ?? value,
          status: "sent",
          sent_at: new Date().toISOString(),
          linkClickStatus: data.linkClickStatus,
          firstClickedAt: null,
          // Meaningless on an outbound row (see the ChatMessage doc comment) but the
          // field is required, so this optimistic literal carries it as null.
          handled_at: null,
        };
        setMessages((m) => [...m, appended]);
        setText("");
        setConfirming(false);
      } else {
        setError(data?.error ?? "Could not send.");
        setConfirming(false);
      }
    } catch {
      setError("Could not send.");
      setConfirming(false);
    } finally {
      setSending(false);
    }
  }

  // Templates are valid on either side of the reply window. Load lazily when the
  // operator chooses them, or when the closed window makes them the only option.
  const needsTemplates =
    Boolean(canReply && contact) &&
    channel === "whatsapp" &&
    (templateMode || !windowOpen);

  // Load the approved templates lazily — only once the composer above is reachable.
  // Fetching on mount would call Twilio's Content API on every thread render, including
  // the common case where the window is open and no template is wanted.
  React.useEffect(() => {
    if (!needsTemplates || templates !== null || templatesError) return;
    let canceled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/whatsapp/templates");
        const data = (await res.json().catch(() => null)) as {
          templates?: WhatsAppTemplate[];
          error?: string;
        } | null;
        if (canceled) return;
        if (res.ok && data?.templates) setTemplates(data.templates);
        else setTemplatesError(data?.error ?? "Could not load templates.");
      } catch {
        if (!canceled) setTemplatesError("Could not load templates.");
      }
    })();
    return () => {
      canceled = true;
    };
  }, [needsTemplates, templates, templatesError]);

  /**
   * Select a template and seed its placeholder values.
   *
   * Generic templates receive only the old single-variable first-name hint. The
   * named estimate reminder instead asks the authenticated preparation route for
   * its three known values; arbitrary templates never inherit those meanings.
   */
  async function selectTemplate(t: WhatsAppTemplate) {
    const request = ++preparationRequest.current;
    const keys = Object.keys(t.variables);
    const firstName = (leadName ?? "").trim().split(/\s+/)[0] ?? "";
    setSelectedSid(t.sid);
    setPreparationStatus(null);
    setTemplateVars(
      keys.length === 1 && firstName
        ? { [keys[0]]: firstName }
        : Object.fromEntries(keys.map((k) => [k, ""])),
    );
    setConfirming(false);
    setError(null);
    if (!isEstimateDocumentReminder(t.name) || !leadId) return;
    setTemplateVars({ "1": "", "2": "", "3": "" });
    setPreparationStatus("Loading this lead's estimate and upload link…");
    try {
      const response = await fetch(
        `/api/admin/leads/${leadId}/estimate-reminder`,
        {
          method: "POST",
        },
      );
      const prepared = (await response.json()) as {
        kind?: string;
        reason?: string;
        variables?: Record<string, string>;
      };
      if (request !== preparationRequest.current) return;
      if (response.ok && prepared.kind === "ready" && prepared.variables) {
        setTemplateVars(prepared.variables);
        setPreparationStatus(null);
      } else {
        setPreparationStatus(reminderPreparationMessage(prepared.reason));
      }
    } catch {
      if (request === preparationRequest.current)
        setPreparationStatus(reminderPreparationMessage());
    }
  }

  /** Send the selected approved template in either reply-window state. */
  async function sendTemplate() {
    const template = templates?.find((t) => t.sid === selectedSid);
    if (!template || !contact) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/whatsapp/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          to: contact,
          leadId: leadId ?? undefined,
          channel: "whatsapp",
          contentSid: template.sid,
          variables: templateVars,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: ChatMessage;
        error?: string;
        sentBody?: string;
        linkClickStatus?: ChatMessage["linkClickStatus"];
      } | null;
      if (res.ok && data?.ok) {
        const appended: ChatMessage = data.message ?? {
          id: `${LOCAL_ID_PREFIX}${crypto.randomUUID()}`,
          direction: "outbound",
          channel: "whatsapp",
          // Rendered locally ONLY for the send-succeeded-but-row-unpersisted case. The
          // server's row carries Twilio's own rendering, which is authoritative; this
          // shares one substitution function with it so the two cannot disagree.
          body:
            data.sentBody ?? renderTemplateBody(template.body, templateVars),
          status: "sent",
          sent_at: new Date().toISOString(),
          linkClickStatus: data.linkClickStatus,
          firstClickedAt: null,
          handled_at: null,
        };
        setMessages((m) => [...m, appended]);
        setSelectedSid(null);
        setTemplateVars({});
        setConfirming(false);
      } else {
        setError(data?.error ?? "Could not send.");
        setConfirming(false);
      }
    } catch {
      setError("Could not send.");
      setConfirming(false);
    } finally {
      setSending(false);
    }
  }

  /**
   * Mark the thread as needing no reply, or undo it. Optimistic: the button flips at
   * once and `router.refresh()` re-renders the page so the sidebar badge follows. A
   * failure puts the button back rather than leaving a lie on screen.
   *
   * Sends `expectedMessageId` — the id of the newest message THIS component actually
   * rendered — so the server can refuse (409) if a new message has arrived since: without
   * that compare-and-swap, the route would resolve "newest" fresh at write time and could
   * stamp a message nobody has read, silently clearing the badge for a thread that still
   * needs a reply.
   */
  async function setHandled(next: boolean) {
    // handledInFlight guards the in-flight window: a real double-click fires `next` and
    // then its negation (isHandled flips synchronously off the optimistic value) as two
    // concurrent POSTs whose winner would otherwise be whichever response lands last, not
    // the user's intent. Checked via the ref (see its declaration above), not the
    // `handledSending` state, so two clicks arriving before React re-renders still see
    // each other.
    if (!contact || !newest || handledInFlight.current) return;
    const expectedMessageId = newest.id;
    handledInFlight.current = true;
    setHandledSending(true);
    setPendingHandled(next);
    setHandledError(null);
    try {
      const res = await fetch("/api/admin/whatsapp/handled", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contact, handled: next, expectedMessageId }),
      });
      if (res.status === 409) {
        // thread_moved_on: the server resolved a different message than the one this
        // component rendered — a new message arrived. Nothing was written server-side, so
        // revert the optimistic flag and pull the new message in via refresh() rather than
        // silently retrying against a thread the staff member hasn't actually seen.
        setPendingHandled(null);
        setHandledError(
          "A new message arrived. Review it before marking this thread as needing no reply.",
        );
        router.refresh();
        return;
      }
      if (!res.ok) {
        setPendingHandled(null);
        setHandledError("Could not update this thread.");
        return;
      }
      router.refresh();
    } catch {
      setPendingHandled(null);
      setHandledError("Could not update this thread.");
    } finally {
      handledInFlight.current = false;
      setHandledSending(false);
    }
  }

  const channelLabel = channel === "sms" ? "SMS" : "WhatsApp";
  // WhatsApp can only send inside its 24h window; SMS has no such window.
  const canSendOnChannel = channel === "sms" ? smsConfigured : windowOpen;

  // One separator flag per message, computed against the last day actually SHOWN — not
  // simply the previous message's day. A message with a null sent_at (Twilio never
  // timestamped it) sitting between two same-day messages must not reset the "day so
  // far" to null, or the next message would spuriously re-show a day that never changed.
  // Memoised: this ran on every render otherwise, including every composer keystroke,
  // reformatting every message's day via dayFmt.format() for nothing.
  const dayFlags = React.useMemo(() => {
    const flags: { day: string | null; showDay: boolean }[] = [];
    let lastDayShown: string | null = null;
    for (const m of messages) {
      const day = dayLabel(m.sent_at);
      const showDay = day !== null && day !== lastDayShown;
      if (showDay) lastDayShown = day;
      flags.push({ day, showDay });
    }
    return flags;
  }, [messages]);

  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col",
        backHref && "chat-content-enter",
      )}
    >
      {/* Who you're talking to. Before this the pane opened straight into the bubbles, so
          a thread identified nobody and offered no route to the lead. Gated on `contact`:
          with no contact there is no thread, so a header asserting a 24h-window state (or
          a name) would be a claim about something that doesn't exist. */}
      {contact ? (
        <ChatThreadHeader
          contact={contact}
          leadName={leadName}
          leadHref={leadHref}
          backHref={backHref}
          windowOpen={windowOpen}
          canDismiss={canDismiss}
          isHandled={isHandled}
          onSetHandled={setHandled}
          handledSending={handledSending}
          handledError={handledError}
        />
      ) : null}

      <div
        ref={messageListRef}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-4 md:px-5"
      >
        {messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No messages in this thread yet.
          </p>
        ) : (
          messages.map((m, i) => {
            const outbound = m.direction === "outbound";
            const at = m.sent_at ? new Date(m.sent_at) : null;
            // A separator whenever the calendar day changes, and before the first
            // message. dayLabel pins Europe/London, so server and browser agree on
            // which day a late-evening message belongs to. Precomputed in dayFlags
            // (see above) so a null-sent_at message doesn't cause a spurious repeat.
            const { day, showDay } = dayFlags[i];
            return (
              <React.Fragment key={m.id}>
                {showDay ? (
                  <div className="flex items-center gap-2 py-1">
                    <span className="h-px flex-1 bg-border" />
                    <span className="text-[10px] font-medium text-muted-foreground uppercase">
                      {day}
                    </span>
                    <span className="h-px flex-1 bg-border" />
                  </div>
                ) : null}
                <div
                  className={cn(
                    "flex flex-col gap-1",
                    outbound ? "items-end" : "items-start",
                  )}
                >
                  <div
                    className={cn(
                      "max-w-[min(85%,36rem)] rounded-xl px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words",
                      outbound
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-foreground",
                    )}
                  >
                    {m.direction === "inbound" &&
                    m.channel === "whatsapp" &&
                    m.media_state === "ready" ? (
                      <FileLink
                        messageId={m.id}
                        name={
                          // Images arrive with no filename, so this fallback has to
                          // cover them as well as documents.
                          m.media_filename?.trim() || "Open attachment"
                        }
                        appearance="link"
                      />
                    ) : (
                      <>
                        {m.body}
                        {m.media_state === "pending" ? (
                          <span className="block text-xs text-muted-foreground">
                            Saving attachment…
                          </span>
                        ) : m.media_state === "unavailable" ? (
                          <span className="block text-xs text-muted-foreground">
                            Attachment unavailable
                          </span>
                        ) : null}
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Badge
                      variant="secondary"
                      className="px-1.5 py-0 text-[10px]"
                    >
                      {m.channel ?? "whatsapp"}
                    </Badge>
                    <span className="tabular-nums">
                      {at ? timeFmt.format(at) : "–"}
                    </span>
                    {/* Labelled rather than a bare "· queued": a delivery failure is how
                        a UK SMS geo-permission block becomes visible, so it has to read
                        as a state and not as debug output. role="status" (same pattern as
                        LoginForm/UploadLinkButton) makes that transition — e.g. queued to
                        failed after the mergeThreadMessages re-sync — reach a screen-reader
                        user too, not just sighted colour/weight. */}
                    {m.status ? (
                      <span
                        role="status"
                        className={cn(
                          "capitalize",
                          m.status === "failed" && "text-destructive",
                        )}
                      >
                        · {m.status}
                      </span>
                    ) : null}
                  </div>
                  {outbound && m.channel === "whatsapp" && m.linkClickStatus ? (
                    <div
                      className="text-xs text-muted-foreground"
                      title="A recorded click means the link was followed. Previews may be filtered, but no click record does not prove the recipient never opened it."
                    >
                      <span>
                        {m.linkClickStatus === "click_recorded"
                          ? "Click recorded"
                          : m.linkClickStatus === "no_click_recorded"
                            ? "No click recorded"
                            : m.linkClickStatus === "unavailable"
                              ? "Click status unavailable"
                              : "Not tracked"}
                      </span>
                      {m.firstClickedAt ? (
                        <span className="tabular-nums">
                          {" "}
                          · {timeFmt.format(new Date(m.firstClickedAt))}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </React.Fragment>
            );
          })
        )}
      </div>

      {/* Composer */}
      {canReply && contact ? (
        <div className="max-h-[60%] shrink-0 overflow-y-auto border-t border-border bg-background p-3 md:p-4">
          {/* Keep both channels selectable so staff can inspect the SMS state in local
              development; sending remains gated by the configured sender. */}
          {/* Keep the mode action aligned with the channel picker, with room to
              wrap on narrow screens instead of touching the segmented control. */}
          <div className="flex flex-wrap items-center gap-2">
            <ChannelToggle
              channel={channel}
              smsConfigured={smsConfigured}
              disabled={sending}
              onChange={(next) => {
                setChannel(next);
                setConfirming(false);
                setError(null);
              }}
            />
            {channel === "whatsapp" && windowOpen ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setTemplateMode((current) => !current);
                  setConfirming(false);
                  setError(null);
                }}
              >
                {templateMode ? "Write reply" : "Use template"}
              </Button>
            ) : null}
          </div>
          {channel === "sms" && !smsConfigured ? (
            <p role="status" className="mt-3 text-sm text-muted-foreground">
              SMS sending isn't configured in this environment.
            </p>
          ) : canSendOnChannel && !(channel === "whatsapp" && templateMode) ? (
            // The bordered composer groups the input, error, and send controls.
            <div className="mt-3 rounded-lg border border-border bg-background px-3 pb-2 pt-1 focus-within:ring-2 focus-within:ring-ring/30">
              <Textarea
                rows={1}
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={sending}
                placeholder={`Reply to ${contact} by ${channelLabel}…`}
                className="max-h-32 min-h-10 resize-none border-0 bg-transparent px-0 py-2 text-sm shadow-none focus-visible:ring-0"
              />
              {error ? (
                <p className="mt-1 text-sm text-destructive" role="alert">
                  {error}
                </p>
              ) : null}
              <div className="flex items-center justify-end gap-2">
                {confirming ? (
                  <>
                    <span className="mr-auto text-xs text-muted-foreground">
                      Send this {channelLabel} message?
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirming(false)}
                      disabled={sending}
                    >
                      Cancel
                    </Button>
                    <Button size="sm" onClick={send} disabled={sending}>
                      {sending ? "Sending…" : "Confirm send"}
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    onClick={() => setConfirming(true)}
                    disabled={text.trim().length === 0}
                    aria-label="Send"
                  >
                    <Send aria-hidden="true" />
                  </Button>
                )}
              </div>
            </div>
          ) : (
            // Approved Utility templates work inside and outside the reply window.
            <TemplateComposer
              templates={templates}
              templatesError={templatesError}
              selected={templates?.find((t) => t.sid === selectedSid) ?? null}
              values={templateVars}
              smsConfigured={smsConfigured}
              sending={sending}
              confirming={confirming}
              error={error}
              windowOpen={windowOpen}
              preparationStatus={preparationStatus}
              onSelect={selectTemplate}
              onChangeValue={(key, value) =>
                setTemplateVars((v) => ({ ...v, [key]: value }))
              }
              onRequestConfirm={() => setConfirming(true)}
              onCancel={() => setConfirming(false)}
              onSend={sendTemplate}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Thread header: avatar + name/number, the 24h-window badge, the "no reply needed"
 * dismissal control, and an optional lead link on the name. Pure — no state — so the caller
 * decides entirely via props whether there is anything to identify (this only renders
 * when ChatThread has a non-null `contact`), whether there is anything to dismiss
 * (`canDismiss`), and whether a lead link makes sense (`leadHref`, never derived here
 * from a bare `leadId`).
 */
function ChatThreadHeader({
  contact,
  leadName,
  leadHref,
  backHref,
  windowOpen,
  canDismiss,
  isHandled,
  onSetHandled,
  handledSending,
  handledError,
}: {
  contact: string;
  leadName?: string | null;
  leadHref?: string | null;
  backHref?: string;
  windowOpen: boolean;
  /** Whether the newest message is inbound — there is nothing to dismiss otherwise. */
  canDismiss: boolean;
  isHandled: boolean;
  onSetHandled: (next: boolean) => void;
  /** True while a dismiss/undo POST is in flight — disables the button so a double-click
   * can't fire two concurrent, contradictory requests. */
  handledSending: boolean;
  /**
   * Set when a dismissal/undo POST failed. Rendered here — unconditionally, alongside the
   * button — rather than inside the composer's `error`, because the composer's error text
   * only renders when `canSendOnChannel` is true, which is false exactly when the window is
   * closed and SMS isn't configured: the one state this whole button exists to handle.
   */
  handledError: string | null;
}) {
  // The person, or the number when the thread isn't matched to a lead.
  const headerLabel = conversationLabel({ leadName, contact });
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-border px-3 py-3 md:px-5">
      {backHref ? (
        <Button
          variant="ghost"
          size="icon-sm"
          className="lg:hidden"
          render={<Link href={backHref} aria-label="Back to conversations" />}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
      ) : null}
      <Avatar size="lg">
        <AvatarFallback>
          {initialsFor(leadName) ?? (
            <UserRound className="size-4" aria-hidden="true" />
          )}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {leadHref ? (
            <Link
              href={leadHref}
              className="truncate font-semibold underline-offset-4 hover:underline focus-visible:underline"
            >
              {headerLabel}
            </Link>
          ) : (
            <span className="truncate font-semibold">{headerLabel}</span>
          )}
          {/* role="status": this flips on an AutoRefresh tick when the 24h window
              closes/opens, so a screen-reader user needs the same live announcement
              sighted colour gives. */}
          <Badge
            role="status"
            variant={windowOpen ? "secondary" : "outline"}
            className="shrink-0 px-1.5 py-0 text-[10px]"
          >
            {windowOpen ? "24h window open" : "24h window closed"}
          </Badge>
        </div>
        {/* Suppressed when the number IS the label, so an unmatched thread doesn't
            print it twice — same rule as the conversation list. */}
        {headerLabel !== contact ? (
          <div className="truncate text-xs text-muted-foreground tabular-nums">
            {contact}
          </div>
        ) : null}
      </div>
      {/* Deliberately NOT gated on the 24h window. A closed window is exactly when this
          is the only way to clear the thread — the composer cannot send there — and an
          open-window thread may still need no reply ("ok, thanks"). Undo is always
          offered: a mis-click would otherwise bury a real customer permanently, since the
          badge is the only thing that would have surfaced them.
          Handled state shows a non-interactive Badge (rather than folding the phrase into
          the button's own label) so the accessible name of the Undo button stays just
          "Undo" — a label containing "no reply needed" would also match a test looking
          for the OFFER to dismiss, making the two states indistinguishable by role name. */}
      {canDismiss ? (
        <div className="flex shrink-0 flex-col items-end gap-1">
          <div className="flex items-center gap-2">
            {isHandled ? (
              <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                No reply needed
              </Badge>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={handledSending}
              aria-label={
                isHandled
                  ? "Undo: this thread needs a reply after all"
                  : undefined
              }
              onClick={() => onSetHandled(!isHandled)}
            >
              {isHandled ? "Undo" : "No reply needed"}
            </Button>
          </div>
          {/* Always reachable whenever the button is, unlike the composer's own `error` —
              see the handledError prop doc above for why that distinction matters here. */}
          {handledError ? (
            <p className="text-xs text-destructive" role="alert">
              {handledError}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Segmented WhatsApp/SMS channel picker for the composer. */
function ChannelToggle({
  channel,
  smsConfigured,
  disabled,
  onChange,
}: {
  channel: Channel;
  smsConfigured: boolean;
  disabled: boolean;
  onChange: (next: Channel) => void;
}) {
  const options: { value: Channel; label: string }[] = [
    { value: "whatsapp", label: "WhatsApp" },
    { value: "sms", label: "SMS" },
  ];
  return (
    <fieldset
      aria-label="Message channel"
      className="m-0 inline-flex min-w-0 rounded-md border border-input p-0.5"
    >
      {options.map((opt) => {
        const active = channel === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            title={
              opt.value === "sms" && !smsConfigured
                ? "SMS sending isn't configured in this environment."
                : undefined
            }
            onClick={() => onChange(opt.value)}
            className={cn(
              "rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
              disabled && "cursor-not-allowed opacity-50",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </fieldset>
  );
}

/**
 * The approved-template composer, available in either reply-window state.
 *
 * Shows approved Utility templates whether the reply window is open or closed.
 *
 * THREE EMPTY-ISH STATES ARE KEPT VISUALLY DISTINCT, because conflating them makes an
 * operator draw the wrong conclusion and stop chasing a lead: not loaded yet, Twilio
 * could not be asked, and Twilio answered with nothing sendable. Only the middle one is
 * a fault, and only the last means there is genuinely nothing to send.
 *
 * The preview renders the FULL body rather than the template's name. This is the last
 * point at which a human reads the wording before a customer does, and the text lives in
 * Twilio's Console where no pull request reviews a change to it — so showing the name
 * alone would mean nobody ever sees what actually goes out.
 */
function TemplateComposer({
  templates,
  templatesError,
  selected,
  values,
  smsConfigured,
  sending,
  confirming,
  error,
  windowOpen,
  preparationStatus,
  onSelect,
  onChangeValue,
  onRequestConfirm,
  onCancel,
  onSend,
}: {
  /** null while unfetched; [] when Twilio returned nothing sendable. */
  templates: WhatsAppTemplate[] | null;
  templatesError: string | null;
  selected: WhatsAppTemplate | null;
  values: Record<string, string>;
  smsConfigured: boolean;
  sending: boolean;
  confirming: boolean;
  error: string | null;
  windowOpen: boolean;
  preparationStatus: string | null;
  onSelect: (template: WhatsAppTemplate) => void;
  onChangeValue: (key: string, value: string) => void;
  onRequestConfirm: () => void;
  onCancel: () => void;
  onSend: () => void;
}) {
  const smsHint = smsConfigured ? " Or switch to SMS above." : "";

  if (templatesError) {
    return (
      <p className="mt-3 text-sm text-destructive" role="alert">
        Approved templates couldn&apos;t be loaded: {templatesError}
        {smsHint}
      </p>
    );
  }
  if (templates === null) {
    return (
      <p className="mt-3 text-sm text-muted-foreground">
        Loading approved templates…
      </p>
    );
  }
  if (templates.length === 0) {
    return (
      <p className="mt-3 text-sm text-muted-foreground">
        There are no approved templates to send.
        {smsHint}
      </p>
    );
  }

  // Every declared placeholder must have a value before sending: an empty one would
  // reach the customer as a literal "{{1}}".
  const missing = selected
    ? Object.keys(selected.variables).filter((k) => !(values[k] ?? "").trim())
    : [];

  return (
    <div className="mt-3 space-y-3">
      <p className="text-sm text-muted-foreground">
        {windowOpen
          ? "Choose an approved Utility template."
          : "Outside the 24-hour window, only an approved template can be delivered."}
        {smsHint}
      </p>

      <div className="flex flex-wrap gap-1.5">
        {templates.map((t) => (
          <button
            key={t.sid}
            type="button"
            disabled={sending}
            aria-pressed={selected?.sid === t.sid}
            onClick={() => onSelect(t)}
            className={cn(
              "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
              selected?.sid === t.sid
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border text-muted-foreground hover:text-foreground",
              sending && "cursor-not-allowed opacity-50",
            )}
          >
            {t.name}
            {t.language ? (
              <span className="ml-1 opacity-70">{t.language}</span>
            ) : null}
          </button>
        ))}
      </div>

      {selected ? (
        <div className="space-y-2">
          {preparationStatus ? (
            <p role="status" className="text-xs text-muted-foreground">
              {preparationStatus}
            </p>
          ) : null}
          {/* Only the known reminder has app-owned variable meanings. Keep provider
              keys for every other template rather than guessing their semantics. */}
          {Object.keys(selected.variables).map((key) => (
            <label key={key} className="block text-xs text-muted-foreground">
              {isEstimateDocumentReminder(selected.name)
                ? ((
                    {
                      "1": "First name",
                      "2": "Estimated refund range",
                      "3": "Private upload link",
                    } as Record<string, string>
                  )[key] ?? key)
                : key}
              <input
                type="text"
                value={values[key] ?? ""}
                disabled={sending}
                placeholder={selected.variables[key]}
                onChange={(e) => onChangeValue(key, e.target.value)}
                className="mt-1 w-full rounded-md border border-input bg-background p-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
            </label>
          ))}

          {/* The exact text the customer will receive. */}
          <p className="whitespace-pre-wrap break-words rounded-md border p-2 text-sm">
            {renderTemplateBody(selected.body, values)}
          </p>

          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2">
            {confirming ? (
              <>
                <span className="mr-auto text-xs text-muted-foreground">
                  Send this template to the customer?
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onCancel}
                  disabled={sending}
                >
                  Cancel
                </Button>
                <Button size="sm" onClick={onSend} disabled={sending}>
                  {sending ? "Sending…" : "Confirm send"}
                </Button>
              </>
            ) : (
              <>
                {missing.length > 0 ? (
                  <span className="mr-auto text-xs text-muted-foreground">
                    Fill in {missing.join(", ")} first.
                  </span>
                ) : null}
                <Button
                  size="sm"
                  onClick={onRequestConfirm}
                  disabled={sending || missing.length > 0}
                >
                  Send template
                </Button>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
