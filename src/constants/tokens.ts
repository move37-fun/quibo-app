/**
 * Material Design 3 design tokens – naming and structure alignment
 *
 * Exposes app theme and design constants under the official M3 token namespace
 * (md.sys.* and md.comp.*) so that code can reference tokens by M3 names while
 * keeping theme.ts and design.ts as the single source of truth.
 *
 * Token naming aligns with Material Web (Google’s M3 implementation). We use
 * camelCase in JS; their SCSS/CSS use kebab-case (e.g. overline-line-height).
 * Mapping examples:
 * - md.comp.list.listItem.overline.lineHeight  ↔  --md-comp-list-item-overline-line-height
 * - md.sys.typescale.label.small               ↔  --md-sys-typescale-label-small-*
 * - md.sys.shape.corner.small                  ↔  --md-sys-shape-corner-small
 *
 * Canonical token definitions (SCSS):
 * - https://github.com/material-components/material-web/tree/main/tokens
 * - System: _md-sys-color.scss, _md-sys-typescale.scss, _md-sys-shape.scss, _md-sys-motion.scss, _md-sys-state.scss
 * - List item: list/internal/listitem/_list-item.scss (styles) + tokens/_md-comp-list-item.scss (supported-tokens)
 *
 * Refs:
 * - https://m3.material.io/foundations/design-tokens/overview
 * - https://m3.material.io/components/lists/specs
 */

import type { TextStyle } from "react-native";
import {
  borderRadius,
  duration,
  easing,
  typography,
  spacing,
  elevation,
  components,
  layout,
  iconSize as designIconSize,
  windowSizeClassBreakpoints,
  computeWindowSizeClass,
} from "./design";
import {
  getThemeColors,
  opacity,
  withOpacity,
  type ColorScheme,
  type ThemeColors,
} from "./theme";

/** Re-export for one-stop motion tokens: use with Animated.timing(..., { easing: getMotionEasing('emphasizedDecelerate') }). */
export { getMotionEasing } from "./design";

/** Re-export M3 window size class types and compute for adaptive layout. */
export type {
  WindowWidthSizeClass,
  WindowHeightSizeClass,
  WindowSizeClass,
} from "./design";
export { computeWindowSizeClass, windowSizeClassBreakpoints } from "./design";

// ======================================================
// M3 TOKEN TYPES
// ======================================================

/** M3 color tokens (camelCase; matches theme.colors). */
export type MdSysColor = ThemeColors;

/** M3 typescale: role (display, headline, title, label, body) → size (large, medium, small) → TextStyle. */
export interface MdSysTypescale {
  display: { large: TextStyle; medium: TextStyle; small: TextStyle };
  headline: { large: TextStyle; medium: TextStyle; small: TextStyle };
  title: { large: TextStyle; medium: TextStyle; small: TextStyle };
  label: { large: TextStyle; medium: TextStyle; small: TextStyle };
  body: { large: TextStyle; medium: TextStyle; small: TextStyle };
}

/** M3 shape corner scale (none, extra-small 4dp, small 8dp, medium 12dp, large 16dp, extra-large 28dp, full). */
export interface MdSysShape {
  corner: {
    none: number;
    extraSmall: number;
    small: number;
    medium: number;
    large: number;
    extraLarge: number;
    full: number;
  };
}

/** Cubic-bezier control points [x1, y1, x2, y2] for use with Easing.bezier. */
export type MdSysMotionEasingTuple = readonly [number, number, number, number];

/** M3 motion: duration (short1–extraLong4), easing curves, and state layer opacity. */
export interface MdSysMotion {
  duration: {
    short1: number;
    short2: number;
    short3: number;
    short4: number;
    medium1: number;
    medium2: number;
    medium3: number;
    medium4: number;
    long1: number;
    long2: number;
    long3: number;
    long4: number;
    extraLong1: number;
    extraLong2: number;
    extraLong3: number;
    extraLong4: number;
  };
  /** M3 motion easing (cubic-bezier); use with getMotionEasing() for Animated. */
  easing: {
    emphasized: MdSysMotionEasingTuple;
    emphasizedDecelerate: MdSysMotionEasingTuple;
    emphasizedAccelerate: MdSysMotionEasingTuple;
    standardDecelerate: MdSysMotionEasingTuple;
    standardAccelerate: MdSysMotionEasingTuple;
  };
  /** State layer opacity (hover, focus, pressed, etc.) for overlay states. */
  stateLayerOpacity: {
    hover: number;
    focus: number;
    pressed: number;
    dragged: number;
    disabled: number;
    selected: number;
    activated: number;
  };
}

/** 8dp-based spacing scale; aligns with M3 layout grid. */
export interface MdSysSpacing {
  /** 0 – no spacing (reset/override). Aligns with borderRadius.none wording. */
  none: number;
  /** 4dp – extra small */
  xs: number;
  /** 8dp – base unit */
  sm: number;
  /** 16dp */
  md: number;
  /** 24dp */
  lg: number;
  /** 32dp */
  xl: number;
  /** 40dp */
  xxl: number;
  /** 48dp */
  xxxl: number;
}

/** Full M3 system token set for a given color scheme. */
export interface MdSysTokens {
  color: MdSysColor;
  typescale: MdSysTypescale;
  /** M3 Expressive API: emphasized weight (700) at same sizes as typescale. Use for section titles, feature titles, etc. */
  typescaleEmphasized: MdSysTypescale;
  shape: MdSysShape;
  motion: MdSysMotion;
  spacing: MdSysSpacing;
  elevation: typeof elevation;
  /** M3 window size classes for adaptive layout (breakpoints + compute). */
  layout: MdSysLayout;
}

// ======================================================
// M3 COMPONENT TOKENS (md.comp.*)
// ======================================================

/** Typography slot with full style plus individual props. Matches MW tokens: *-line-height, *-size, *-font, *-weight, *-tracking. */
export interface MdCompTypographySlot {
  /** Full TextStyle for the slot (use when styling Text). */
  style: TextStyle;
  /** MW: *-size */
  fontSize: number;
  /** MW: *-line-height (e.g. overline-line-height) */
  lineHeight: number;
  /** MW: *-font */
  fontFamily: string;
  /** MW: *-tracking (letter-spacing) */
  letterSpacing: number;
  /** Alias for letterSpacing; MW uses "tracking". */
  tracking: number;
  /** MW: *-weight */
  fontWeight: TextStyle["fontWeight"];
}

/**
 * M3 list item tokens. Names align with Material Web _md-comp-list-item.scss and
 * tokens/_md-comp-list-item.scss (supported-tokens list).
 * - headline.* ↔ label-text-*; supportingText.* ↔ supporting-text-*; trailingSupportingText.* ↔ trailing-supporting-text-*
 * - container.* ↔ one-line-container-height, top-space, bottom-space, leading-space, trailing-space
 * - hover/pressed ↔ hover-state-layer-*, pressed-state-layer-*; disabled-opacity for disabled list items
 */
