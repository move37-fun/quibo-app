/**
 * Language Switcher Component
 *
 * Lets users switch between available translations of a guide. Renders either
 * a default "translate" button or a custom trigger (via renderTrigger). Opens
 * a dialog listing all available languages (default + translated); the current
 * selection is highlighted and the original/default language is labeled.
 *
 * Returns null when only one language is available (no need to show a switcher).
 */

import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Dialog, Divider, Portal, Text, useTheme } from "react-native-paper";
import { components, spacing } from "../constants/design";
import {
    LanguageCode,
    SUPPORTED_LANGUAGES,
    useLanguage,
} from "../contexts/LanguageContext";
import { useTranslation } from "../hooks/useTranslation";
import { Button } from "./buttons";

/** Minimal translation row shape for content language pickers. */
interface ContentTranslation {
  lang_code: string;
}

interface LanguageSwitcherProps {
  /** Content translations from the API (each has lang_code). */
  availableTranslations: ContentTranslation[];
  /** Language code of the original guide (e.g. "en"). Shown with an "original" label in the list. */
  defaultLang: string | null;
  /** Currently selected language code; used to highlight the active option. */
  currentLang: LanguageCode;
  /** Called when the user picks a language; caller should update guide content to that language. */
  onLanguageChange: (lang: LanguageCode) => void;
  /** When provided, renders this instead of the default button; call openDialog() to open the language picker. */
  renderTrigger?: (openDialog: () => void) => React.ReactNode;
}

export function LanguageSwitcher({
  availableTranslations,
  defaultLang,
  currentLang,
  onLanguageChange,
  renderTrigger,
}: LanguageSwitcherProps) {
  const theme = useTheme();
  const { getLanguageDisplayName } = useLanguage();
  const { translations } = useTranslation();
  const [showDialog, setShowDialog] = useState(false);

  // Build list of languages: original (defaultLang) plus any translated versions
  const availableLangs = new Set<string>();
  if (defaultLang) availableLangs.add(defaultLang);
  availableTranslations.forEach((t) => availableLangs.add(t.lang_code));

  // Resolve codes to display names via SUPPORTED_LANGUAGES; filter out unknown codes
  const availableLanguages = Array.from(availableLangs)
    .map((code) => {
      const lang = SUPPORTED_LANGUAGES.find((l) => l.code === code);
      return lang ? { code: lang.code, name: lang.nativeName } : null;
    })
    .filter(Boolean) as { code: LanguageCode; name: string }[];

  if (availableLanguages.length <= 1) {
    return null;
  }

  const handleLanguageSelect = (langCode: LanguageCode) => {
    onLanguageChange(langCode);
    setShowDialog(false);
  };

  const openDialog = () => setShowDialog(true);

  return (
    <>
      {/* Custom trigger or default translate button */}
      {renderTrigger ? (
        renderTrigger(openDialog)
      ) : (
        <Button
          variant="filledTonal"
          icon="translate"
          onPress={openDialog}
          style={styles.button}
          compact
          contentStyle={styles.buttonContent}
          buttonColor={theme.colors.inversePrimary}
          textColor={theme.colors.primary}
        >
          {getLanguageDisplayName(currentLang)}
        </Button>
      )}

      <Portal>
        <Dialog visible={showDialog} onDismiss={() => setShowDialog(false)}>
          <Dialog.Title>
            {translations.translations.selectLanguage}
          </Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium" style={styles.description}>
              {translations.translations.chooseLanguage}
            </Text>
            <Divider style={styles.divider} />
            <View style={styles.languageList}>
              {availableLanguages.map((lang) => {
                const isSelected = currentLang === lang.code;
                const isDefault = lang.code === defaultLang; // Show "(original)" for default

                return (
                  <Button
                    key={lang.code}
                    variant={isSelected ? "filled" : "filledTonal"}
                    onPress={() => handleLanguageSelect(lang.code)}
                    style={styles.languageButton}
                    icon={isSelected ? "check-circle" : undefined}
                    contentStyle={styles.languageButtonContent}
                    buttonColor={
                      !isSelected ? theme.colors.inversePrimary : undefined
                    }
                    textColor={!isSelected ? theme.colors.primary : undefined}
                  >
                    {lang.name}
                    {isDefault && (
                      <Text
                        variant="bodySmall"
                        style={[
                          styles.defaultLabel,
                          {
                            color: isSelected
                              ? theme.colors.onPrimary
                              : theme.colors.onSurfaceVariant,
                          },
                        ]}
                      >
                        {" "}
                        ({translations.translations.original})
                      </Text>
                    )}
                  </Button>
                );
              })}
            </View>
          </Dialog.Content>
          <Dialog.Actions style={components.dialog.actionsContainer}>
            <Button onPress={() => setShowDialog(false)}>
              {translations.common.close}
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    alignSelf: "flex-start",
  },
  buttonContent: {
    paddingHorizontal: spacing.sm,
  },
  description: {
    marginBottom: spacing.sm,
  },
  divider: {
    marginVertical: spacing.sm,
  },
  languageList: {
    gap: spacing.xs,
  },
  languageButton: {
    marginVertical: spacing.xs / 2,
  },
  languageButtonContent: {
    justifyContent: "flex-start",
  },
  defaultLabel: {
    opacity: 0.7,
    fontStyle: "italic",
  },
});
