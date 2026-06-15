/**
 * Internationalization (i18n) for UI strings
 *
 * Provides translation functionality for UI elements like buttons, labels, and messages.
 * Integrates with LanguageContext to use the user's preferred language.
 * Non-English locales are lazy-loaded; English is always available as fallback.
 */

import { LanguageCode } from '../contexts/LanguageContext';
import { TranslationKeys } from './locales/types';

// Only English is statically imported (fallback and default)
import { enTranslations } from './locales/en';

// Re-export TranslationKeys type for convenience
export type { TranslationKeys } from './locales/types';

/** Lazily loaded locale modules; English is always available statically. */
const lazyLocales: Partial<Record<string, TranslationKeys>> = {};

/**
 * Static import map for non-English locales. Metro cannot resolve dynamic import paths
 * (e.g. import(`./locales/${lang}`)), so we explicitly list each locale.
 */
const localeLoaders: Record<string, () => Promise<{ [key: string]: TranslationKeys }>> = {
  de: () => import('./locales/de'),
  es: () => import('./locales/es'),
  fr: () => import('./locales/fr'),
  it: () => import('./locales/it'),
  ja: () => import('./locales/ja'),
  nl: () => import('./locales/nl'),
  pt: () => import('./locales/pt'),
  ru: () => import('./locales/ru'),
  zh: () => import('./locales/zh'),
};

/**
 * Load a locale by code. Returns cached value if already loaded.
 * LanguageProvider should call this before setting preferred language so sync APIs see the data.
 */
export async function loadLocale(lang: string): Promise<TranslationKeys> {
  if (lang === 'en') return enTranslations;
  if (lazyLocales[lang]) return lazyLocales[lang]!;
  const loader = localeLoaders[lang];
  if (!loader) return enTranslations;
  const mod = await loader();
  const key = Object.keys(mod).find((k) => k.endsWith('Translations'));
  const translations = key ? (mod as Record<string, TranslationKeys>)[key] : (mod as { default: TranslationKeys }).default;
  lazyLocales[lang] = translations;
  return lazyLocales[lang]!;
}

/** Get translations for a language. Sync; falls back to English if locale not yet loaded. */
function getTranslations(lang: LanguageCode): TranslationKeys {
  if (lang === 'en') return enTranslations;
  return lazyLocales[lang] ?? enTranslations;
}

/**
 * Get a translated string by key path
 * Example: t('common.save') => 'Save' (or 'Guardar' in Spanish)
 */
export function t(key: string, lang: LanguageCode = 'en'): string {
  const keys = key.split('.');
  let value: unknown = getTranslations(lang);

  for (const k of keys) {
    value = (value as Record<string, unknown>)?.[k];
    if (value === undefined) {
      value = enTranslations;
      for (const fallbackKey of keys) {
        value = (value as Record<string, unknown>)?.[fallbackKey];
      }
      break;
    }
  }

  return typeof value === 'string' ? value : key;
}

/**
 * Type-safe translation function. Synchronous; returns English until the locale is loaded (preload via LanguageProvider).
 */
export function getTranslation(lang: LanguageCode): TranslationKeys {
  return getTranslations(lang);
}
