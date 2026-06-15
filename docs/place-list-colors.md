# Place list colors and M3 themes

The app offers **9 place list colors** (stored as `place_lists.color_key`). Each key is backed by a Material Theme Builder–derived theme with full light/dark tokens.

## Source: three Material Theme Builder exports

| File | Seed | Primary | Secondary | Tertiary |
|------|------|---------|-----------|----------|
| material-theme-colors-1-3.json | #EE4266 | red | purple | pink |
| material-theme-colors-4-6.json | #3BCEAC | teal | blue | amber |
| material-theme-colors-7-9.json | #F77F00 | orange | green | indigo |

Each file defines one theme with **light** and **dark** schemes. We store (and use) the primary, secondary, and tertiary **container** and **on-container** tokens for both schemes; neutral and neutral-variant palettes are ignored.

## Key-to-theme mapping

Each of the 9 keys uses one of the 3 themes for chip colors:

- **Theme 0** (file 1–3): red, purple, pink  
- **Theme 1** (file 4–6): teal, blue, amber  
- **Theme 2** (file 7–9): orange, green, indigo  

## Create/edit list form

On the create and edit place list screens, the color picker shows one chip per key. Each chip uses that key’s **matching role** container and on-container (primary, secondary, or tertiary) from its theme, so all nine colors are distinct and the chip respects light/dark mode and M3 contrast.

## Where it lives in code

- **Hex palette (pins, fallbacks):** [src/constants/design.ts](src/constants/design.ts) — `PLACE_LIST_PALETTE_ORDER`, `PLACE_LIST_PALETTE_HEX`
- **M3 theme tokens (light/dark):** [src/constants/place-list-themes.ts](src/constants/place-list-themes.ts) — `getPlaceListChipColors(key, colorScheme)`, `getPlaceListSchemeTokens(key, colorScheme)`
- **API and types:** [src/lib/place-lists.ts](src/lib/place-lists.ts) — `PLACE_LIST_COLOR_KEYS`, `PlaceListColorKey`, `getListColorHex`
- **Chip UI:** [src/components/places/PlaceListColorPicker.tsx](src/components/places/PlaceListColorPicker.tsx)