export interface MdCompListItem {
  /** Overline (optional line above headline). MW: overline-* (unsupported in MW public tokens; we keep for UI). */
  overline: MdCompTypographySlot;
  /** Headline / primary text. MW: label-text-* */
  headline: MdCompTypographySlot;
  /** Supporting text below headline. MW: supporting-text-* */
  supportingText: MdCompTypographySlot;
  /** Trailing supporting text (e.g. end-aligned metadata). MW: trailing-supporting-text-* */
  trailingSupportingText: MdCompTypographySlot;
  /** Container layout and spacing. MW: one-line-container-height, top-space, bottom-space, leading-space, trailing-space. */
  container: {
    minHeightOneLine: number;
    minHeightTwoLine: number;
    minHeightThreeLine: number;
    /** Same as minHeightOneLine; MW token name. */
    oneLineContainerHeight: number;
    /** Same as minHeightTwoLine; MW token name. */
    twoLineContainerHeight: number;
    /** Same as minHeightThreeLine; MW token name. */
    threeLineContainerHeight: number;
    /** MW: top-space (vertical padding top). */
    topSpace: number;
    /** MW: bottom-space (vertical padding bottom). */
    bottomSpace: number;
    /** MW: leading-space (padding-inline-start). */
    leadingSpace: number;
    /** MW: trailing-space (padding-inline-end). */
    trailingSpace: number;
    paddingHorizontal: number;
    paddingVerticalOneLine: number;
    paddingVerticalTwoLine: number;
    paddingVerticalThreeLine: number;
    /** Trailing content slot right padding (24dp per M3). */
    contentPaddingRight: number;
    /** Border radius for list item host; MW uses container-shape (unsupported in MW tokens; we expose for list UIs). */
    shape: number;
  };
  /**
   * Hover state layer: MW hover-state-layer-color, hover-state-layer-opacity (ripple).
   * Color = md.sys.color.on-surface at use site.
   */
  hover: {
    stateLayerOpacity: number;
  };
  /**
   * Pressed state layer: md.comp.list.list-item.pressed.state-layer.
   * Color = md.sys.color.on-surface (resolve at runtime from theme). Opacity from md.sys.state-layer-opacity.pressed.
   */
  pressed: {
    /** md.comp.list.list-item.pressed.state-layer.opacity */
    stateLayerOpacity: number;
  };
  /** MW: disabled-opacity. Opacity applied to the whole list item when disabled. */
  disabledOpacity: number;
  /**
   * Selected state: md.comp.list.list-item.selected.* (M3 / Material Web).
   * Scheme-dependent; built in getMdCompTokens(scheme). All content uses on-secondary-container.
   */
  selected?: {
    container: {
      /** md.comp.list.list-item.selected.container.color = md.sys.color.secondary-container */
      color: string;
      /** md.comp.list.list-item.selected.container.expressive.shape = md.sys.shape.corner.large */
      expressive: { shape: number };
    };
    /** md.comp.list.list-item.selected.label-text.color = md.sys.color.on-secondary-container */
    labelText: { color: string };
    /** md.comp.list.list-item.selected.supporting-text.color */
    supportingText: { color: string };
    /** md.comp.list.list-item.selected.trailing-supporting-text.color */
    trailingSupportingText: { color: string };
    /** md.comp.list.list-item.selected.leading-icon.color */
    leadingIcon: { color: string };
    /** md.comp.list.list-item.selected.trailing-icon.color */
    trailingIcon: { color: string };
    /** md.comp.list.list-item.selected.overline.color */
    overline: { color: string };
  };
}

export interface MdCompList {
  listItem: MdCompListItem;
}

/** Button component: shape and layout per variant; color from md.sys.color. */
export interface MdCompButton {
  filled: { borderRadius: number; paddingVertical: number; paddingHorizontal: number };
  filledTonal: { borderRadius: number; paddingVertical: number; paddingHorizontal: number };
  outlined: { borderRadius: number; paddingVertical: number; paddingHorizontal: number };
  text: { borderRadius: number; paddingVertical: number; paddingHorizontal: number };
  elevated: { borderRadius: number; paddingVertical: number; paddingHorizontal: number };
}

/**
 * Card component: shape, layout, and container color.
 * M3: md.comp.filled-card.container.color = surface-container-highest; container.shape = corner radius (e.g. medium 12dp).
 */
export interface MdCompCard {
  filled: { borderRadius: number; padding: number; container: { color: string; shape: number } };
  elevated: { borderRadius: number; padding: number; container: { color: string; shape: number } };
  outlined: { borderRadius: number; padding: number; container: { color: string; shape: number } };
}

/** Navigation bar (M3 bottom nav). Layout/size from design; colors per M3/Material Web (indicator = secondary-container, active label = secondary). */
export interface MdCompNavigationBar {
  container: { height: number };
  iconSize: number;
  activeIndicator: { height: number; width: number; color: string };
  /** md.comp.nav-bar.item.active.label-text.color → md.sys.color.secondary */
  activeLabelTextColor: string;
}

/** Dialog component: container shape; colors from md.sys.color at runtime. */
export interface MdCompDialog {
  container: { shape: number };
}

/** Icon button: size and state layer; colors from md.sys.color at runtime. */
export interface MdCompIconButton {
  iconSize: number;
  stateLayerWidth: number;
  stateLayerHeight: number;
  stateLayerShape: number;
  disabledIconOpacity: number;
}

/** Divider: thickness; color from md.sys.color.outline-variant at runtime. */
export interface MdCompDivider {
  thickness: number;
}

/** Badge: size and shape; colors from md.sys.color at runtime. */
export interface MdCompBadge {
  size: number;
  largeSize: number;
  largeHorizontalPadding: number;
  shape: number;
}

/**
 * FAB (Floating Action Button) component tokens.
 * Aligns with Material Web md-comp-fab: container-shape, small-container-* / large-container-*.
 * Extended FAB (icon + label) uses small container shape = md.sys.shape.corner.large per M3 spec.
 * @see https://github.com/material-components/material-web/blob/main/fab/internal/_fab.scss
 */
export interface MdCompFab {
  /** Small FAB / extended FAB small: container shape = md.sys.shape.corner.large (16dp). */
  small: {
    containerShape: number;
    containerHeight: number;
  };
  /** Large FAB (e.g. icon-only large): container shape and height from M3. */
  large: {
    containerShape: number;
    containerHeight: number;
  };
}

/** Assist chip (action chip). MW: md-comp-assist-chip. */
export interface MdCompAssistChip {
  containerHeight: number;
  containerShape: number;
  leadingSpace: number;
  trailingSpace: number;
  iconLabelSpace: number;
  iconSize: number;
  labelText: MdCompTypographySlot;
  hover: { stateLayerOpacity: number };
  pressed: { stateLayerOpacity: number };
  disabledOpacity: number;
}

