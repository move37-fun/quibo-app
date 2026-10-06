/**
 * Display labels for the WhatsApp inbox — pure, no I/O, and deliberately WITHOUT
 * "server-only": ConversationList and ChatThread are both client components and import
 * from here.
 */

/**
 * The label for a conversation: the lead's name when there is one, else the E.164 contact.
 *
 * A message thread always has a contact number. When the matched lead has no name,
 * show that number rather than an email address or an opaque lead id.
 */
export function conversationLabel({
  leadName,
  contact,
}: {
  leadName?: string | null;
  contact: string;
}): string {
  const name = leadName?.trim();
  return name ? name : contact;
}

/**
 * Up to two initials for the avatar, or null when there is no usable name.
 *
 * Null rather than a derived fallback is the point: initials of "+447911123456" would be
 * "+", so the caller shows a generic person icon instead. Only letters count, so a name
 * made entirely of punctuation or digits also yields null.
 */
export function initialsFor(leadName?: string | null): string | null {
  const words = (leadName ?? "").trim().split(/\s+/).filter(Boolean);
  const letters = words
    // Spread to the first code point, so a non-BMP first character isn't split.
    .map((word) => [...word][0])
    .filter((char): char is string => !!char && /\p{L}/u.test(char));
  if (letters.length === 0) return null;
  return letters.slice(0, 2).join("").toUpperCase();
}

/**
 * A thread day-separator label, e.g. "Tue 28 Jul", or null when there's no timestamp.
 *
 * Timezone is pinned to Europe/London (UK product) so the server (UTC) and the browser
 * (local) agree — the same pin ChatThread's time formatter already carries, for the same
 * hydration reason.
 *
 * Absolute, NOT "Today"/"Yesterday": a relative label needs the current time, and reading
 * the clock during render breaks react-hooks/purity and hydrates mismatched. This needs
 * no clock at all.
 */
const dayFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
  day: "2-digit",
  month: "short",
});

export function dayLabel(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return dayFmt.format(new Date(ms));
}
