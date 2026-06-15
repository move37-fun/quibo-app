/**
 * Carousel
 *
 * Horizontal scrollable image gallery with:
 * - Paging (one slide per view) and optional dot indicator (max 3 visible; sliding strip when >3 slides).
 * - Optional onTap: tap vs scroll are distinguished so tap opens detail while scroll changes slide;
 *   small drags below tapScrollThresholdPx are treated as tap.
 * - Optional fullScreen: overlay viewer with app bar, slide-up on open and slide-down on close.
 *
 * Supports initialIndex (e.g. after closing full-screen), galleryId for stable image recycling,
 * and ref.scrollToIndex for programmatic navigation.
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, {
    useCallback,
    useEffect,
    useImperativeHandle,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import {
    Animated,
    LayoutChangeEvent,
    NativeScrollEvent,
    NativeSyntheticEvent,
    Platform,
    ScrollView,
    StyleSheet,
    useWindowDimensions,
    View,
} from "react-native";
import {
    NativeViewGestureHandler,
    State,
    TapGestureHandler,
} from "react-native-gesture-handler";
import { Appbar, useTheme } from "react-native-paper";
import {
    SafeAreaView,
    useSafeAreaInsets,
} from "react-native-safe-area-context";
import {
    borderRadius,
    duration,
    getMotionEasing,
    iconSize,
    layout,
    spacing,
} from "../../constants/design";
import { withOpacity } from "../../constants/theme";
import { useAnimatedValue } from "../../hooks/useAnimatedValue";
import { useTranslation } from "../../hooks/useTranslation";
import { AppBar } from "../app_bars";

// Full-screen overlay (matches layout.appBarHeight)
const FULLSCREEN_APPBAR_HEIGHT = layout.appBarHeight;
/** Max horizontal/vertical movement (px) to still count as a tap instead of scroll; kept as px for gesture threshold. */
const TAP_SCROLL_THRESHOLD_PX = 15;

// Dot indicator layout (step = M3 medium corner; active dot = 8dp per spacing.sm)
const INDICATOR_DOT_STEP = borderRadius.md;
const INDICATOR_DOT_SIZE = 6;
const INDICATOR_DOT_ACTIVE_SIZE = spacing.sm;
/** When slide count exceeds this, indicator shows a sliding strip of dots instead of all dots. */
const INDICATOR_VISIBLE_DOTS_MAX = 3;

interface CarouselProps {
  urls: string[];
  /** Height of the carousel (ignored when fullScreen). */
  height?: number;
  /** Optional fixed width (e.g. screen width). If not set, uses onLayout. */
  width?: number;
  showDots?: boolean;
  style?: object;
  contentContainerStyle?: object;
  /** Called when first image loads (e.g. for skeleton hide) */
  onFirstImageLoad?: () => void;
  /** Stable id for this gallery (e.g. guideId) so recyclingKey is unique per guide and images don't show stale content. */
  galleryId?: string;
  /** When set, tap on gallery fires this with current slide index. Small drag (< tapScrollThresholdPx) also fires onTap. */
  onTap?: (index: number) => void;
  /** When true, onTap will not fire (e.g. card disabled). */
  disabled?: boolean;
  /** Max movement (px) to treat scroll-end as tap (default 15). */
  tapScrollThresholdPx?: number;
  /** Called when scroll ends (momentum or drag). Use to debounce content-area press (e.g. ignore press for 400ms after). */
  onScrollEnd?: () => void;
  /** Called when the current slide index changes (e.g. after scroll). */
  onIndexChange?: (index: number) => void;
  /** Initial slide index (e.g. when remounting after closing a full-screen viewer). Avoids flashing to 0 then back. */
  initialIndex?: number;
  /** Accessibility label for the gallery (e.g. "Gallery, slide 1 of 3"). */
  accessibilityLabel?: string;
  /** When true, carousel is a full-screen overlay with app bar and close; requires onClose. Image fit is "contain". */
  fullScreen?: boolean;
  /** Required when fullScreen. Called when user closes the full-screen viewer. */
  onClose?: () => void;
  /** Optional ids for slide keys when fullScreen (e.g. photo ids). When omitted, uses galleryId-index. */
  photoIds?: string[];
  /** Duration (ms) for expo-image load transition. Set to 0 to disable (e.g. when switching list/gallery view). Default 200. */
  imageTransition?: number;
}