/** Filter / suggestion / input chip share same layout tokens; colors at runtime. */
export interface MdCompChipBase {
  containerHeight: number;
  containerShape: number;
  /** md.comp.filter-chip.flat.outline.width (unselected). */
  outlineWidth: number;
  /** md.comp.filter-chip.flat.selected.outline.width (0 = no border when selected). */
  selectedOutlineWidth: number;
  leadingSpace: number;
  trailingSpace: number;
  iconLabelSpace: number;
  iconSize: number;
  labelText: MdCompTypographySlot;
  hover: { stateLayerOpacity: number };
  pressed: { stateLayerOpacity: number };
  disabledOpacity: number;
}

/** Checkbox. MW: md-comp-checkbox. */
export interface MdCompCheckbox {
  stateLayerSize: number;
  iconSize: number;
  containerShape: number;
  disabledOpacity: number;
}

/** Circular progress. MW: md-comp-circular-progress. */
export interface MdCompCircularProgress {
  size: number;
  trackWidth: number;
  activeIndicatorWidth: number;
}

/** Component-level elevation (MW md-comp-elevation). */
export interface MdCompElevation {
  level0: number;
  level1: number;
  level2: number;
  level3: number;
  level4: number;
  level5: number;
}

/** FAB branded variant. MW: md-comp-fab-branded. */
export interface MdCompFabBranded {
  small: { containerShape: number };
  large: { containerShape: number };
}

/** Filled field container (text field / select). MW: md-comp-filled-field. */
export interface MdCompFilledField {
  containerShape: number;
  topSpace: number;
  bottomSpace: number;
  leadingSpace: number;
  trailingSpace: number;
}

/** Filled icon button. MW: md-comp-filled-icon-button. */
export interface MdCompFilledIconButton {
  stateLayerSize: number;
  iconSize: number;
  containerShape: number;
  disabledIconOpacity: number;
}

/** Filled select. MW: md-comp-filled-select — layout aligns with filled-field. */
export interface MdCompFilledSelect {
  containerShape: number;
  topSpace: number;
  bottomSpace: number;
  leadingSpace: number;
  trailingSpace: number;
  iconSize: number;
}

/** Filled text field. MW: md-comp-filled-text-field. */
export interface MdCompFilledTextField {
  containerShape: number;
  topSpace: number;
  bottomSpace: number;
  leadingSpace: number;
  trailingSpace: number;
}

/** Filled tonal icon button. MW: md-comp-filled-tonal-icon-button. */
export interface MdCompFilledTonalIconButton {
  stateLayerSize: number;
  iconSize: number;
  containerShape: number;
  disabledIconOpacity: number;
}

/** M3 layout: window size class breakpoints (dp) and compute function for adaptive UI. */
export interface MdSysLayout {
  windowSizeClassBreakpoints: typeof windowSizeClassBreakpoints;
  computeWindowSizeClass: typeof computeWindowSizeClass;
}

/** Focus ring. MW: md-comp-focus-ring. */
export interface MdCompFocusRing {
  width: number;
  activeWidth: number;
  outwardOffset: number;
  inwardOffset: number;
  duration: number;
}

/** Full-screen dialog. MW: md-comp-full-screen-dialog. */
export interface MdCompFullScreenDialog {
  containerShape: number;
}

/** Icon (generic). MW: md-comp-icon — size scale. */
export interface MdCompIcon {
  size: number;
  font: string;
}

/** Outlined icon button. MW: md-comp-outlined-icon-button. */
export interface MdCompOutlinedIconButton {
  stateLayerSize: number;
  iconSize: number;
  containerShape: number;
  outlineWidth: number;
  disabledIconOpacity: number;
}

/** Outlined field container. MW: md-comp-outlined-field. */
export interface MdCompOutlinedField {
  containerShape: number;
  topSpace: number;
  bottomSpace: number;
  leadingSpace: number;
  trailingSpace: number;
}

/** Outlined segmented button. MW: md-comp-outlined-segmented-button. */
export interface MdCompOutlinedSegmentedButton {
  containerShape: number;
  segmentGap: number;
}

/** Outlined select. MW: md-comp-outlined-select. */
export interface MdCompOutlinedSelect {
  containerShape: number;
  topSpace: number;
  bottomSpace: number;
  leadingSpace: number;
  trailingSpace: number;
  iconSize: number;
}

/** Outlined text field. MW: md-comp-outlined-text-field. */
export interface MdCompOutlinedTextField {
  containerShape: number;
  topSpace: number;
  bottomSpace: number;
  leadingSpace: number;
  trailingSpace: number;
}

/** Primary tab. MW: md-comp-primary-tab. */
export interface MdCompPrimaryTab {
  containerHeight: number;
  iconSize: number;
  indicatorHeight: number;
}

/** Radio. MW: md-comp-radio. */
export interface MdCompRadio {
  stateLayerSize: number;
  iconSize: number;
  disabledOpacity: number;
}

/** Ripple. MW: md-comp-ripple — colors from sys at runtime. */
export interface MdCompRipple {
  hoverOpacity: number;
  pressedOpacity: number;
}

/** Secondary tab. MW: md-comp-secondary-tab. */
export interface MdCompSecondaryTab {
  containerHeight: number;
  iconSize: number;
}

/** Slider. MW: md-comp-slider. */
export interface MdCompSlider {
  trackHeight: number;
  trackShape: number;
  handleWidth: number;
  handleHeight: number;
  stateLayerSize: number;
}

/** Switch. MW: md-comp-switch. */
export interface MdCompSwitch {
  trackWidth: number;
  trackHeight: number;
  handleWidth: number;
  handleHeight: number;
  touchTargetSize: number;
  stateLayerShape: number;
}

/** Linear progress. MW: md-comp-linear-progress. */
export interface MdCompLinearProgress {
  trackHeight: number;
  trackShape: number;
}

/** Menu. MW: md-comp-menu. */
export interface MdCompMenu {
  containerShape: number;
  minWidth: number;
}

/** Menu item. MW: md-comp-menu-item. */
export interface MdCompMenuItem {
  minHeight: number;
  leadingSpace: number;
  trailingSpace: number;
}

/** Navigation drawer. MW: md-comp-navigation-drawer. */
export interface MdCompNavigationDrawer {
  containerWidth: number;
  scrimOpacity: number;
}

/** Generic item (base for list-item, menu-item). MW: md-comp-item. */
export interface MdCompItem {
  minHeight: number;
  leadingSpace: number;
  trailingSpace: number;
}

/**
 * Toolbar (M3 top / bottom app bar, floating toolbar).
 * MW: md-comp-toolbar.
 * - standard = docked toolbar (surface container, on-surface-variant icons; selected = primary container/icon).
 * - floating = pill bar (secondary-container); fab = FAB next to bar (vibrant = tertiary).
 * - vibrant = bar variant (primary-container).
 */
