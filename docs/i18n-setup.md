# UI Internationalization (i18n) Setup

This document explains how to use the UI translation system in the Wandr app.

## Overview

The app now supports translating UI elements (buttons, labels, messages) based on the user's preferred language. Content translations (guides and places) are handled separately through the database.

## How It Works

1. **Translation Files**: All UI strings are defined in `src/lib/locales/` (one file per language; `en.ts` is the reference).
2. **Language Context**: Uses the existing `LanguageContext` to get the user's preferred language
3. **Translation Hook**: `useTranslation()` hook provides easy access to translations

## Usage

### Basic Usage

```tsx
import { useTranslation } from '../hooks/useTranslation';

function MyComponent() {
  const { t } = useTranslation();
  
  return (
    <Button>{t('common.save')}</Button>
  );
}
```

### Using Type-Safe Translations

```tsx
import { useTranslation } from '../hooks/useTranslation';

function MyComponent() {
  const { translations } = useTranslation();
  
  return (
    <>
      <Button>{translations.common.save}</Button>
      <Text>{translations.guideDetail.about}</Text>
    </>
  );
}
```

### Example: Updating GuideDetailScreen

```tsx
import { useTranslation } from '../hooks/useTranslation';

// In the component:
const { translations } = useTranslation();

// Replace hardcoded strings:
<Menu.Item
  title={translations.guideDetail.editGuide}
  // ...
/>
```

## Adding New Translations

1. **Add the key** to the `TranslationKeys` type in `src/lib/locales/types.ts`
2. **Add the English string** in `src/lib/locales/en.ts` (reference language)
3. **Add translations** in all other locale files in `src/lib/locales/`
4. **Use the translation** in your component

Example:

```typescript
// In src/lib/locales/types.ts — add the key
guideDetail: {
  // ... existing keys
  newFeature: string;
}

// In src/lib/locales/en.ts — add English (calm tone)
guideDetail: {
  newFeature: 'New feature',
},

// In src/lib/locales/es.ts (and de, fr, it, ja, nl, pt, ru, zh) — translate from English
guideDetail: {
  newFeature: 'Nueva función',
}
```

## Supported Languages

Locale files in `src/lib/locales/`: **en**, **de**, **es**, **fr**, **it**, **ja**, **nl**, **pt**, **ru**, **zh**.

- **English (`en.ts`)** is the **source of truth**. All UI copy is written in English first; other locales translate from it.
- Keep all locale files in sync: when you add or change a key in `en.ts`, add or update the same key in every other locale file so the meaning and tone match English.
- Coverage varies by locale; ensure at least `en` is complete, then fill other languages as needed.

## Best Practices

1. **Use translation keys** instead of hardcoded strings
2. **Group related translations** (e.g., `guideDetail.*`, `common.*`)
3. **Keep keys descriptive** and organized
4. **Test with different languages** to ensure UI doesn't break
5. **Add translations incrementally** — start with most visible UI elements
6. **Tone** — Use a calm, consistent tone (neutral or friendly; avoid alarm or blame). **English** in `src/lib/locales/en.ts` is the reference language; other locales should match its tone when translating.

## Migration Strategy

To migrate existing components:

1. Import `useTranslation` hook
2. Replace hardcoded strings with `t('key.path')` or `translations.key.path`
3. Test with Spanish (or your preferred language)
4. Adjust UI if text is too long/short in other languages

## Common Translation Keys

- `common.*` - Common buttons and actions
- `navigation.*` - Navigation labels
- `guideDetail.*` - Guide detail screen
- `guideCreation.*` - Guide creation/editing
- `translations.*` - Translation management
- `poi.*` - POI-related strings
- `profile.*` - Profile settings
- `errors.*` - Error messages

