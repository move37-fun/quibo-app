/**
 * useCardStates Hook
 * 
 * Custom hook for managing Material Design card interaction states (hovered, focused,
 * pressed, dragged, disabled). Provides state management and styling utilities for
 * cards that need to respond to user interactions.
 * 
 * Features:
 * - Tracks card state (default, hovered, focused, pressed, dragged, disabled)
 * - Provides style functions for state-based styling
 * - Generates overlay styles for Material Design state layers
 * - Handles both web (mouse) and mobile (touch) interactions
 * 
 * @param options.disabled - Whether the card is disabled
 * @returns Object containing state, style, pressable props, web props, and style functions
 */
import { useCallback, useRef, useState } from 'react';
import { ViewStyle } from 'react-native';
import { opacity, withOpacity } from '../constants/theme';
import { useTheme } from '../contexts/ThemeContext';

export type CardState = 'default' | 'hovered' | 'focused' | 'pressed' | 'dragged' | 'disabled';

interface UseCardStatesOptions {
  disabled?: boolean;
}

interface UseCardStatesReturn {
  state: CardState;
  style: ViewStyle;
  pressableProps: {
    disabled?: boolean;
    onPressIn: () => void;
    onPressOut: () => void;
    onHoverIn?: () => void;
    onHoverOut?: () => void;
    onFocus?: () => void;
    onBlur?: () => void;
  };
  webProps?: {
    onMouseDown: () => void;
    onMouseUp: () => void;
    onMouseLeave: () => void;
    onMouseEnter?: () => void;
  };
  getStateStyle: (baseStyle?: ViewStyle) => ViewStyle;
  getOverlayStyle: () => ViewStyle;
}

/**
 * Hook for managing Material Design card states
 * Handles hovered, focused, pressed, dragged, and disabled states
 */
export function useCardStates({ disabled = false }: UseCardStatesOptions = {}): UseCardStatesReturn {
  const { themeColors } = useTheme();
  const [state, setState] = useState<CardState>(disabled ? 'disabled' : 'default');
  const isPressedRef = useRef(false);
  const isHoveredRef = useRef(false);

  const handlePressIn = useCallback(() => {
    if (!disabled) {
      isPressedRef.current = true;
      setState('pressed');
    }
  }, [disabled]);

  const handlePressOut = useCallback(() => {
    if (!disabled) {
      isPressedRef.current = false;
      // Return to hovered state if the pointer is still over the card
      setState(isHoveredRef.current ? 'hovered' : 'default');
    }
  }, [disabled]);

  const handleHoverIn = useCallback(() => {
    if (!disabled && !isPressedRef.current) {
      isHoveredRef.current = true;
      // Only set hovered if not currently pressed
      setState('hovered');
    }
  }, [disabled]);

  const handleHoverOut = useCallback(() => {
    if (!disabled) {
      isHoveredRef.current = false;
      // If we leave while pressed, reset pressed state
      if (isPressedRef.current) {
        isPressedRef.current = false;
        setState('default');
      } else if (state === 'hovered') {
        // Only clear hover if not pressed
        setState('default');
      }
    }
  }, [disabled, state]);

  // Web-specific handlers for mouse events
  const handleMouseDown = useCallback(() => {
    handlePressIn();
  }, [handlePressIn]);

  const handleMouseUp = useCallback(() => {
    handlePressOut();
  }, [handlePressOut]);

  const handleMouseLeave = useCallback(() => {
    // If mouse leaves while pressed, reset pressed state
    if (isPressedRef.current) {
      isPressedRef.current = false;
      setState('default');
    }
    // Also handle normal hover out
    handleHoverOut();
  }, [handleHoverOut]);

  const handleFocus = useCallback(() => {
    if (!disabled) {
      setState('focused');
    }
  }, [disabled]);

  const handleBlur = useCallback(() => {
    if (!disabled) {
      setState('default');
    }
  }, [disabled]);

  const getStateStyle = useCallback((baseStyle?: ViewStyle): ViewStyle => {
    const stateStyle: ViewStyle = { ...baseStyle };

    // Only apply opacity for disabled state
    if (state === 'disabled') {
      stateStyle.opacity = opacity.disabled;
    }

    return stateStyle;
  }, [state]);

  // Get overlay color for state layers (Material Design 3)
  const getOverlayStyle = useCallback((): ViewStyle => {
    switch (state) {
      case 'hovered':
        // Material Design: hover state uses onSurface with 8% opacity overlay
        return { backgroundColor: withOpacity(themeColors.onSurface, opacity.hover) };
      case 'focused':
        // Material Design: focus state uses onSurface with 12% opacity overlay
        return { backgroundColor: withOpacity(themeColors.onSurface, opacity.focus) };
      case 'pressed':
        // Material Design: pressed state uses onSurface with 12% opacity overlay
        return { backgroundColor: withOpacity(themeColors.onSurface, opacity.pressed) };
      case 'dragged':
        // Material Design: dragged state uses onSurface with 16% opacity overlay
        return { backgroundColor: withOpacity(themeColors.onSurface, opacity.dragged) };
      default:
        return {};
    }
  }, [state, themeColors.onSurface]);

  const style = getStateStyle();

  return {
    state,
    style,
    pressableProps: {
      disabled,
      onPressIn: handlePressIn,
      onPressOut: handlePressOut,
      onHoverIn: handleHoverIn,
      onHoverOut: handleHoverOut,
      onFocus: handleFocus,
      onBlur: handleBlur,
    },
    webProps: {
      onMouseDown: handleMouseDown,
      onMouseUp: handleMouseUp,
      onMouseLeave: handleMouseLeave,
      onMouseEnter: handleHoverIn,
    },
    getStateStyle,
    getOverlayStyle,
  };
}