export interface MdCompToolbar {
  /** Docked toolbar variant: container, button, and icon colors (M3 standard). */
  standard: {
    container: { color: string };
    button: {
      container: { color: string };
      selected: { container: { color: string } };
    };
    icon: { color: string };
    selected: { icon: { color: string } };
  };
  floating: {
    container: { shape: number; betweenSpace: number; color: string };
    /** Icon on floating bar (secondary-container). Disabled uses same hue at disabledIconOpacity so icon stays visible in dark mode. */
    icon: { color: string; disabledColor: string };
    /** Route list badge anchor on floating toolbar list action. */
    listBadge: { topOffset: number; rightOffset: number };
    /** FAB next to the floating bar (vibrant = tertiary). */
    fab: {
      vibrant: { container: { color: string }; icon: { color: string } };
    };
  };
  vibrant: {
    container: { color: string };
  };
}

/** All component tokens (scheme-agnostic layout/typography; use sys.color for colors). */
export interface MdCompTokens {
  list: MdCompList;
  button: MdCompButton;
  card: MdCompCard;
  navigationBar: MdCompNavigationBar;
  dialog: MdCompDialog;
  iconButton: MdCompIconButton;
  divider: MdCompDivider;
  badge: MdCompBadge;
  fab: MdCompFab;
  assistChip: MdCompAssistChip;
  filterChip: MdCompChipBase;
  suggestionChip: MdCompChipBase;
  inputChip: MdCompChipBase;
  checkbox: MdCompCheckbox;
  circularProgress: MdCompCircularProgress;
  elevation: MdCompElevation;
  fabBranded: MdCompFabBranded;
  filledField: MdCompFilledField;
  filledIconButton: MdCompFilledIconButton;
  filledSelect: MdCompFilledSelect;
  filledTextField: MdCompFilledTextField;
  filledTonalIconButton: MdCompFilledTonalIconButton;
  focusRing: MdCompFocusRing;
  fullScreenDialog: MdCompFullScreenDialog;
  icon: MdCompIcon;
  outlinedField: MdCompOutlinedField;
  outlinedIconButton: MdCompOutlinedIconButton;
  outlinedSegmentedButton: MdCompOutlinedSegmentedButton;
  outlinedSelect: MdCompOutlinedSelect;
  outlinedTextField: MdCompOutlinedTextField;
  primaryTab: MdCompPrimaryTab;
  radio: MdCompRadio;
  ripple: MdCompRipple;
  secondaryTab: MdCompSecondaryTab;
  slider: MdCompSlider;
  switch: MdCompSwitch;
  linearProgress: MdCompLinearProgress;
  menu: MdCompMenu;
  menuItem: MdCompMenuItem;
  navigationDrawer: MdCompNavigationDrawer;
  item: MdCompItem;
  toolbar: MdCompToolbar;
}

// ======================================================
// BUILD M3-NAMED TOKENS FROM DESIGN CONSTANTS
// ======================================================

/** Coerce ViewStyle numeric props to number for token types (design uses ViewStyle which allows AnimatableNumericValue). */
function toNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && !Number.isNaN(value) ? value : fallback;
}

/** Typescale in M3 structure: role.size (e.g. display.large) from design typography. */
const mdSysTypescale: MdSysTypescale = {
  display: {
    large: typography.displayLarge,
    medium: typography.displayMedium,
    small: typography.displaySmall,
  },
  headline: {
    large: typography.headlineLarge,
    medium: typography.headlineMedium,
    small: typography.headlineSmall,
  },
  title: {
    large: typography.titleLarge,
    medium: typography.titleMedium,
    small: typography.titleSmall,
  },
  label: {
    large: typography.labelLarge,
    medium: typography.labelMedium,
    small: typography.labelSmall,
  },
  body: {
    large: typography.bodyLarge,
    medium: typography.bodyMedium,
    small: typography.bodySmall,
  },
};

/** M3 Expressive typescale: same role.size structure with emphasized weight (700). */
const mdSysTypescaleEmphasized: MdSysTypescale = {
  display: {
    large: typography.displayLargeEmphasized,
    medium: typography.displayMediumEmphasized,
    small: typography.displaySmallEmphasized,
  },
  headline: {
    large: typography.headlineLargeEmphasized,
    medium: typography.headlineMediumEmphasized,
    small: typography.headlineSmallEmphasized,
  },
  title: {
    large: typography.titleLargeEmphasized,
    medium: typography.titleMediumEmphasized,
    small: typography.titleSmallEmphasized,
  },
  label: {
    large: typography.labelLargeEmphasized,
    medium: typography.labelMediumEmphasized,
    small: typography.labelSmallEmphasized,
  },
  body: {
    large: typography.bodyLargeEmphasized,
    medium: typography.bodyMediumEmphasized,
    small: typography.bodySmallEmphasized,
  },
};

/** Shape corner tokens using M3 names; values from design borderRadius. */
const mdSysShape: MdSysShape = {
  corner: {
    none: borderRadius.none,
    extraSmall: borderRadius.xs,
    small: borderRadius.sm,
    medium: borderRadius.md,
    large: borderRadius.lg,
    extraLarge: borderRadius.xl,
    full: borderRadius.full,
  },
};

/** Motion: duration (M3 naming), easing curves, and state layer opacity from theme. */
const mdSysMotion: MdSysMotion = {
  duration: {
    short1: duration.short1,
    short2: duration.short2,
    short3: duration.short3,
    short4: duration.short4,
    medium1: duration.medium1,
    medium2: duration.medium2,
    medium3: duration.medium3,
    medium4: duration.medium4,
    long1: duration.long1,
    long2: duration.long2,
    long3: duration.long3,
    long4: duration.long4,
    extraLong1: duration.extraLong1,
    extraLong2: duration.extraLong2,
    extraLong3: duration.extraLong3,
    extraLong4: duration.extraLong4,
  },
  easing: {
    emphasized: easing.emphasized,
    emphasizedDecelerate: easing.emphasizedDecelerate,
    emphasizedAccelerate: easing.emphasizedAccelerate,
    standardDecelerate: easing.standardDecelerate,
    standardAccelerate: easing.standardAccelerate,
  },
  stateLayerOpacity: {
    hover: opacity.hover,
    focus: opacity.focus,
    pressed: opacity.pressed,
    dragged: opacity.dragged,
    disabled: opacity.disabled,
    selected: opacity.selected,
    activated: opacity.activated,
  },
};

/** Spacing scale (8dp grid) with M3-aligned naming. */
const mdSysSpacing: MdSysSpacing = {
  none: spacing.none,
  xs: spacing.xs,
  sm: spacing.sm,
  md: spacing.md,
  lg: spacing.lg,
  xl: spacing.xl,
  xxl: spacing.xxl,
  xxxl: spacing.xxxl,
};

// ======================================================
// M3 COMPONENT TOKENS (built from design.components + typography)
// ======================================================

