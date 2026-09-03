/**
 * Recognise a WhatsApp opt-out (STOP) or opt-in (START) keyword on an inbound message.
 *
 * Pure and dependency-free, the same shape as lib/whatsapp/opt-in.ts: the caller decides
 * what to do about it, this only decides what was said. That keeps the one legally
 * interesting judgement — "did this person just withdraw permission?" — assertable
 * without a database or an HTTP request.
 *
 * WHOLE-MESSAGE MATCH, NEVER A SUBSTRING. This is the trap the whole module is shaped
 * around. "stop by tomorrow with the forms" and "don't stop chasing HMRC" are ordinary
 * things a subbie types, and unsubscribing on either would be invisible to everyone: they
 * would simply stop hearing from us, with nothing in the thread explaining why. A keyword
 * only counts when it is the entire message.
 *
 * WHY THE STOP LIST IS GENEROUS AND THE START LIST IS NOT. The two errors are not
 * symmetric — the same asymmetry lib/whatsapp/opt-in-lookup.ts already reasons from.
 * Wrongly honouring a STOP costs one message the subbie can undo by replying START.
 * Wrongly honouring a START would restore a permission somebody had withdrawn, which is
 * the unrecoverable direction. So CANCEL and END are treated as STOP even though in a tax
 * thread they might have meant "cancel my claim", while YES is NOT treated as START even
 * though Twilio's canonical list includes it: a "yes" answering an unrelated question
 * would otherwise manufacture a consent record on a row nobody ever asked.
 */

/** What an inbound message asked for, when it asked for anything. */
export type OptOutKeyword = "stop" | "start";

// Twilio's canonical opt-out words plus the spellings of "opt out" people actually type.
// Compared after normalisation below, so "OPT OUT" and "opt-out" both arrive as "optout".
const STOP_WORDS = new Set([
  "stop",
  "stopall",
  "unsubscribe",
  "cancel",
  "end",
  "quit",
  "optout",
]);

// Deliberately short — see the module doc on why YES is absent.
const START_WORDS = new Set(["start", "unstop"]);

/**
 * Reduce a message body to the bare word it would be if it were a keyword.
 *
 * Lowercases, strips whitespace and any surrounding punctuation (WhatsApp bodies arrive
 * with whatever the keyboard produced — "STOP.", "*STOP*", smart quotes), then removes
 * inner spaces and hyphens so "OPT OUT" and "opt-out" collapse onto "optout". Anything
 * with other content left in it will simply fail the set lookup, which is the point.
 */
function keywordOf(body: string): string {
  return (
    body
      .toLowerCase()
      .trim()
      // Punctuation and symbols around the word, not inside it — Unicode-aware so smart
      // quotes and emoji go too.
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
      // "opt out" / "opt-out" -> "optout". Only spaces and hyphens: anything else that
      // survives here should stop this being a keyword, not be scrubbed into one.
      .replace(/[\s-]+/g, "")
  );
}

/**
 * Classify an inbound message body, or null when it is not a keyword at all — which is
 * the overwhelmingly common case, since this runs on every inbound message.
 */
export function classifyOptOutKeyword(
  body: string | null | undefined,
): OptOutKeyword | null {
  if (!body) return null;
  const word = keywordOf(body);
  if (word.length === 0) return null;
  if (STOP_WORDS.has(word)) return "stop";
  if (START_WORDS.has(word)) return "start";
  return null;
}
