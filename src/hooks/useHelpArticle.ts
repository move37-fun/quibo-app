/**
 * Resolves a single help article from translations by section key and item index.
 * Shared by the in-app Help article screen and the web landing help article page (DRY).
 */
import { useMemo } from "react";
import { useTranslation } from "./useTranslation";

/** Section keys that exist under translations.help (must match locale structure). */
export const HELP_SECTION_KEYS = [
  "gettingStarted",
  "accountAndPreferences",
  "troubleshooting",
] as const;

export type HelpSectionKey = (typeof HELP_SECTION_KEYS)[number];

export function isHelpSectionKey(
  key: string | undefined
): key is HelpSectionKey {
  return key != null && HELP_SECTION_KEYS.includes(key as HelpSectionKey);
}

export interface ResolvedHelpArticle {
  sectionTitle: string;
  title: string;
  description: string;
  steps: string[];
}

/**
 * Returns the help article for the given section and item index, or null if missing.
 * Uses current locale from useTranslation().
 */
export function useHelpArticle(
  sectionKey: string | undefined,
  itemIndex: number
): ResolvedHelpArticle | null {
  const { translations } = useTranslation();
  const help = translations.help;

  return useMemo(() => {
    if (!isHelpSectionKey(sectionKey)) return null;
    const section = help[sectionKey];
    if (!section?.items?.length) return null;
    const item = section.items[itemIndex];
    if (!item) return null;
    return {
      sectionTitle: section.title,
      title: item.title,
      description: item.description ?? "",
      steps: item.steps ?? [],
    };
  }, [help, sectionKey, itemIndex]);
}