function toCompTypographySlot(style: TextStyle): MdCompTypographySlot {
  const letterSpacing = style.letterSpacing ?? 0;
  return {
    style,
    fontSize: style.fontSize ?? 14,
    lineHeight: style.lineHeight ?? 20,
    fontFamily: style.fontFamily ?? "Roboto_400Regular",
    letterSpacing,
    tracking: letterSpacing,
    fontWeight: style.fontWeight,
  };
}

/** List component tokens: overline = label small, headline = title medium (MW label-text), supporting = body small. */
const listItemContainerHeights = {
  one: toNumber(components.listItem.default.minHeight, 56),
  two: toNumber(components.listItem.twoLines.minHeight, 72),
  three: toNumber(components.listItem.threeLines.minHeight, 88),
};
/** Base list item tokens (scheme-agnostic). Selected state is added in buildMdCompList(scheme). */
const mdCompListItemBase: MdCompListItem = {
  overline: toCompTypographySlot(typography.labelSmall),
  headline: toCompTypographySlot(typography.titleMedium),
  supportingText: toCompTypographySlot(typography.bodySmall),
  trailingSupportingText: toCompTypographySlot(typography.bodySmall),
  container: {
    minHeightOneLine: listItemContainerHeights.one,
    minHeightTwoLine: listItemContainerHeights.two,
    minHeightThreeLine: listItemContainerHeights.three,
    oneLineContainerHeight: listItemContainerHeights.one,
    twoLineContainerHeight: listItemContainerHeights.two,
    threeLineContainerHeight: listItemContainerHeights.three,
    topSpace: 12,
    bottomSpace: 12,
    leadingSpace: spacing.md,
    trailingSpace: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVerticalOneLine: spacing.md,
    paddingVerticalTwoLine: spacing.sm,
    paddingVerticalThreeLine: spacing.sm,
    contentPaddingRight: spacing.lg,
    shape: borderRadius.xs,
  },
  hover: {
    stateLayerOpacity: opacity.hover,
  },
  pressed: {
    stateLayerOpacity: opacity.pressed,
  },
  disabledOpacity: opacity.disabled,
};

/** List component tokens; listItem.selected is scheme-dependent (secondary-container / on-secondary-container). */
function buildMdCompList(scheme: ColorScheme): MdCompList {
  const colors = getThemeColors(scheme);
  const onSecondaryContainer = colors.onSecondaryContainer;
  return {
    listItem: {
      ...mdCompListItemBase,
      selected: {
        container: {
          color: colors.secondaryContainer,
          expressive: { shape: mdSysShape.corner.large },
        },
        labelText: { color: onSecondaryContainer },
        supportingText: { color: onSecondaryContainer },
        trailingSupportingText: { color: onSecondaryContainer },
        leadingIcon: { color: onSecondaryContainer },
        trailingIcon: { color: onSecondaryContainer },
        overline: { color: onSecondaryContainer },
      },
    },
  };
}

/** Button: shape and padding from design.components.button (colors from sys.color). */
const mdCompButton: MdCompButton = {
  filled: {
    borderRadius: toNumber(components.button.filled.borderRadius, borderRadius.sm),
    paddingVertical: toNumber(components.button.filled.paddingVertical, spacing.md),
    paddingHorizontal: toNumber(components.button.filled.paddingHorizontal, spacing.lg),
  },
  filledTonal: {
    borderRadius: toNumber(components.button.filledTonal.borderRadius, borderRadius.sm),
    paddingVertical: toNumber(components.button.filledTonal.paddingVertical, spacing.md),
    paddingHorizontal: toNumber(components.button.filledTonal.paddingHorizontal, spacing.lg),
  },
  outlined: {
    borderRadius: toNumber(components.button.outlined.borderRadius, borderRadius.sm),
    paddingVertical: toNumber(components.button.outlined.paddingVertical, spacing.md - 1),
    paddingHorizontal: toNumber(components.button.outlined.paddingHorizontal, spacing.lg - 1),
  },
  text: {
    borderRadius: toNumber(components.button.text.borderRadius, borderRadius.sm),
    paddingVertical: toNumber(components.button.text.paddingVertical, spacing.md),
    paddingHorizontal: toNumber(components.button.text.paddingHorizontal, spacing.lg),
  },
  elevated: {
    borderRadius: toNumber(components.button.elevated.borderRadius, borderRadius.sm),
    paddingVertical: toNumber(components.button.elevated.paddingVertical, spacing.md),
    paddingHorizontal: toNumber(components.button.elevated.paddingHorizontal, spacing.lg),
  },
};

/** Card: shape and padding from design.components.card; container color/shape injected per scheme in getMdTokens. */
function buildMdCompCard(containerColor: string): MdCompCard {
  const filledShape = toNumber(components.card.filled.borderRadius, borderRadius.md);
  const elevatedShape = toNumber(components.card.elevated.borderRadius, borderRadius.md);
  const outlinedShape = toNumber(components.card.outlined.borderRadius, borderRadius.md);
  return {
    filled: {
      borderRadius: filledShape,
      padding: toNumber(components.card.filled.padding, spacing.md),
      container: { color: containerColor, shape: filledShape },
    },
    elevated: {
      borderRadius: elevatedShape,
      padding: toNumber(components.card.elevated.padding, spacing.md),
      container: { color: containerColor, shape: elevatedShape },
    },
    outlined: {
      borderRadius: outlinedShape,
      padding: toNumber(components.card.outlined.padding, spacing.md),
      container: { color: containerColor, shape: outlinedShape },
    },
  };
}

/** Navigation bar: layout from design; indicator and active label colors are scheme-dependent (M3). */
function buildMdCompNavigationBar(scheme: ColorScheme): MdCompNavigationBar {
  const colors = getThemeColors(scheme);
  return {
    container: { height: components.navBar.containerHeight },
    iconSize: components.navBar.iconSize,
    activeIndicator: {
      height: components.navBar.activeIndicatorHeight,
      width: components.navBar.activeIndicatorWidth,
      // md.comp.nav-bar.item.active.indicator.color → md.sys.color.secondary-container (Material Web)
      color: colors.secondaryContainer,
    },
    // md.comp.nav-bar.item.active.label-text.color → md.sys.color.secondary (M3)
    activeLabelTextColor: colors.secondary,
  };
}

/** Dialog: container shape from design.components.dialog (M3 md-comp-dialog). */
const mdCompDialog: MdCompDialog = {
  container: { shape: components.dialog.containerShape },
};

/** Icon button: from design.components.iconButton (M3 md-comp-icon-button). */
const mdCompIconButton: MdCompIconButton = {
  iconSize: components.iconButton.iconSize,
  stateLayerWidth: components.iconButton.stateLayerWidth,
  stateLayerHeight: components.iconButton.stateLayerHeight,
  stateLayerShape: borderRadius.full,
  disabledIconOpacity: components.iconButton.disabledIconOpacity,
};

