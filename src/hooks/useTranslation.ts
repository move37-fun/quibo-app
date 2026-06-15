/**
 * Translation Hook
 * 
 * Provides easy access to translations using the user's preferred language
 * from LanguageContext.
 */

import { useLanguage } from '../contexts/LanguageContext';
import { getTranslation, t } from '../lib/i18n';

export function useTranslation() {
  const { preferredLanguage } = useLanguage();
  
  return {
    t: (key: string) => t(key, preferredLanguage),
    translations: getTranslation(preferredLanguage),
    language: preferredLanguage,
  };
}

