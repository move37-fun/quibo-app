/**
 * List – Material Design 3 list components
 *
 * Reusable wrappers around React Native Paper List that apply M3 list specs
 * (padding, min heights, segmented containers, accordions) so lists are
 * consistent app-wide. Use List.Card, List.Item, etc. for settings,
 * help, preferences, and search results.
 *
 * Ref: https://m3.material.io/components/lists/specs
 */

import React, { useEffect } from "react";
import {
    StyleProp,
    StyleSheet,
    TextStyle,
    View,
    ViewStyle,
} from "react-native";
import {
    List as PaperList,
    type ListAccordionGroupProps as PaperListAccordionGroupProps,
    type ListAccordionProps as PaperListAccordionProps,
    type ListItemProps as PaperListItemProps,
    type ListSectionProps as PaperListSectionProps,
    useTheme,
} from "react-native-paper";
import Animated, {
    Easing,
    interpolate,
    interpolateColor,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";
import { components, layout } from "../../constants/design";
import { withOpacity } from "../../constants/theme";
import { getMdTokens, md } from "../../constants/tokens";

const {
  listContainerSegmented,
  listContainerStandard,
  listAccordion,
  listSubheader,
  listItem,
} = components;

// ---------------------------------------------------------------------------
// List.Card – Container for a group of items (standard or segmented per M3)
// ---------------------------------------------------------------------------

export type ListCardVariant = "standard" | "segmented";

export interface ListCardProps {
  children: React.ReactNode;
  /** M3 list style: "segmented" (rounded corners) or "standard" (square corners). Default "segmented". */
  variant?: ListCardVariant;
  style?: StyleProp<ViewStyle>;
}

/** Wrapper for list groups; use variant="segmented" for rounded corners, "standard" for square. */
export function ListCard({
  children,
  variant = "segmented",
  style,
}: ListCardProps) {
  const containerStyle =
    variant === "standard" ? listContainerStandard : listContainerSegmented;
  return <View style={[containerStyle, style]}>{children}</View>;
}

// ---------------------------------------------------------------------------
// List.Group – First/last item rounded corners per M3 segmented list
// ---------------------------------------------------------------------------

export interface ListGroupProps {
  children: React.ReactNode;
  /** Outer list container radius (first item top, last item bottom). Default md.sys.shape.corner.large (16dp). */
  containerRadius?: number;
  /** Inner radius on every list item (all four corners of each segment). Default md.sys.shape.corner.extraSmall (4dp). */
  itemRadius?: number;
  /** Background color for each segment (gap stays transparent). Defaults to md.sys.color.surface per M3 list guidelines. */
  itemBackgroundColor?: string;
  /** When provided, segments at selected indices use M3 selected container (secondary-container, expressive shape) so the segment wrapper matches the selected list item. */
  getItemSelected?: (index: number) => boolean;
}

/** Duration for selected-state transition (md.sys.motion.duration.medium2). */
const SELECTED_ANIMATION_DURATION = md.sys.motion.duration.medium2;

/** Animated segment wrapper: smooth transition between unselected and selected background/radius. */
function ListGroupSegment({
  child,
  isSelected,
  defaultSegmentBg,
  selectedColor,
  selectedShape,
  containerRadius,
  itemRadius,
  isFirst,
  isLast,
  isOnly,
  marginBottom,
}: {
  child: React.ReactNode;
  isSelected: boolean;
  defaultSegmentBg: string;
  selectedColor: string;
  selectedShape: number;
  containerRadius: number;
  itemRadius: number;
  isFirst: boolean;
  isLast: boolean;
  isOnly: boolean;
  marginBottom: number;
}) {
  const progress = useSharedValue(isSelected ? 1 : 0);

  useEffect(() => {
    progress.value = withTiming(isSelected ? 1 : 0, {
      duration: SELECTED_ANIMATION_DURATION,
      easing: Easing.bezier(...md.sys.motion.easing.emphasizedDecelerate),
    });
  }, [isSelected, progress]);

  const unselectedTopL = isOnly || isFirst ? containerRadius : itemRadius;
  const unselectedTopR = isOnly || isFirst ? containerRadius : itemRadius;
  const unselectedBottomL = isOnly || isLast ? containerRadius : itemRadius;
  const unselectedBottomR = isOnly || isLast ? containerRadius : itemRadius;

  const animatedStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      progress.value,
      [0, 1],
      [defaultSegmentBg, selectedColor],
    ),
    borderTopLeftRadius: interpolate(
      progress.value,
      [0, 1],
      [unselectedTopL, selectedShape],
    ),
    borderTopRightRadius: interpolate(
      progress.value,
      [0, 1],
      [unselectedTopR, selectedShape],
    ),
    borderBottomLeftRadius: interpolate(
      progress.value,
      [0, 1],
      [unselectedBottomL, selectedShape],
    ),
    borderBottomRightRadius: interpolate(
      progress.value,
      [0, 1],
      [unselectedBottomR, selectedShape],
    ),
  }));

  return (
    <Animated.View
      style={[{ overflow: "hidden", marginBottom }, animatedStyle]}
    >
      {child}
    </Animated.View>
  );
}