/** Divider: thickness from design.components.divider (M3 md-comp-divider). */
const mdCompDivider: MdCompDivider = {
  thickness: components.divider.thickness,
};

/** Badge: from design.components.badge (M3 md-comp-badge). */
const mdCompBadge: MdCompBadge = {
  size: components.badge.size,
  largeSize: components.badge.largeSize,
  largeHorizontalPadding: components.badge.largeHorizontalPadding,
  shape: borderRadius.full,
};

/** FAB: small-container-shape = md.sys.shape.corner.large; extended FAB height from layout. */
const mdCompFab: MdCompFab = {
  small: {
    containerShape: mdSysShape.corner.large,
    containerHeight: layout.extendedFabHeight,
  },
  large: {
    containerShape: mdSysShape.corner.large,
    containerHeight: 96, // M3 large FAB (56dp default; 96dp for large variant)
  },
};

/** Base chip tokens (assist, filter, suggestion, input share layout). */
function buildMdCompChipBase(): MdCompChipBase {
  const c = components.chip;
  return {
    containerHeight: c.containerHeight,
    containerShape: c.containerShape,
    outlineWidth: c.outlineWidth,
    selectedOutlineWidth: c.selectedOutlineWidth,
    leadingSpace: c.leadingSpace,
    trailingSpace: c.trailingSpace,
    iconLabelSpace: c.iconLabelSpace,
    iconSize: c.iconSize,
    labelText: toCompTypographySlot(typography.labelLarge),
    hover: { stateLayerOpacity: opacity.hover },
    pressed: { stateLayerOpacity: opacity.pressed },
    disabledOpacity: opacity.disabled,
  };
}

/** Assist chip: same layout as chip base (MW md-comp-assist-chip). */
const mdCompAssistChip: MdCompAssistChip = buildMdCompChipBase();

/** Checkbox (MW md-comp-checkbox). */
const mdCompCheckbox: MdCompCheckbox = {
  stateLayerSize: components.checkbox.stateLayerSize,
  iconSize: components.checkbox.iconSize,
  containerShape: components.checkbox.containerShape,
  disabledOpacity: opacity.disabled,
};

/** Circular progress (MW md-comp-circular-progress). */
const mdCompCircularProgress: MdCompCircularProgress = {
  size: components.circularProgress.size,
  trackWidth: components.circularProgress.trackWidth,
  activeIndicatorWidth: components.circularProgress.activeIndicatorWidth,
};

/** Component elevation (MW md-comp-elevation) — numeric levels. */
const mdCompElevation: MdCompElevation = {
  level0: 0,
  level1: 1,
  level2: 2,
  level3: 3,
  level4: 4,
  level5: 5,
};

/** Toolbar (MW md-comp-toolbar). Standard = docked (surface container); floating = pill + FAB vibrant; vibrant = primary container. */
function buildMdCompToolbar(scheme: ColorScheme): MdCompToolbar {
  const colors = getThemeColors(scheme);
  return {
    standard: {
      /** Docked toolbar bar background (md.comp.toolbar.standard.container.color). */
      container: { color: colors.surfaceContainer },
      /** Icon button in toolbar: default and selected container (for state layer / selected state). */
      button: {
        container: { color: colors.surfaceContainer },
        selected: { container: { color: colors.primaryContainer } },
      },
      /** Icon color in toolbar (md.comp.toolbar.standard.icon.color). */
      icon: { color: colors.onSurfaceVariant },
      /** Selected icon color (md.comp.toolbar.standard.selected.icon.color). */
      selected: { icon: { color: colors.onPrimaryContainer } },
    },
    floating: {
      container: {
        shape: mdSysShape.corner.full,
        /** Space between icon buttons in the floating toolbar (M3 md-comp-toolbar floating between-space; 4dp). */
        betweenSpace: spacing.xs,
        /** Toolbar bar background = md.sys.color.secondary-container. */
        color: colors.secondaryContainer,
      },
      /** Icon on bar: on-secondary-container; disabled = same at 38% opacity so it stays visible (avoids surface-disabled contrast fail). */
      icon: {
        color: colors.onSecondaryContainer,
        disabledColor: withOpacity(
          colors.onSecondaryContainer,
          components.iconButton.disabledIconOpacity,
        ),
      },
      listBadge: {
        topOffset: components.badge.routeFloatingToolbarAnchor.topOffset,
        rightOffset: components.badge.routeFloatingToolbarAnchor.rightOffset,
      },
      /** FAB next to bar: vibrant (tertiary). */
      fab: {
        vibrant: {
          container: { color: colors.tertiaryContainer },
          icon: { color: colors.onTertiaryContainer },
        },
      },
    },
    vibrant: {
      container: { color: colors.primaryContainer },
    },
  };
}

/** FAB branded (MW md-comp-fab-branded). */
const mdCompFabBranded: MdCompFabBranded = {
  small: { containerShape: components.fabBranded.smallContainerShape },
  large: { containerShape: components.fabBranded.largeContainerShape },
};

/** Filled field (MW md-comp-filled-field). */
const mdCompFilledField: MdCompFilledField = {
  containerShape: components.filledField.containerShape,
  topSpace: components.filledField.topSpace,
  bottomSpace: components.filledField.bottomSpace,
  leadingSpace: components.filledField.leadingSpace,
  trailingSpace: components.filledField.trailingSpace,
};

/** Filled icon button (MW md-comp-filled-icon-button). */
const mdCompFilledIconButton: MdCompFilledIconButton = {
  stateLayerSize: components.filledIconButton.stateLayerSize,
  iconSize: components.filledIconButton.iconSize,
  containerShape: components.filledIconButton.containerShape,
  disabledIconOpacity: components.iconButton.disabledIconOpacity,
};

/** Filled select (MW md-comp-filled-select). */
const mdCompFilledSelect: MdCompFilledSelect = {
  containerShape: components.filledField.containerShape,
  topSpace: components.filledField.topSpace,
  bottomSpace: components.filledField.bottomSpace,
  leadingSpace: components.filledField.leadingSpace,
  trailingSpace: components.filledField.trailingSpace,
  iconSize: components.iconButton.iconSize,
};

/** Filled text field (MW md-comp-filled-text-field). */
const mdCompFilledTextField: MdCompFilledTextField = {
  containerShape: components.filledField.containerShape,
  topSpace: components.filledField.topSpace,
  bottomSpace: components.filledField.bottomSpace,
  leadingSpace: components.filledField.leadingSpace,
  trailingSpace: components.filledField.trailingSpace,
};

/** Filled tonal icon button (MW md-comp-filled-tonal-icon-button). */
const mdCompFilledTonalIconButton: MdCompFilledTonalIconButton = {
  stateLayerSize: components.filledTonalIconButton.stateLayerSize,
  iconSize: components.filledTonalIconButton.iconSize,
  containerShape: components.filledTonalIconButton.containerShape,
  disabledIconOpacity: components.iconButton.disabledIconOpacity,
};

