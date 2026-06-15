/**
 * Language Context
 *
 * Manages app language. When the user has not set a preference (profile or settings),
 * the app uses the device/app locale automatically. Once the user sets a language in
 * preferences (or has one in their profile), that value is persisted.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Localization from "expo-localization";
import React, {
    createContext,
    ReactNode,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
} from "react";
import { loadLocale } from "../lib/i18n";
import { Profile, supabase } from "../lib/supabase";
import { useAuth } from "./AuthContext";

// Supported languages with display names
export const SUPPORTED_LANGUAGES = [
  { code: "en", name: "English", nativeName: "English" },
  { code: "es", name: "Spanish", nativeName: "Español" },
  { code: "fr", name: "French", nativeName: "Français" },
  { code: "de", name: "German", nativeName: "Deutsch" },
  { code: "it", name: "Italian", nativeName: "Italiano" },
  { code: "pt", name: "Portuguese", nativeName: "Português" },
  { code: "nl", name: "Dutch", nativeName: "Nederlands" },
  { code: "ru", name: "Russian", nativeName: "Русский" },
  { code: "ja", name: "Japanese", nativeName: "日本語" },
  { code: "zh", name: "Chinese", nativeName: "中文" },
] as const;

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]["code"];

const LANGUAGE_STORAGE_KEY = "@wandr:preferred_language";

interface LanguageContextType {
  preferredLanguage: LanguageCode;
  setPreferredLanguage: (lang: LanguageCode) => Promise<void>;
  isLoading: boolean;
  getLanguageDisplayName: (code: LanguageCode) => string;
  detectedDeviceLanguage: LanguageCode | null; // Device language if detected and supported
}

const LanguageContext = createContext<LanguageContextType | undefined>(
  undefined,
);

interface LanguageProviderProps {
  children: ReactNode;
}

export function LanguageProvider({ children }: LanguageProviderProps) {
  const { user } = useAuth();
  const [preferredLanguage, setPreferredLanguageState] =
    useState<LanguageCode>("en");
  const [isLoading, setIsLoading] = useState(true);
  const [detectedDeviceLanguage, setDetectedDeviceLanguage] =
    useState<LanguageCode | null>(null);

  /**
   * Detect device language and return supported language code if available
   */
  const detectDeviceLanguage = useCallback((): LanguageCode | null => {
    try {
      // Get device locales
      const locales = Localization.getLocales();
      if (!locales || locales.length === 0) {
        return null;
      }

      // Check primary locale first
      const primaryLocale = locales[0];
      const primaryLangCode = primaryLocale.languageCode?.toLowerCase();

      if (primaryLangCode) {
        // Check if it's a supported language
        const supportedLang = SUPPORTED_LANGUAGES.find(
          (l) => l.code === primaryLangCode,
        );
        if (supportedLang) {
          return supportedLang.code;
        }
      }

      // If primary not supported, check other locales
      for (const locale of locales) {
        const langCode = locale.languageCode?.toLowerCase();
        if (langCode) {
          const supportedLang = SUPPORTED_LANGUAGES.find(
            (l) => l.code === langCode,
          );
          if (supportedLang) {
            return supportedLang.code;
          }
        }
      }

      return null;
    } catch (error) {
      console.error("Error detecting device language:", error);
      return null;
    }
  }, []);

  // Load language preference on mount
  const loadLanguagePreference = useCallback(async () => {
    try {
      setIsLoading(true);

      // First, try to get from user profile if logged in
      if (user?.id) {
        const { data: profile, error } = await supabase
          .from("profiles")
          .select("preferred_language")
          .eq("id", user.id)
          .single<Pick<Profile, "preferred_language">>();

        if (!error && profile?.preferred_language) {
          const lang = profile.preferred_language as LanguageCode;
          // Validate language code
          if (SUPPORTED_LANGUAGES.some((l) => l.code === lang)) {
            await loadLocale(lang);
            setPreferredLanguageState(lang);
            // Also store in AsyncStorage for quick access
            await AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
            setIsLoading(false);
            return;
          }
        }
      }

      // Fallback to AsyncStorage (explicit user choice from preferences)
      const storedLang = await AsyncStorage.getItem(LANGUAGE_STORAGE_KEY);
      if (
        storedLang &&
        SUPPORTED_LANGUAGES.some((l) => l.code === storedLang)
      ) {
        await loadLocale(storedLang as LanguageCode);
        setPreferredLanguageState(storedLang as LanguageCode);
      } else {
        // No stored preference: use device/app locale. We do not persist so the app
        // keeps following device language until the user explicitly sets one in settings.
        const deviceLang = detectDeviceLanguage();
        if (deviceLang) {
          setDetectedDeviceLanguage(deviceLang);
          await loadLocale(deviceLang);
          setPreferredLanguageState(deviceLang);
        } else {
          setPreferredLanguageState("en");
        }
      }
    } catch (error) {
      console.error("Error loading language preference:", error);
      // Default to 'en' on error
      setPreferredLanguageState("en");
    } finally {
      setIsLoading(false);
    }
  }, [user, detectDeviceLanguage]);

  useEffect(() => {
    loadLanguagePreference();
  }, [loadLanguagePreference]);

  const setPreferredLanguage = useCallback(
    async (lang: LanguageCode) => {
      try {
        if (!SUPPORTED_LANGUAGES.some((l) => l.code === lang)) {
          console.error("Invalid language code:", lang);
          return;
        }

        await loadLocale(lang);
        setPreferredLanguageState(lang);
        await AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, lang);

        if (user?.id) {
          const { error } = await (supabase.from("profiles") as any)
            .update({ preferred_language: lang })
            .eq("id", user.id);

          if (error) {
            console.error(
              "Error updating language preference in profile:",
              error,
            );
          }
        }
      } catch (error) {
        console.error("Error setting language preference:", error);
        await loadLanguagePreference();
      }
    },
    [user?.id, loadLanguagePreference],
  );

  const getLanguageDisplayName = useCallback((code: LanguageCode): string => {
    const lang = SUPPORTED_LANGUAGES.find((l) => l.code === code);
    return lang ? lang.nativeName : code.toUpperCase();
  }, []);

  // Memoize provider value so consumers only re-render when deps actually change.
  const value: LanguageContextType = useMemo(
    () => ({
      preferredLanguage,
      setPreferredLanguage,
      isLoading,
      getLanguageDisplayName,
      detectedDeviceLanguage,
    }),
    [
      preferredLanguage,
      setPreferredLanguage,
      isLoading,
      getLanguageDisplayName,
      detectedDeviceLanguage,
    ],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (context === undefined) {
    throw new Error("useLanguage must be used within a LanguageProvider");
  }
  return context;
}

/**
 * Optional language context for use inside Portals or other trees that may be
 * outside LanguageProvider. Returns undefined when outside provider; callers
 * should fallback to a default (e.g. 'en').
 */
export function useOptionalLanguage(): LanguageContextType | undefined {
  return useContext(LanguageContext);
}