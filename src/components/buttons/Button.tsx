/**
 * Button — M3-aligned default and variant buttons.
 *
 * Wraps React Native Paper Button and maps our variant prop to Paper's mode.
 * Shape and height come from Paper's theme (roundness, internal label margins)
 * so buttons stay consistent with Material Design (rounded corners, 40dp height).
 *
 * M3 specs: https://m3.material.io/components/buttons/specs
 * Variants: filled (primary CTA), filledTonal (secondary), outlined, text, elevated.
 */

import React from "react";
import type { StyleProp, ViewStyle } from "react-native";
import type { ButtonProps as PaperButtonProps } from "react-native-paper";
import { Button as PaperButton } from "react-native-paper";

/** M3 button variant; "filled" is the default (primary) button. */
export type ButtonVariant =
  | "filled"
  | "filledTonal"
  | "outlined"
  | "text"
  | "elevated";

const VARIANT_TO_PAPER_MODE: Record<ButtonVariant, PaperButtonProps["mode"]> = {
  filled: "contained",
  filledTonal: "contained-tonal",
  outlined: "outlined",
  text: "text",
  elevated: "elevated",
};

export type ButtonProps = Omit<PaperButtonProps, "mode"> & {
  /** M3 variant. Default: filled (primary CTA). */
  variant?: ButtonVariant;
  /** Optional container style; merged after variant (do not set borderRadius/padding unless needed — Paper uses theme roundness and label margins). */
  style?: StyleProp<ViewStyle>;
};

/**
 * Default button component: maps variant to Paper mode. Uses Paper's theme
 * roundness and label margins for height and shape (M3-compliant).
 */
export function Button({ variant = "filled", style, ...rest }: ButtonProps) {
  return (
    <PaperButton
      mode={VARIANT_TO_PAPER_MODE[variant]}
      style={style}
      {...rest}
    />
  );
}