/** Focus ring (MW md-comp-focus-ring). */
const mdCompFocusRing: MdCompFocusRing = {
  width: components.focusRing.width,
  activeWidth: components.focusRing.activeWidth,
  outwardOffset: components.focusRing.outwardOffset,
  inwardOffset: components.focusRing.inwardOffset,
  duration: components.focusRing.duration,
};

/** Full-screen dialog (MW md-comp-full-screen-dialog). */
const mdCompFullScreenDialog: MdCompFullScreenDialog = {
  containerShape: components.fullScreenDialog.containerShape,
};

/** Icon (MW md-comp-icon) — default size 24. */
const mdCompIcon: MdCompIcon = {
  size: designIconSize.md,
  font: "Material Symbols Outlined",
};

/** Outlined icon button (MW md-comp-outlined-icon-button). */
const mdCompOutlinedIconButton: MdCompOutlinedIconButton = {
  stateLayerSize: components.outlinedIconButton.stateLayerSize,
  iconSize: components.outlinedIconButton.iconSize,
  containerShape: components.outlinedIconButton.containerShape,
  outlineWidth: components.outlinedIconButton.outlineWidth,
  disabledIconOpacity: components.iconButton.disabledIconOpacity,
};

/** Outlined field (MW md-comp-outlined-field). */
const mdCompOutlinedField: MdCompOutlinedField = {
  containerShape: components.outlinedField.containerShape,
  topSpace: components.outlinedField.topSpace,
  bottomSpace: components.outlinedField.bottomSpace,
  leadingSpace: components.outlinedField.leadingSpace,
  trailingSpace: components.outlinedField.trailingSpace,
};

/** Outlined segmented button (MW md-comp-outlined-segmented-button). */
const mdCompOutlinedSegmentedButton: MdCompOutlinedSegmentedButton = {
  containerShape: components.outlinedSegmentedButton.containerShape,
  segmentGap: components.outlinedSegmentedButton.segmentGap,
};

/** Outlined select (MW md-comp-outlined-select). */
const mdCompOutlinedSelect: MdCompOutlinedSelect = {
  containerShape: components.outlinedField.containerShape,
  topSpace: components.outlinedField.topSpace,
  bottomSpace: components.outlinedField.bottomSpace,
  leadingSpace: components.outlinedField.leadingSpace,
  trailingSpace: components.outlinedField.trailingSpace,
  iconSize: components.iconButton.iconSize,
};

/** Outlined text field (MW md-comp-outlined-text-field). */
const mdCompOutlinedTextField: MdCompOutlinedTextField = {
  containerShape: components.outlinedField.containerShape,
  topSpace: components.outlinedField.topSpace,
  bottomSpace: components.outlinedField.bottomSpace,
  leadingSpace: components.outlinedField.leadingSpace,
  trailingSpace: components.outlinedField.trailingSpace,
};

/** Primary tab (MW md-comp-primary-tab). */
const mdCompPrimaryTab: MdCompPrimaryTab = {
  containerHeight: components.primaryTab.containerHeight,
  iconSize: components.primaryTab.iconSize,
  indicatorHeight: components.primaryTab.indicatorHeight,
};

/** Radio (MW md-comp-radio). */
const mdCompRadio: MdCompRadio = {
  stateLayerSize: components.radio.stateLayerSize,
  iconSize: components.radio.iconSize,
  disabledOpacity: opacity.disabled,
};

/** Ripple (MW md-comp-ripple); opacity from sys state. */
function buildMdCompRipple(): MdCompRipple {
  return {
    hoverOpacity: opacity.hover,
    pressedOpacity: opacity.pressed,
  };
}

/** Secondary tab (MW md-comp-secondary-tab). */
const mdCompSecondaryTab: MdCompSecondaryTab = {
  containerHeight: components.secondaryTab.containerHeight,
  iconSize: components.secondaryTab.iconSize,
};

/** Slider (MW md-comp-slider). */
const mdCompSlider: MdCompSlider = {
  trackHeight: components.slider.trackHeight,
  trackShape: components.slider.trackShape,
  handleWidth: components.slider.handleWidth,
  handleHeight: components.slider.handleHeight,
  stateLayerSize: components.slider.stateLayerSize,
};

/** Switch (MW md-comp-switch). */
const mdCompSwitch: MdCompSwitch = {
  trackWidth: components.switch.trackWidth,
  trackHeight: components.switch.trackHeight,
  handleWidth: components.switch.handleWidth,
  handleHeight: components.switch.handleHeight,
  touchTargetSize: components.switch.touchTargetSize,
  stateLayerShape: borderRadius.full,
};

/** Linear progress (MW md-comp-linear-progress). */
const mdCompLinearProgress: MdCompLinearProgress = {
  trackHeight: components.linearProgress.trackHeight,
  trackShape: components.linearProgress.trackShape,
};

/** Menu (MW md-comp-menu). */
const mdCompMenu: MdCompMenu = {
  containerShape: components.menu.containerShape,
  minWidth: components.menu.minWidth,
};

/** Menu item (MW md-comp-menu-item). */
const mdCompMenuItem: MdCompMenuItem = {
  minHeight: components.menuItem.minHeight,
  leadingSpace: components.menuItem.leadingSpace,
  trailingSpace: components.menuItem.trailingSpace,
};

/** Navigation drawer (MW md-comp-navigation-drawer). */
const mdCompNavigationDrawer: MdCompNavigationDrawer = {
  containerWidth: components.navigationDrawer.containerWidth,
  scrimOpacity: components.navigationDrawer.scrimOpacity,
};

/** Generic item (MW md-comp-item). */
const mdCompItem: MdCompItem = {
  minHeight: components.item.minHeight,
  leadingSpace: components.item.leadingSpace,
  trailingSpace: components.item.trailingSpace,
};

/** Filter / suggestion / input chip use same base layout. */
const mdCompFilterChip = buildMdCompChipBase();
const mdCompSuggestionChip = buildMdCompChipBase();
const mdCompInputChip = buildMdCompChipBase();

