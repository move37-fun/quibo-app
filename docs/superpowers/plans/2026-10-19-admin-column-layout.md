# Shared admin column layout

Implement drag-to-reorder headers and drag-to-resize column edges across the admin dashboard, using one shared implementation and retaining existing sorting.

## Implementation

- [x] Extract the record table's DnD behavior into `AdminTable`, with shared grips, keyboard dragging and independent focusable resize edges.
- [x] Reorder headers and body cells together through `AdminTableRow`; leave grouped, empty and expanded spanning rows intact.
- [x] Apply the same layout to Users, recent leads, documents, transaction/field/answer review, merchant review and AI case/corpus tables.
- [x] Connect TanStack record tables through controlled state, retaining hidden columns, CSV order, auto-fit and reset controls.
- [x] Prevent Strict Mode mount effects from overwriting saved layouts before restoration.
- [x] Verify pointer and keyboard behavior in Edge on desktop/mobile, capture synthetic screenshots, and remove the temporary fixture route.

## Integration contract

Pass stable `columns` in the source cell order and render direct cells inside `AdminTableRow`. Its keyed context providers move complete cells rather than changing only visual header positions. Full-width `colSpan` rows bypass ordering. Nested tables own their layout context. TanStack uses explicit header IDs and its own ordered rows with the same controlled layout engine.

The first resize freezes the actual rendered widths of the visible columns and uses a fixed table layout, so adjacent widths stay stable. Narrow columns clip overflowing content; wide tables scroll horizontally. Pointer listeners are removed on release, cancellation and unmount. Resize handles support arrow keys and announce their measured width. Plain tables retain their layout during the mounted screen; record tables keep their existing per-table localStorage preferences.

## Validation

- 56 affected tests passed across 15 files, including real keyboard DnD, pointer resize, group-row preservation and Strict Mode persistence with hidden columns.
- Edge desktop/mobile checks passed for exact resize deltas, stable adjacent widths, pointer/keyboard reorder, sorting, restored record layouts, transaction rows, document spanning rows, minimum width and overflow clipping. No browser runtime errors.
- Screenshots and the reusable browser probe are private under `.superpowers/browser-testing/`.
- Final TypeScript, Biome and production build passed. The runtime-page check passed after the temporary fixture route was removed.
- The full suite exposed missing ResizeObserver stubs in older document/page tests; their shared browser stubs were added and all affected suites passed on rerun. The previously recorded `CategoryCardGroup` test, `keeps each van merchant's category and payment table in its own card`, remains a baseline failure.
