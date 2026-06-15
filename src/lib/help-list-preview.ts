/**
 * Help desk list: plain preview text and query highlighting segments.
 * Used by HelpScreen for the second list line (snippet when searching) and by HelpSearchHighlightText.
 */

/** Characters of context before/after the first query match inside a snippet. */
const SNIPPET_CONTEXT_CHARS = 40;

export interface HelpArticlePreviewItem {
  title: string;
  description: string;
  steps?: string[];
}

/** Escape a string for safe use inside a RegExp source. */
export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Split `text` into alternating non-match / match runs for case-insensitive `query`.
 * Trims `query`; whitespace-only yields a single non-highlight segment (whole `text`).
 */
export function splitHighlightParts(
  text: string,
  query: string,
): { text: string; highlight: boolean }[] {
  const trimmed = query.trim();
  if (trimmed === "" || text === "") {
    return text === "" ? [] : [{ text, highlight: false }];
  }
  const re = new RegExp(escapeRegExp(trimmed), "gi");
  const parts: { text: string; highlight: boolean }[] = [];
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > lastIndex) {
      parts.push({ text: text.slice(lastIndex, m.index), highlight: false });
    }
    parts.push({ text: m[0], highlight: true });
    lastIndex = m.index + m[0].length;
    // Avoid infinite loop on zero-length matches (should not occur with normal queries).
    if (m[0].length === 0) {
      re.lastIndex += 1;
    }
  }
  if (lastIndex < text.length) {
    parts.push({ text: text.slice(lastIndex), highlight: false });
  }
  return parts.length > 0 ? parts : [{ text, highlight: false }];
}

/**
 * First match position and length in `text` for a case-insensitive substring search.
 */
function firstMatchRange(
  text: string,
  queryTrimmed: string,
): { start: number; end: number } | null {
  if (queryTrimmed === "") return null;
  const lower = text.toLowerCase();
  const n = queryTrimmed.toLowerCase();
  const idx = lower.indexOf(n);
  if (idx < 0) return null;
  return { start: idx, end: idx + queryTrimmed.length };
}

/**
 * Extract a short excerpt around the first case-insensitive match of `queryTrimmed`.
 * Adds leading/trailing ellipsis when the window is clipped.
 */
function extractSnippetAroundMatch(text: string, queryTrimmed: string): string {
  const range = firstMatchRange(text, queryTrimmed);
  if (!range) return text;

  const sliceStart = Math.max(0, range.start - SNIPPET_CONTEXT_CHARS);
  const sliceEnd = Math.min(text.length, range.end + SNIPPET_CONTEXT_CHARS);
  const prefix = sliceStart > 0 ? "…" : "";
  const suffix = sliceEnd < text.length ? "…" : "";
  return prefix + text.slice(sliceStart, sliceEnd) + suffix;
}

/**
 * Plain preview string for the help article list’s second line.
 *
 * - No search: full `description` (list row ellipsizes).
 * - With search, priority: (1) snippet from description if it matches, (2) snippet from first
 *   matching step, (3) start of description if only the title matches, (4) start of description
 *   if only the section title matched the filter, (5) full description as fallback.
 */
export function buildHelpArticlePreviewText(args: {
  item: HelpArticlePreviewItem;
  sectionTitle: string;
  query: string;
}): string {
  const { item, sectionTitle, query } = args;
  const description = item.description ?? "";
  const normalized = query.trim().toLowerCase();

  if (normalized === "") {
    return description;
  }

  const queryTrimmed = query.trim();

  if (description.toLowerCase().includes(normalized)) {
    return extractSnippetAroundMatch(description, queryTrimmed);
  }

  for (const step of item.steps ?? []) {
    if (step.toLowerCase().includes(normalized)) {
      return extractSnippetAroundMatch(step, queryTrimmed);
    }
  }

  if (item.title.toLowerCase().includes(normalized)) {
    return description;
  }

  if (sectionTitle.toLowerCase().includes(normalized)) {
    return description;
  }

  return description;
}