/** Build comp tokens; card, list selected, and nav-bar active indicator colors are scheme-dependent. */
function getMdCompTokens(scheme: ColorScheme = "light"): MdCompTokens {
  const containerColor = getThemeColors(scheme).surfaceContainerHighest;
  return {
    list: buildMdCompList(scheme),
    button: mdCompButton,
    card: buildMdCompCard(containerColor),
    navigationBar: buildMdCompNavigationBar(scheme),
    dialog: mdCompDialog,
    iconButton: mdCompIconButton,
    divider: mdCompDivider,
    badge: mdCompBadge,
    fab: mdCompFab,
    assistChip: mdCompAssistChip,
    filterChip: mdCompFilterChip,
    suggestionChip: mdCompSuggestionChip,
    inputChip: mdCompInputChip,
    checkbox: mdCompCheckbox,
    circularProgress: mdCompCircularProgress,
    elevation: mdCompElevation,
    fabBranded: mdCompFabBranded,
    filledField: mdCompFilledField,
    filledIconButton: mdCompFilledIconButton,
    filledSelect: mdCompFilledSelect,
    filledTextField: mdCompFilledTextField,
    filledTonalIconButton: mdCompFilledTonalIconButton,
    focusRing: mdCompFocusRing,
    fullScreenDialog: mdCompFullScreenDialog,
    icon: mdCompIcon,
    outlinedField: mdCompOutlinedField,
    outlinedIconButton: mdCompOutlinedIconButton,
    outlinedSegmentedButton: mdCompOutlinedSegmentedButton,
    outlinedSelect: mdCompOutlinedSelect,
    outlinedTextField: mdCompOutlinedTextField,
    primaryTab: mdCompPrimaryTab,
    radio: mdCompRadio,
    ripple: buildMdCompRipple(),
    secondaryTab: mdCompSecondaryTab,
    slider: mdCompSlider,
    switch: mdCompSwitch,
    linearProgress: mdCompLinearProgress,
    menu: mdCompMenu,
    menuItem: mdCompMenuItem,
    navigationDrawer: mdCompNavigationDrawer,
    item: mdCompItem,
    toolbar: buildMdCompToolbar(scheme),
  };
}

// ======================================================
// PUBLIC API
// ======================================================

/**
 * Returns the full M3 system token set for the given color scheme.
 * Use this when you need scheme-aware colors (e.g. in components that respect light/dark).
 */
const mdSysLayout: MdSysLayout = {
  windowSizeClassBreakpoints,
  computeWindowSizeClass,
};

export function getMdSysTokens(scheme: ColorScheme = "light"): MdSysTokens {
  const color = getThemeColors(scheme);
  return {
    color,
    typescale: mdSysTypescale,
    typescaleEmphasized: mdSysTypescaleEmphasized,
    shape: mdSysShape,
    motion: mdSysMotion,
    spacing: mdSysSpacing,
    elevation,
    layout: mdSysLayout,
  };
}

/** Full M3 token set: sys (scheme-dependent) + comp (component tokens). */
export interface MdTokens {
  sys: MdSysTokens;
  comp: MdCompTokens;
}

/**
 * Returns full M3 tokens (sys + comp) for the given color scheme.
 * Comp card container color (md.comp.card.filled.container.color) is scheme-aware.
 */
export function getMdTokens(scheme: ColorScheme = "light"): MdTokens {
  return {
    sys: getMdSysTokens(scheme),
    comp: getMdCompTokens(scheme),
  };
}

/**
 * M3 design tokens for the default (light) scheme.
 * - md.sys.* – system tokens (use getMdTokens(scheme) for dark)
 * - md.comp.* – component tokens (e.g. md.comp.card.filled.container.color for card background)
 */
export const md: MdTokens = {
  sys: getMdSysTokens("light"),
  comp: getMdCompTokens("light"),
};

/**
 * M3 filter chip styles aligned with Material Web chips (flat/outlined variant).
 * Uses md.comp.filter-chip.flat.selected.outline.width (0 when selected) so the border is removed when selected.
 * Uses md.comp.filter-chip.with-leading-icon.selected.leading-icon.color (on-secondary-container) for the icon when selected.
 * Use with React Native Paper Chip: pass containerStyle, textStyle, selectedColor, and set showSelectedOverlay={false}
 * so the chip uses these colors instead of Paper's default mix.
 * @see https://github.com/material-components/material-web/tree/main/chips
 */
export function getFilterChipStyles(
  theme: { colors: { outline: string; secondaryContainer: string; onSecondaryContainer: string } },
  selected: boolean,
): {
  containerStyle: {
    borderRadius: number;
    borderColor: string;
    borderWidth: number;
    backgroundColor?: string;
  };
  textStyle: { color: string } | undefined;
  /** md.comp.filter-chip.with-leading-icon.selected.leading-icon.color; pass to Chip selectedColor so leading/check icon uses it when selected. */
  selectedColor: string | undefined;
} {
  const comp = md.comp.filterChip;
  const colors = theme.colors;
  const borderWidth = selected ? comp.selectedOutlineWidth : comp.outlineWidth;
  return {
    containerStyle: {
      borderRadius: comp.containerShape,
      borderColor: colors.outline,
      borderWidth,
      ...(selected && { backgroundColor: colors.secondaryContainer }),
    },
    textStyle: selected ? { color: colors.onSecondaryContainer } : undefined,
    selectedColor: selected ? colors.onSecondaryContainer : undefined,
  };
}

/** Theme shape needed for flat chip styles (assist, suggestion, input). */
type FlatChipTheme = {
  colors: { surfaceContainer: string; onSurfaceVariant: string; outline?: string };
};

/**
 * M3 assist chip styles: flat container, surface container background, on-surface-variant label.
 * Use with React Native Paper Chip in mode="flat", showSelectedOverlay={false}.
 * @see https://m3.material.io/components/chips/specs
 */
export function getAssistChipStyles(theme: FlatChipTheme): {
  containerStyle: { borderRadius: number; backgroundColor: string };
  textStyle: { color: string };
} {
  const comp = md.comp.assistChip;
  const colors = theme.colors;
  return {
    containerStyle: {
      borderRadius: comp.containerShape,
      backgroundColor: colors.surfaceContainer,
    },
    textStyle: { color: colors.onSurfaceVariant },
  };
}

/**
 * M3 suggestion chip styles: flat, same as assist (surface container, on-surface-variant).
 * Use with React Native Paper Chip in mode="flat", showSelectedOverlay={false}.
 * @see https://m3.material.io/components/chips/specs
 */
export function getSuggestionChipStyles(theme: FlatChipTheme): {
  containerStyle: { borderRadius: number; backgroundColor: string };
  textStyle: { color: string };
} {
  return getAssistChipStyles(theme);
}

/**
 * M3 input chip styles: flat container with optional outline; surface container, on-surface-variant.
 * Use with React Native Paper Chip in mode="flat" (or "outlined"), and onClose for the trailing remove icon.
 * @see https://m3.material.io/components/chips/specs
 */
export function getInputChipStyles(
  theme: FlatChipTheme,
  options?: { outlined?: boolean },
): {
  containerStyle: { borderRadius: number; backgroundColor: string; borderWidth?: number; borderColor?: string };
  textStyle: { color: string };
} {
  const base = getAssistChipStyles(theme);
  if (options?.outlined && theme.colors.outline) {
    return {
      containerStyle: {
        ...base.containerStyle,
        borderWidth: md.comp.filterChip.outlineWidth,
        borderColor: theme.colors.outline,
      },
      textStyle: base.textStyle,
    };
  }
  return base;
}

export default md;
