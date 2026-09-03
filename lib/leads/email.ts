/**
 * Loose email-shape check shared by every route that captures a lead's email address
 * (the web capture path and the Facebook lead-form webhook). Not a full RFC 5322
 * validator — just enough to catch an obviously malformed address before it becomes a
 * dead sign-in link (magic-link auth) or a bounced WhatsApp/email send later, when
 * nothing downstream would otherwise catch it.
 */
export const looksLikeEmail = (v: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