/** Segmented list: container uses containerRadius (16dp) on top of first and bottom of last; each item has itemRadius (4dp) on all corners. When getItemSelected(index) is true, that segment uses selected container color and expressive shape (large radius) with a smooth transition. */
export function ListGroup({
  children,
  containerRadius = md.sys.shape.corner.large,
  itemRadius = md.sys.shape.corner.extraSmall,
  itemBackgroundColor,
  getItemSelected,
}: ListGroupProps) {
  const theme = useTheme();
  const items = React.Children.toArray(children);
  const count = items.length;
  const defaultSegmentBg = itemBackgroundColor ?? theme.colors.surface;

  const selectedTokens = getItemSelected
    ? getMdTokens(theme.dark ? "dark" : "light").comp.list.listItem.selected
    : null;
  const selectedColor = selectedTokens?.container.color ?? defaultSegmentBg;
  const selectedShape =
    selectedTokens?.container.expressive.shape ?? containerRadius;

  return (
    <>
      {items.map((child, index) => {
        const isFirst = index === 0;
        const isLast = index === count - 1;
        const isOnly = count === 1;
        const isSelected = Boolean(getItemSelected?.(index) && selectedTokens);
        const marginBottom = isLast ? 0 : layout.listSegmentGap;

        return (
          <ListGroupSegment
            key={index}
            child={child}
            isSelected={isSelected}
            defaultSegmentBg={defaultSegmentBg}
            selectedColor={selectedColor}
            selectedShape={selectedShape}
            containerRadius={containerRadius}
            itemRadius={itemRadius}
            isFirst={isFirst}
            isLast={isLast}
            isOnly={isOnly}
            marginBottom={marginBottom}
          />
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------------------
// List.Item – List item with M3 padding and min height by line count
// ---------------------------------------------------------------------------

export type ListItemLines = 1 | 2 | 3;

export interface ListItemProps extends PaperListItemProps {
  /** Number of lines (1/2/3) for M3 container height: one-line 56dp, two-line 72dp, three-line 88dp. Default 1; use 2 if description. */
  lines?: ListItemLines;
  /** When true, applies M3 selected state: secondary-container background, on-secondary-container text/icons, expressive shape (md.sys.shape.corner.large). */
  selected?: boolean;
}

/** List item with M3 padding and min height (one-line: 56dp; two/three-line per spec). One-line: title 1 line, no supporting text. Two-line: title 1, supporting 1. Three-line: title 1, supporting 2. Use `left` for leading icon, `right` for trailing icon or text. Ripple on press (theme-aware). When `selected`, applies M3 selected state (secondary-container, on-secondary-container, expressive shape). */
export function ListItem({
  lines = 1,
  selected = false,
  style,
  containerStyle,
  contentStyle: contentStyleProp,
  titleStyle: titleStyleProp,
  descriptionStyle: descriptionStyleProp,
  rippleColor: rippleColorProp,
  borderless,
  left,
  right,
  titleNumberOfLines: titleNumberOfLinesProp,
  descriptionNumberOfLines: descriptionNumberOfLinesProp,
  description,
  ...rest
}: ListItemProps) {
  const theme = useTheme();
  const lineStyle =
    lines === 3
      ? listItem.threeLines
      : lines === 2
        ? listItem.twoLines
        : listItem.settingsRow;

  // M3: one-line = title 1, no supporting text; two-line = title 1 + supporting 1; three-line = title 1 + supporting 2.
  // Single-line description: force ellipsis when truncated for uniform list item height (place/stops).
  const titleNumberOfLines = titleNumberOfLinesProp ?? 1;
  const descriptionNumberOfLines =
    descriptionNumberOfLinesProp ?? (lines === 3 ? 2 : 1);
  const supportingText = lines === 1 ? undefined : description;
  const descriptionEllipsizeMode =
    descriptionNumberOfLines === 1 ? "tail" : undefined;

  // Pressed state layer: md.comp.list.list-item.pressed.state-layer (color = on-surface, opacity from token)
  // Resolve M3 selected tokens when selected (scheme-dependent colors and shape).
  const tokens = selected ? getMdTokens(theme.dark ? "dark" : "light") : null;
  const selectedTokens = tokens?.comp?.list?.listItem?.selected;

  const rippleColor =
    rippleColorProp ??
    withOpacity(
      theme.colors.onSurface,
      md.comp.list.listItem.pressed.stateLayerOpacity,
    );

  // Selected state: full list item container (background + expressive shape) per M3 specs — applied to outer style so it fills same height/width as the list row, not just the content.
  const selectedOuterStyle: ViewStyle | null =
    selected && selectedTokens
      ? {
          backgroundColor: selectedTokens.container.color,
          borderRadius: selectedTokens.container.expressive.shape,
        }
      : null;
  const selectedTitleStyle: TextStyle | null =
    selected && selectedTokens
      ? { color: selectedTokens.labelText.color }
      : null;
  const selectedDescriptionStyle: TextStyle | null =
    selected && selectedTokens
      ? { color: selectedTokens.supportingText.color }
      : null;

  // M3: trailing element (icon/chevron) is always vertically centered in the row.
  // Wrapper stretches to row height then centers content; overrides Paper's alignToTop for multi-line.
  // When selected, wrap left/right so leading and trailing icons use on-secondary-container (M3 selected icon color).
  const wrappedLeft =
    left && selected && selectedTokens
      ? (props: Parameters<NonNullable<ListItemProps["left"]>>[0]) =>
          left({ ...props, color: selectedTokens.leadingIcon.color })
      : left;
  const wrappedRight =
    right &&
    ((props: Parameters<NonNullable<ListItemProps["right"]>>[0]) => {
      const resolvedProps =
        selected && selectedTokens
          ? { ...props, color: selectedTokens.trailingIcon.color }
          : props;
      return (
        <View
          style={[
            resolvedProps.style,
            styles.trailingWrapper,
            { pointerEvents: "box-none" },
          ]}
        >
          {right(resolvedProps)}
        </View>
      );
    });

  return (
    <PaperList.Item
      style={[lineStyle, selectedOuterStyle, style]}
      contentStyle={[listItem.contentStyle, contentStyleProp]}
      containerStyle={[listItem.settingsRowContainer, containerStyle]}
      titleStyle={[titleStyleProp, selectedTitleStyle]}
      description={supportingText}
      descriptionStyle={[descriptionStyleProp, selectedDescriptionStyle]}
      titleNumberOfLines={titleNumberOfLines}
      descriptionNumberOfLines={descriptionNumberOfLines}
      descriptionEllipsizeMode={descriptionEllipsizeMode}
      rippleColor={rippleColor}
      borderless={borderless ?? false}
      left={wrappedLeft}
      right={wrappedRight}
      {...rest}
    />
  );
}

// ---------------------------------------------------------------------------
// List.Accordion – Accordion with transparent background for use inside Card
// ---------------------------------------------------------------------------

export type ListAccordionProps = PaperListAccordionProps;

/** Accordion styled for M3; use inside List.Card for surface color. */
export function ListAccordion({ style, ...rest }: ListAccordionProps) {
  return <PaperList.Accordion style={[listAccordion, style]} {...rest} />;
}

// ---------------------------------------------------------------------------
// List.AccordionGroup – Pass-through with same API
// ---------------------------------------------------------------------------

export type ListAccordionGroupProps = PaperListAccordionGroupProps;

/** Group for accordions; only one expanded at a time when using expandedId. */
export function ListAccordionGroup(props: ListAccordionGroupProps) {
  return <PaperList.AccordionGroup {...props} />;
}

// ---------------------------------------------------------------------------
// List.Section – Section wrapper
// ---------------------------------------------------------------------------

export type ListSectionProps = PaperListSectionProps;

export function ListSection({ style, ...rest }: ListSectionProps) {
  return <PaperList.Section style={style} {...rest} />;
}

// ---------------------------------------------------------------------------
// List.Subheader – Section header with M3 padding
// ---------------------------------------------------------------------------

export interface ListSubheaderProps {
  children: React.ReactNode;
  /** Passed to the underlying Text; can include color, font, etc. */
  style?: StyleProp<TextStyle>;
}

/** Subheader with M3 horizontal and vertical padding. */
export function ListSubheader({ children, style }: ListSubheaderProps) {
  return (
    <PaperList.Subheader style={[styles.subheader, listSubheader, style]}>
      {children}
    </PaperList.Subheader>
  );
}

const styles = StyleSheet.create({
  subheader: {},
  /** Wraps trailing slot so it stays vertically centered per M3 list specs (overrides Paper's alignToTop for multi-line). */
  trailingWrapper: {
    alignSelf: "stretch",
    justifyContent: "center",
  },
});

// ---------------------------------------------------------------------------
// List.Icon – Pass-through so callers can use List.Icon for consistency
// ---------------------------------------------------------------------------

export const ListIcon = PaperList.Icon;

// ---------------------------------------------------------------------------
// Namespace export: List.Card, List.Item, etc.
// ---------------------------------------------------------------------------

export const List = {
  Card: ListCard,
  Group: ListGroup,
  Item: ListItem,
  Accordion: ListAccordion,
  AccordionGroup: ListAccordionGroup,
  Section: ListSection,
  Subheader: ListSubheader,
  Icon: ListIcon,
};