/** Ref methods for programmatic control (e.g. scroll to a given slide). */
export interface CarouselRef {
  scrollToIndex(index: number): void;
}

export const Carousel = React.forwardRef<CarouselRef | null, CarouselProps>(
  function Carousel(
    {
      urls,
      height,
      width: widthProp,
      showDots = true,
      style,
      contentContainerStyle,
      onFirstImageLoad,
      galleryId,
      onTap,
      disabled = false,
      tapScrollThresholdPx = TAP_SCROLL_THRESHOLD_PX,
      onScrollEnd,
      onIndexChange,
      initialIndex,
      accessibilityLabel,
      fullScreen = false,
      onClose,
      photoIds,
      imageTransition = 200,
    },
    ref,
  ) {
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    const { translations } = useTranslation();
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();

    // Animation for full-screen enter/exit (translateY from bottom).
    const slideAnim = useAnimatedValue(fullScreen ? windowHeight : 0);
    const [layoutWidth, setLayoutWidth] = useState(0);
    const initialIndexClamped = Math.min(
      Math.max(0, initialIndex ?? 0),
      Math.max(0, urls.length - 1),
    );
    const [currentIndex, setCurrentIndex] = useState(initialIndexClamped);
    /** Indices of slides that failed to load (show placeholder). */
    const [failedIndices, setFailedIndices] = useState<Set<number>>(
      () => new Set(),
    );
    /** Synced with scroll offset for indicator interpolation. */
    const scrollXAnimated = useAnimatedValue(0);
    const scrollViewRef = useRef<ScrollView>(null);
    const scrollHandlerRef = useRef<React.ComponentRef<
      typeof NativeViewGestureHandler
    > | null>(null);
    /** Used to distinguish tap from scroll: movement from this start is compared to threshold. */
    const scrollStartXRef = useRef(0);
    const currentIndexRef = useRef(initialIndexClamped);
    const appliedInitialIndexRef = useRef(false);
    /** True once we've scrolled to initialIndex (or index was 0); used to hide carousel until then to avoid flash. */
    const [initialScrollApplied, setInitialScrollApplied] = useState(
      initialIndexClamped <= 0,
    );

    const effectiveWidth = fullScreen
      ? windowWidth
      : (widthProp ?? layoutWidth) || windowWidth;
    const fullScreenContentHeight =
      windowHeight - FULLSCREEN_APPBAR_HEIGHT - insets.top;
    const effectiveHeight = fullScreen
      ? fullScreenContentHeight
      : (height ?? 0);
    /** Integer pixel width so paging snaps exactly (avoids slides stuck between positions). */
    const slideWidthPx = Math.round(effectiveWidth);

    useImperativeHandle(
      ref,
      () => ({
        scrollToIndex(index: number) {
          if (slideWidthPx <= 0) return;
          const idx = Math.max(0, Math.min(index, urls.length - 1));
          const x = idx * slideWidthPx;
          scrollXAnimated.setValue(x);
          setCurrentIndex(idx);
          scrollViewRef.current?.scrollTo({ x, y: 0, animated: false });
        },
      }),
      [slideWidthPx, urls.length, scrollXAnimated],
    );

    const totalSlides = urls.length;
    const hasMultiple = totalSlides > 1;
    const showIndicator = showDots && hasMultiple && slideWidthPx > 0;
    const stableKey = galleryId ?? urls[0] ?? "gallery";
    const slideKey = (i: number) => photoIds?.[i] ?? `${stableKey}-${i}`;

    /** Interpolation: scroll position -> indicator strip translateX (for >3 dots). */
    const indicatorVisibleDots = Math.min(
      INDICATOR_VISIBLE_DOTS_MAX,
      totalSlides,
    );
    const indicatorTranslateX = useMemo(() => {
      if (totalSlides < 2 || !slideWidthPx) {
        return scrollXAnimated.interpolate({
          inputRange: [0, 1],
          outputRange: [0, 0],
          extrapolate: "clamp",
        });
      }
      const inputRange: number[] = [];
      const outputRange: number[] = [];
      for (let i = 0; i < totalSlides; i++) {
        inputRange.push(i * slideWidthPx);
        const translateX =
          i <= 1
            ? 0
            : Math.max(
                -(i - 1) * INDICATOR_DOT_STEP,
                -(totalSlides - INDICATOR_VISIBLE_DOTS_MAX) *
                  INDICATOR_DOT_STEP,
              );
        outputRange.push(translateX);
      }
      return scrollXAnimated.interpolate({
        inputRange,
        outputRange,
        extrapolate: "clamp",
      });
    }, [totalSlides, slideWidthPx, scrollXAnimated]);

    // Full-screen: slide-up on mount (emphasized decelerate), slide-down on close (emphasized accelerate).
    useEffect(() => {
      if (!fullScreen) return;
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: duration.medium2,
        easing: getMotionEasing("emphasizedDecelerate"),
        useNativeDriver: true,
      }).start();
    }, [fullScreen, slideAnim]);

    const handleFullScreenClose = useCallback(() => {
      Animated.timing(slideAnim, {
        toValue: windowHeight,
        duration: duration.medium2,
        easing: getMotionEasing("emphasizedAccelerate"),
        useNativeDriver: true,
      }).start(() => onClose?.());
    }, [slideAnim, windowHeight, onClose]);

    // --- Initial scroll to initialIndex (avoids flash to slide 0 on remount; we scroll in layout and hide until done) ---
    useLayoutEffect(() => {
      if (
        appliedInitialIndexRef.current ||
        slideWidthPx <= 0 ||
        initialIndexClamped <= 0
      ) {
        if (initialIndexClamped <= 0) setInitialScrollApplied(true);
        return;
      }
      appliedInitialIndexRef.current = true;
      const x = initialIndexClamped * slideWidthPx;
      scrollXAnimated.setValue(x);
      setCurrentIndex(initialIndexClamped);
      currentIndexRef.current = initialIndexClamped;
      scrollViewRef.current?.scrollTo({ x, y: 0, animated: false });
      setInitialScrollApplied(true);
    }, [slideWidthPx, initialIndexClamped, scrollXAnimated]);

    /** Reset failed indices when gallery content changes (new guide or new URLs). */
    useEffect(() => {
      setFailedIndices(new Set());
    }, [stableKey, urls.length]);

    const onLayout = useCallback((e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      if (w > 0) setLayoutWidth(w);
    }, []);

    const onScroll = useCallback(
      (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        if (slideWidthPx <= 0) return;
        const x = e.nativeEvent.contentOffset.x;
        const index = Math.min(
          Math.max(0, Math.round(x / slideWidthPx)),
          totalSlides - 1,
        );
        currentIndexRef.current = index;
        setCurrentIndex(index);
        onIndexChange?.(index);
      },
      [slideWidthPx, totalSlides, onIndexChange],
    );

    const handleError = useCallback((index: number) => {
      setFailedIndices((prev) => new Set(prev).add(index));
    }, []);

    const handleTap = useCallback(() => {
      if (!disabled && onTap) onTap(currentIndexRef.current);
    }, [disabled, onTap]);

    /** Record scroll start so we can compare movement in scrollEndDrag for tap vs scroll. */
    const handleScrollBeginDrag = useCallback(
      (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        scrollStartXRef.current = e.nativeEvent.contentOffset.x;
      },
      [],
    );

    const handleMomentumScrollEnd = useCallback(() => {
      onScrollEnd?.();
    }, [onScrollEnd]);

    /** Fire onScrollEnd and, if movement was below threshold, treat as tap and call onTap. */
    const handleScrollEndDrag = useCallback(
      (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        onScrollEnd?.();
        if (!onTap || disabled) return;
        const { contentOffset, velocity } = e.nativeEvent;
        const x = contentOffset.x;
        const w = slideWidthPx || 1;
        const currentIdx = Math.min(
          Math.max(0, Math.round(x / w)),
          totalSlides - 1,
        );
        const velocityX = velocity?.x ?? 0;
        const atFirstAndDraggedRight = currentIdx === 0 && velocityX < 0;
        const atLastAndDraggedLeft =
          currentIdx === totalSlides - 1 && velocityX > 0;
        if (atFirstAndDraggedRight || atLastAndDraggedLeft) return;
        const moved = Math.abs(x - scrollStartXRef.current);
        if (moved < tapScrollThresholdPx) onTap(currentIdx);
      },
      [
        onTap,
        disabled,
        slideWidthPx,
        totalSlides,
        tapScrollThresholdPx,
        onScrollEnd,
      ],
    );

    const handleTapGestureState = useCallback(
      (e: { nativeEvent: { state: number } }) => {
        if (e.nativeEvent.state === State.ACTIVE) handleTap();
      },
      [handleTap],
    );

    // --- Render ---
    if (urls.length === 0) return null;
    if (!fullScreen && effectiveHeight <= 0) return null;

    /** Inner scrollable list; wrapped in TapGestureHandler when onTap is set. */
    const scrollView = (
      <NativeViewGestureHandler ref={scrollHandlerRef}>
        <Animated.ScrollView
          ref={scrollViewRef as React.Ref<ScrollView>}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          accessibilityLabel={
            accessibilityLabel ??
            (hasMultiple
              ? `Gallery, slide ${currentIndex + 1} of ${totalSlides}`
              : undefined)
          }
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { x: scrollXAnimated } } }],
            { useNativeDriver: true, listener: onScroll },
          )}
          onScrollBeginDrag={onTap ? handleScrollBeginDrag : undefined}
          onMomentumScrollEnd={
            onScrollEnd ? handleMomentumScrollEnd : undefined
          }
          onScrollEndDrag={
            onTap || onScrollEnd ? handleScrollEndDrag : undefined
          }
          scrollEventThrottle={16}
          decelerationRate="fast"
          bounces={true}
          disableIntervalMomentum={true}
          alwaysBounceHorizontal={true}
          nestedScrollEnabled={true}
          directionalLockEnabled={true}
          contentContainerStyle={[styles.content, contentContainerStyle]}
          style={styles.scroll}
          {...(Platform.OS === "android" && {
            overScrollMode: "always" as const,
          })}
        >
          {urls.map((uri, index) => {
            const failed = failedIndices.has(index);
            const isEmpty = !uri || uri === "";
            const showPlaceholder = failed || isEmpty;
            const imageFit = fullScreen ? "contain" : "cover";
            return (
              <View
                key={slideKey(index)}
                style={[
                  styles.slide,
                  {
                    width: slideWidthPx || undefined,
                    height: effectiveHeight,
                  },
                ]}
              >
                {showPlaceholder ? (
                  <View
                    style={[
                      styles.placeholder,
                      {
                        backgroundColor: fullScreen
                          ? theme.colors.scrim
                          : theme.colors.surfaceVariant,
                        height: effectiveHeight,
                      },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={isEmpty ? "image-outline" : "image-off-outline"}
                      size={iconSize.xl}
                      color={theme.colors.onSurface}
                    />
                  </View>
                ) : (
                  <Image
                    source={{ uri }}
                    style={styles.image}
                    contentFit={imageFit}
                    transition={imageTransition}
                    onLoad={index === 0 ? onFirstImageLoad : undefined}
                    onError={() => handleError(index)}
                    cachePolicy="memory-disk"
                    recyclingKey={`gallery-${stableKey}-${index}`}
                    placeholderContentFit={imageFit}
                  />
                )}
              </View>
            );
          })}
        </Animated.ScrollView>
      </NativeViewGestureHandler>
    );

    if (fullScreen) {
      // Full-screen overlay with app bar and slide animation
      return (
        <Animated.View
          style={[
            styles.fullScreenContainer,
            {
              backgroundColor: theme.colors.surface,
              transform: [{ translateY: slideAnim }],
            },
          ]}
        >
          <SafeAreaView
            style={styles.fullScreenSafeArea}
            edges={["left", "right"]}
          >
            <AppBar
              style={[
                styles.fullScreenAppbar,
                { backgroundColor: theme.colors.surface },
              ]}
            >
              <Appbar.Content
                title={`${currentIndex + 1} / ${totalSlides}`}
                titleStyle={styles.fullScreenAppbarTitle}
                color={theme.colors.onSurface}
              />
              <Appbar.Action
                icon="close"
                onPress={handleFullScreenClose}
                color={theme.colors.onSurface}
                accessibilityLabel={translations.common.closePhotoViewer}
              />
            </AppBar>
            {/* Content area uses scrim (black) so photo viewer has a neutral background; indicator strip/dots use theme for contrast. */}
            <View
              style={[
                styles.fullScreenContent,
                {
                  height: effectiveHeight,
                  backgroundColor: theme.colors.scrim,
                },
              ]}
            >
              {scrollView}
              {showIndicator && totalSlides >= 2 && (
                <View style={[styles.indicator, { pointerEvents: "none" }]}>
                  <View
                    style={[
                      styles.indicatorDots,
                      {
                        backgroundColor: withOpacity(
                          theme.dark
                            ? theme.colors.onSurface
                            : theme.colors.scrim,
                          0.45,
                        ),
                      },
                    ]}
                  >
                    {totalSlides <= INDICATOR_VISIBLE_DOTS_MAX ? (
                      Array.from({ length: totalSlides }, (_, index) => (
                        <View
                          key={index}
                          style={[
                            styles.indicatorDotSlotWrapper,
                            { width: INDICATOR_DOT_STEP },
                          ]}
                        >
                          <View
                            style={[
                              styles.indicatorDotSlot,
                              index === currentIndex &&
                                styles.indicatorDotActive,
                              {
                                backgroundColor:
                                  index === currentIndex
                                    ? theme.dark
                                      ? theme.colors.onSurface
                                      : theme.colors.surface
                                    : withOpacity(
                                        theme.dark
                                          ? theme.colors.onSurface
                                          : theme.colors.surface,
                                        0.5,
                                      ),
                              },
                            ]}
                          />
                        </View>
                      ))
                    ) : (
                      <View
                        style={[
                          styles.indicatorWindow,
                          {
                            width: indicatorVisibleDots * INDICATOR_DOT_STEP,
                            maxWidth: indicatorVisibleDots * INDICATOR_DOT_STEP,
                          },
                        ]}
                      >
                        <Animated.View
                          style={[
                            styles.indicatorStrip,
                            {
                              width: totalSlides * INDICATOR_DOT_STEP,
                              transform: [{ translateX: indicatorTranslateX }],
                            },
                          ]}
                        >
                          {Array.from({ length: totalSlides }, (_, index) => (
                            <View
                              key={index}
                              style={[
                                styles.indicatorDotSlotWrapper,
                                { width: INDICATOR_DOT_STEP },
                              ]}
                            >
                              <View
                                style={[
                                  styles.indicatorDotSlot,
                                  index === currentIndex &&
                                    styles.indicatorDotActive,
                                  {
                                    backgroundColor:
                                      index === currentIndex
                                        ? theme.dark
                                          ? theme.colors.onSurface
                                          : theme.colors.surface
                                        : withOpacity(
                                            theme.dark
                                              ? theme.colors.onSurface
                                              : theme.colors.surface,
                                            0.5,
                                          ),
                                  },
                                ]}
                              />
                            </View>
                          ))}
                        </Animated.View>
                      </View>
                    )}
                  </View>
                </View>
              )}
            </View>
          </SafeAreaView>
        </Animated.View>
      );
    }

    // Inline carousel (card/list): optional tap wrapper, dots below
    return (
      <View
        style={[
          styles.wrapper,
          { height },
          style,
          initialIndexClamped > 0 &&
            !initialScrollApplied &&
            styles.hiddenUntilScroll,
        ]}
        onLayout={onLayout}
      >
        {onTap ? (
          <TapGestureHandler
            waitFor={scrollHandlerRef}
            onHandlerStateChange={handleTapGestureState}
            maxDeltaX={20}
            maxDeltaY={20}
          >
            {scrollView}
          </TapGestureHandler>
        ) : (
          scrollView
        )}
        {showIndicator && totalSlides >= 2 && (
          <View style={[styles.indicator, { pointerEvents: "none" }]}>
            <View
              style={[
                styles.indicatorDots,
                {
                  backgroundColor: withOpacity(
                    theme.dark ? theme.colors.onSurface : theme.colors.scrim,
                    0.45,
                  ),
                },
              ]}
            >
              {totalSlides <= INDICATOR_VISIBLE_DOTS_MAX ? (
                Array.from({ length: totalSlides }, (_, index) => (
                  <View
                    key={index}
                    style={[
                      styles.indicatorDotSlotWrapper,
                      { width: INDICATOR_DOT_STEP },
                    ]}
                  >
                    <View
                      style={[
                        styles.indicatorDotSlot,
                        index === currentIndex && styles.indicatorDotActive,
                        {
                          backgroundColor:
                            index === currentIndex
                              ? theme.dark
                                ? theme.colors.onSurface
                                : theme.colors.surface
                              : withOpacity(
                                  theme.dark
                                    ? theme.colors.onSurface
                                    : theme.colors.surface,
                                  0.5,
                                ),
                        },
                      ]}
                    />
                  </View>
                ))
              ) : (
                <View
                  style={[
                    styles.indicatorWindow,
                    {
                      width: indicatorVisibleDots * INDICATOR_DOT_STEP,
                      maxWidth: indicatorVisibleDots * INDICATOR_DOT_STEP,
                    },
                  ]}
                >
                  <Animated.View
                    style={[
                      styles.indicatorStrip,
                      {
                        width: totalSlides * INDICATOR_DOT_STEP,
                        transform: [{ translateX: indicatorTranslateX }],
                      },
                    ]}
                  >
                    {Array.from({ length: totalSlides }, (_, index) => (
                      <View
                        key={index}
                        style={[
                          styles.indicatorDotSlotWrapper,
                          { width: INDICATOR_DOT_STEP },
                        ]}
                      >
                        <View
                          style={[
                            styles.indicatorDotSlot,
                            index === currentIndex && styles.indicatorDotActive,
                            {
                              backgroundColor:
                                index === currentIndex
                                  ? theme.dark
                                    ? theme.colors.onSurface
                                    : theme.colors.surface
                                  : withOpacity(
                                      theme.dark
                                        ? theme.colors.onSurface
                                        : theme.colors.surface,
                                      0.5,
                                    ),
                            },
                          ]}
                        />
                      </View>
                    ))}
                  </Animated.View>
                </View>
              )}
            </View>
          </View>
        )}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  // Inline carousel
  wrapper: {
    width: "100%",
    overflow: "hidden",
  },
  // Applied until initial scroll to initialIndex is done (avoids flash)
  hiddenUntilScroll: {
    opacity: 0,
  },
  scroll: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
  },
  slide: {
    overflow: "hidden",
  },
  image: {
    width: "100%",
    height: "100%",
  },
  placeholder: {
    width: "100%",
    justifyContent: "center",
    alignItems: "center",
  },
  // Full-screen overlay
  fullScreenContainer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1000,
  },
  fullScreenSafeArea: {
    flex: 1,
  },
  fullScreenAppbar: {
    height: FULLSCREEN_APPBAR_HEIGHT,
  },
  fullScreenAppbarTitle: {
    marginHorizontal: spacing.none,
    textAlign: "left",
  },
  // Photo viewer content area: scrim (black) so images stand out; set inline so theme.scrim is used.
  fullScreenContent: {},
  // Dot indicator (bottom center; sliding strip when >3 slides). Strip and dot colors set inline for theme.
  indicator: {
    position: "absolute",
    bottom: spacing.sm,
    left: 0,
    right: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  indicatorDots: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: borderRadius.full,
  },
  indicatorWindow: {
    overflow: "hidden",
  },
  indicatorStrip: {
    flexDirection: "row",
    alignItems: "center",
  },
  indicatorDotSlotWrapper: {
    height: INDICATOR_DOT_STEP,
    alignItems: "center",
    justifyContent: "center",
  },
  indicatorDotSlot: {
    width: INDICATOR_DOT_SIZE,
    height: INDICATOR_DOT_SIZE,
    borderRadius: INDICATOR_DOT_SIZE / 2,
  },
  indicatorDotActive: {
    width: INDICATOR_DOT_ACTIVE_SIZE,
    height: INDICATOR_DOT_ACTIVE_SIZE,
    borderRadius: INDICATOR_DOT_ACTIVE_SIZE / 2,
  },
});
