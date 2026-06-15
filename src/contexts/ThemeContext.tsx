import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme as useSystemColorScheme } from 'react-native';
import React, { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ColorScheme, getThemeColors, paperDarkTheme, paperTheme } from '../constants/theme';
import type { PaperTheme } from '../constants/theme';

/** Stored preference: light, dark, or follow system. */
export type ColorSchemePreference = ColorScheme | 'system';

interface ThemeContextType {
  /** Resolved scheme used for theme (light or dark). */
  colorScheme: ColorScheme;
  /** User's stored preference; when 'system', theme follows device setting. */
  colorSchemePreference: ColorSchemePreference;
  themeColors: ReturnType<typeof getThemeColors>;
  paperTheme: PaperTheme;
  isDark: boolean;
  toggleColorScheme: () => Promise<void>;
  setColorScheme: (scheme: ColorSchemePreference) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const THEME_STORAGE_KEY = '@wandr:color_scheme';

interface ThemeProviderProps {
  children: ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  const systemColorScheme = useSystemColorScheme();
  const [colorScheme, setColorSchemeState] = useState<ColorScheme>(
    (systemColorScheme || 'light') as ColorScheme
  );
  /** Stored preference (light | dark | system); used for persistence and UI label. */
  const [colorSchemePreference, setColorSchemePreference] =
    useState<ColorSchemePreference>('system');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    loadColorScheme();
    // Intentionally run only on mount to load persisted preference.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When preference is 'system', keep resolved scheme in sync with device.
  useEffect(() => {
    const checkSystemPreference = async () => {
      try {
        const savedScheme = await AsyncStorage.getItem(THEME_STORAGE_KEY);
        if (savedScheme === 'system' || !savedScheme) {
          const systemScheme = (systemColorScheme || 'light') as ColorScheme;
          setColorSchemeState(systemScheme);
        }
      } catch {
        // Ignore errors in this check
      }
    };
    checkSystemPreference();
  }, [systemColorScheme]);

  const loadColorScheme = async () => {
    try {
      const savedScheme = await AsyncStorage.getItem(THEME_STORAGE_KEY) as ColorSchemePreference | null;
      const systemScheme = (systemColorScheme || 'light') as ColorScheme;
      if (savedScheme === 'light' || savedScheme === 'dark') {
        setColorSchemeState(savedScheme);
        setColorSchemePreference(savedScheme);
      } else {
        // No saved value or 'system': follow device
        setColorSchemeState(systemScheme);
        setColorSchemePreference(savedScheme === 'system' ? 'system' : 'system');
      }
    } catch (err) {
      console.error('Error loading color scheme:', err);
      const systemScheme = (systemColorScheme || 'light') as ColorScheme;
      setColorSchemeState(systemScheme);
      setColorSchemePreference('system');
    } finally {
      setIsLoading(false);
    }
  };

  const setColorScheme = useCallback(async (scheme: ColorSchemePreference) => {
    try {
      await AsyncStorage.setItem(THEME_STORAGE_KEY, scheme);
      setColorSchemePreference(scheme);
      if (scheme === 'system') {
        const systemScheme = (systemColorScheme || 'light') as ColorScheme;
        setColorSchemeState(systemScheme);
      } else {
        setColorSchemeState(scheme);
      }
    } catch (err) {
      console.error('Error saving color scheme:', err);
    }
  }, [systemColorScheme]);

  const toggleColorScheme = useCallback(async () => {
    const newScheme = colorScheme === 'light' ? 'dark' : 'light';
    await setColorScheme(newScheme);
  }, [colorScheme, setColorScheme]);

  const themeColors = getThemeColors(colorScheme);
  const isDark = colorScheme === 'dark';
  const paperThemeInstance = isDark ? paperDarkTheme : paperTheme;

  // Memoize so consumers only re-render when theme data actually changes, not on every provider re-render.
  // Must be called unconditionally (after all other hooks) to keep hook order stable across renders.
  const value: ThemeContextType = useMemo(
    () => ({
      colorScheme,
      colorSchemePreference,
      themeColors,
      paperTheme: paperThemeInstance,
      isDark,
      toggleColorScheme,
      setColorScheme,
    }),
    [
      colorScheme,
      colorSchemePreference,
      themeColors,
      paperThemeInstance,
      isDark,
      toggleColorScheme,
      setColorScheme,
    ],
  );

  // Don't render children until theme is loaded. Check after all hooks to avoid hook order change.
  return (
    <ThemeContext.Provider value={value}>
      {isLoading ? null : children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}

