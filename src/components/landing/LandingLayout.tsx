/**
 * Shared layout for marketing/landing pages (web).
 * Navbar: Flowbite-style fixed header with logo, nav links, and mobile hamburger
 * with collapsible menu. Footer: brand block (logo + description + social) then link
 * columns (Company, Help center, Legal, Download), divider, then centered copyright.
 * Footer is inside the scroll (not pinned).
 */
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Link as RouterLink, usePathname } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ImageStyle, TextStyle, ViewStyle } from "react-native";
import {
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Menu, useTheme as usePaperTheme } from "react-native-paper";
import {
  borderRadius,
  components,
  containerWidth,
  iconSize,
  isWidthAtLeast,
  layout,
  spacing,
  typography,
} from "../../constants/design";
import { opacity } from "../../constants/theme";
import { SOCIAL_URLS } from "../../constants/social";
import { useWindowSizeClass } from "../../hooks/useWindowSizeClass";
import type { ColorSchemePreference } from "../../contexts/ThemeContext";
import { useTheme } from "../../contexts/ThemeContext";
import { useTranslation } from "../../hooks/useTranslation";
import type { TranslationKeys } from "../../lib/locales/types";
import { BlueSkyIcon } from "../icons/BlueSkyIcon";
import { DiscordIcon } from "../icons/DiscordIcon";
import { Link } from "../links";

/** Horizontal logo (wordmark + brandmark) for navbar/footer. Light variant = light-colored for dark backgrounds; dark = dark-colored for light backgrounds. */
const HORIZONTAL_LOGO_LIGHT = require("../../../assets/icons/logos/01_horizontal/horizontal_light.png");
const HORIZONTAL_LOGO_DARK = require("../../../assets/icons/logos/01_horizontal/horizontal_dark.png");

/** All nav items: Home first, then the rest (order matches Flowbite-style nav). */
const LANDING_LINKS = [
  { href: "/", labelKey: "home" as const },
  { href: "/about", labelKey: "about" as const },
  { href: "/help", labelKey: "help" as const },
  { href: "/community", labelKey: "community" as const },
  { href: "/contact", labelKey: "contact" as const },
] as const;

interface SocialLink {
  label: string;
  url: string;
  kind: "bluesky" | "discord" | "mdi";
  icon?: React.ComponentProps<typeof MaterialCommunityIcons>["name"];
}

/** Footer social links use shared constants to avoid URL drift across pages. */
const SOCIAL_LINKS: SocialLink[] = [
  {
    kind: "bluesky",
    url: SOCIAL_URLS.bluesky,
    label: "BlueSky",
  },
  {
    kind: "discord",
    url: SOCIAL_URLS.discord,
    label: "Discord",
  },
];

type CommonTranslationKey = keyof TranslationKeys["common"];

/** Footer download row: normal internal/external link, or non-navigable label (e.g. Play Store not live). */
type FooterColumnLink =
  | { labelKey: CommonTranslationKey; href: string }
  | { labelKey: CommonTranslationKey; disabled: true };

const FOOTER_THEME_TOGGLE_ID = "landing-footer-theme-toggle";

/**
 * Footer link columns (Flowbite: Company, Help center, Legal, Download).
 * Layout: brand block (col-span-2) then these four columns (1 col each on lg).
 */
const FOOTER_COLUMNS: readonly {
  titleKey: CommonTranslationKey;
  links: readonly FooterColumnLink[];
}[] = [
  {
    titleKey: "company",
    links: [
      { href: "/", labelKey: "home" },
      { href: "/about", labelKey: "about" },
      { href: "/press", labelKey: "pressKit" },
      { href: "/changelog", labelKey: "changelog" },
    ],
  },
  {
    titleKey: "helpCenter",
    links: [
      { href: "/help", labelKey: "help" },
      { href: "/community", labelKey: "community" },
      { href: "/contact", labelKey: "contact" },
    ],
  },
  {
    titleKey: "legal",
    links: [
      { href: "/privacy", labelKey: "privacyPolicy" },
      { href: "/terms", labelKey: "termsAndConditions" },
    ],
  },
  {
    titleKey: "download",
    links: [
      {
        href: "https://apps.apple.com/app/wandr/id6759956254",
        labelKey: "appStore",
      },
      { labelKey: "playStore", disabled: true },
    ],
  },
];

/** Theme options for the footer dropdown (same as preferences appearance). */
const THEME_OPTIONS: {
  value: ColorSchemePreference;
  labelKey: "appearanceLight" | "appearanceDark" | "appearanceSystem";
}[] = [
  { value: "light", labelKey: "appearanceLight" },
  { value: "dark", labelKey: "appearanceDark" },
  { value: "system", labelKey: "appearanceSystem" },
];

/**
 * Returns true when the given href matches the current pathname (for active nav styling).
 * Uses pathname so active state is correct for root and nested routes (e.g. /help/article).
 */
function isActiveLink(href: string, pathname: string): boolean {
  if (href === "/") return pathname === "/" || pathname === "";
  return pathname === href || pathname.startsWith(href + "/");
}

function LandingNavbar() {
  const { themeColors, isDark } = useTheme();
  const { width: widthClass } = useWindowSizeClass();
  const { translations } = useTranslation();
  const tCommon = translations.common;
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  /** Track hamburger pressed state so we can pass a single style object (RN Web Pressable + style arrays break on DOM). */
  const [hamburgerPressed, setHamburgerPressed] = useState(false);
  /** Track which nav link is hovered (web) for Flowbite-style hover:text-fg-brand. */
  const [hoveredHref, setHoveredHref] = useState<string | null>(null);
  const isDesktopNav = isWidthAtLeast(widthClass, "medium");
  const horizontalLogo = isDark ? HORIZONTAL_LOGO_LIGHT : HORIZONTAL_LOGO_DARK;

  // Clear hover when mobile menu closes so reopening doesn’t show a stale hover.
  useEffect(() => {
    if (!mobileMenuOpen) setHoveredHref(null);
  }, [mobileMenuOpen]);

  return (
    <View
      style={[
        styles.navbar,
        Platform.OS === "web" && styles.navbarFixed,
        {
          backgroundColor: themeColors.surface,
          borderBottomColor: themeColors.outlineVariant,
        },
      ]}
    >
      <View style={styles.navbarInner}>
        <RouterLink href="/" asChild>
          <Pressable style={styles.logoRow} accessibilityRole="link">
            <Image
              source={horizontalLogo}
              style={styles.horizontalLogo}
              resizeMode="contain"
              accessibilityLabel={translations.common.appName}
            />
          </Pressable>
        </RouterLink>

        {/* Desktop: horizontal nav links; Flowbite-style hover = text to brand (no bg). */}
        {isDesktopNav && (
          <View style={styles.nav}>
            {LANDING_LINKS.map(({ href, labelKey }) => {
              const active = isActiveLink(href, pathname);
              const isHovered = hoveredHref === href;
              const textColor =
                active || isHovered
                  ? themeColors.primary
                  : themeColors.onSurface;
              return (
                <RouterLink key={href} href={href as any} asChild>
                  <Pressable
                    style={styles.navLink}
                    accessibilityRole="link"
                    {...({
                      onMouseEnter: () => setHoveredHref(href),
                      onMouseLeave: () => setHoveredHref(null),
                    } as React.ComponentProps<typeof Pressable>)}
                  >
                    <Text style={[styles.navLinkText, { color: textColor }]}>
                      {tCommon[labelKey]}
                    </Text>
                  </Pressable>
                </RouterLink>
              );
            })}
          </View>
        )}

        {/* Mobile: hamburger button */}
        {!isDesktopNav && (
          <Pressable
            onPress={() => setMobileMenuOpen((open) => !open)}
            onPressIn={() => setHamburgerPressed(true)}
            onPressOut={() => setHamburgerPressed(false)}
            style={StyleSheet.flatten([
              styles.hamburgerButton,
              {
                backgroundColor: hamburgerPressed
                  ? themeColors.surfaceContainerLow
                  : "transparent",
              },
            ])}
            accessibilityLabel={translations.common.openMainMenu}
            accessibilityRole="button"
            accessibilityState={{ expanded: mobileMenuOpen }}
          >
            <MaterialCommunityIcons
              name={mobileMenuOpen ? "close" : "menu"}
              size={iconSize.lg}
              color={themeColors.onSurface}
            />
          </Pressable>
        )}
      </View>

      {/* Mobile: collapsible menu (border, rounded, surfaceContainerLow) */}
      {!isDesktopNav && mobileMenuOpen && (
        <View
          style={[
            styles.mobileMenu,
            {
              backgroundColor: themeColors.surfaceContainerLow,
              borderColor: themeColors.outlineVariant,
            },
          ]}
        >
          {LANDING_LINKS.map(({ href, labelKey }, index) => {
            const active = isActiveLink(href, pathname);
            const isHovered = hoveredHref === href;
            const isLast = index === LANDING_LINKS.length - 1;
            const itemBg = active
              ? themeColors.primary
              : isHovered
                ? themeColors.surfaceContainerHigh
                : "transparent";
            return (
              <RouterLink key={href} href={href as any} asChild>
                <Pressable
                  onPress={() => setMobileMenuOpen(false)}
                  {...({
                    onMouseEnter: () => setHoveredHref(href),
                    onMouseLeave: () => setHoveredHref(null),
                  } as React.ComponentProps<typeof Pressable>)}
                  style={StyleSheet.flatten([
                    styles.mobileMenuItem,
                    !isLast && { marginBottom: spacing.xs },
                    { backgroundColor: itemBg },
                  ])}
                  accessibilityRole="link"
                >
                  <Text
                    style={[
                      styles.mobileMenuLinkText,
                      {
                        color: active
                          ? themeColors.onPrimary
                          : themeColors.onSurface,
                      },
                    ]}
                  >
                      {tCommon[labelKey]}
                  </Text>
                </Pressable>
              </RouterLink>
            );
          })}
        </View>
      )}
    </View>
  );
}

/**
 * Footer theme selector using Material Design Menu (react-native-paper).
 * Same spot as Flowbite's language dropdown; anchor shows current preference (Light / Dark / System).
 */
function FooterThemeDropdown() {
  const { themeColors, colorSchemePreference, setColorScheme } = useTheme();
  const paperTheme = usePaperTheme();
  const { translations } = useTranslation();
  const tCommon = translations.common;
  const t = translations.settings;
  const [visible, setVisible] = useState(false);
  const [themeAnchorPressed, setThemeAnchorPressed] = useState(false);

  const currentLabel =
    colorSchemePreference === "light"
      ? t.appearanceLight
      : colorSchemePreference === "dark"
        ? t.appearanceDark
        : t.appearanceSystem;

  return (
    <Menu
      visible={visible}
      onDismiss={() => setVisible(false)}
      anchor={
        <Pressable
          onPress={() => setVisible(true)}
          onPressIn={() => setThemeAnchorPressed(true)}
          onPressOut={() => setThemeAnchorPressed(false)}
          nativeID={FOOTER_THEME_TOGGLE_ID}
          style={StyleSheet.flatten([
            styles.themeMenuAnchor,
            {
              backgroundColor: themeAnchorPressed
                ? themeColors.surfaceContainerLow
                : "transparent",
            },
          ])}
          accessibilityLabel={tCommon.themeWithValue.replace(
            "{value}",
            currentLabel,
          )}
          accessibilityRole="button"
          accessibilityState={{ expanded: visible }}
        >
          <MaterialCommunityIcons
            name="theme-light-dark"
            size={iconSize.sm}
            color={themeColors.onSurfaceVariant}
          />
          <Text
            style={[
              styles.themeMenuAnchorText,
              { color: themeColors.onSurfaceVariant },
            ]}
            numberOfLines={1}
          >
            {currentLabel}
          </Text>
          <MaterialCommunityIcons
            name="chevron-down"
            size={iconSize.sm}
            color={themeColors.onSurfaceVariant}
          />
        </Pressable>
      }
      anchorPosition="bottom"
      contentStyle={{
        backgroundColor: themeColors.surfaceContainerHigh,
      }}
    >
      {THEME_OPTIONS.map((opt) => {
        const isSelected = colorSchemePreference === opt.value;
        return (
          <Menu.Item
            key={opt.value}
            onPress={() => {
              void setColorScheme(opt.value);
              setVisible(false);
            }}
            title={t[opt.labelKey]}
            leadingIcon={isSelected ? "check" : undefined}
            titleStyle={
              isSelected ? { color: paperTheme.colors.primary } : undefined
            }
          />
        );
      })}
    </Menu>
  );
}

/**
 * Footer matching Flowbite layout: brand block (logo + description + social, col-span-2),
 * then four link columns (Company, Help center, Legal, Download), divider, then bottom row
 * with centered copyright and theme dropdown (same spot as Flowbite's language dropdown).
 */
function FooterBlock() {
  const { themeColors, isDark } = useTheme();
  const { width: widthClass } = useWindowSizeClass();
  const { translations } = useTranslation();
  const tCommon = translations.common;
  const isSm = isWidthAtLeast(widthClass, "medium");
  const isLg = isWidthAtLeast(widthClass, "expanded");

  // Link column: on mobile 2 cols (half width); on lg one row with flex 1 each
  const linkColStyle = !isLg
    ? styles.footerGridCellHalf
    : styles.footerGridCellFlex;

  return (
    <View
      style={[
        styles.footer,
        {
          backgroundColor: themeColors.surface,
          borderTopColor: themeColors.outlineVariant,
        },
      ]}
    >
      <View style={styles.footerInner}>
        {/* Top row: brand block (col-span-2) + link columns (4 cols). On lg single row; on small brand full width then 2x2 link grid. */}
        <View style={[styles.footerTopRow, !isLg && styles.footerTopColumn]}>
          {/* Brand block: logo, description, social (takes 2/6 on lg, full width on small). */}
          <View
            style={[styles.footerBrandBlock, isLg && styles.footerBrandBlockLg]}
          >
            <RouterLink href="/" asChild>
              <Pressable style={styles.footerLogoLink} accessibilityRole="link">
                <Image
                  source={isDark ? HORIZONTAL_LOGO_LIGHT : HORIZONTAL_LOGO_DARK}
                  style={styles.footerLogoImage}
                  resizeMode="contain"
                  accessibilityLabel={translations.common.appName}
                />
              </Pressable>
            </RouterLink>
            <Text
              style={[
                styles.footerDescription,
                { color: themeColors.onSurfaceVariant },
              ]}
            >
              {tCommon.footerTagline}
            </Text>
            <View style={styles.footerSocial}>
              {SOCIAL_LINKS.map(({ icon, kind, url, label }) => (
                <Pressable
                  key={label}
                  onPress={() => url !== "#" && Linking.openURL(url)}
                  style={styles.footerSocialIcon}
                  accessibilityLabel={label}
                  accessibilityRole="link"
                >
                  {kind === "bluesky" ? (
                    <BlueSkyIcon
                      size={iconSize.md}
                      color={themeColors.onSurfaceVariant}
                    />
                  ) : kind === "discord" ? (
                    <DiscordIcon
                      size={iconSize.md}
                      color={themeColors.onSurfaceVariant}
                    />
                  ) : (
                    <MaterialCommunityIcons
                      name={icon!}
                      size={iconSize.md}
                      color={themeColors.onSurfaceVariant}
                    />
                  )}
                </Pressable>
              ))}
            </View>
          </View>

          {/* Link columns: Company, Help center, Legal, Download (2x2 on mobile, 4 in a row on lg). */}
          <View
            style={[
              styles.footerLinkGrid,
              !isSm && styles.footerLinkGridTwoCols,
              isLg && styles.footerLinkGridRow,
            ]}
          >
            {FOOTER_COLUMNS.map((col) => (
              <View
                key={col.titleKey}
                style={[styles.footerGridCell, linkColStyle]}
              >
                <Text
                  style={[
                    styles.footerGridTitle,
                    { color: themeColors.onSurface },
                  ]}
                >
                  {tCommon[col.titleKey]}
                </Text>
                <View style={styles.footerGridList}>
                  {col.links.map((link) => (
                    <View key={link.labelKey} style={styles.footerGridListItem}>
                      {"href" in link ? (
                        <Link href={link.href} variant="muted">
                          {tCommon[link.labelKey]}
                        </Link>
                      ) : (
                        <View style={styles.footerDisabledStore}>
                          <Text
                            style={[
                              styles.footerLinkMutedText,
                              {
                                color: themeColors.onSurfaceVariant,
                                opacity: opacity.disabled,
                              },
                            ]}
                            accessibilityRole="text"
                          >
                            {tCommon[link.labelKey]}
                          </Text>
                          <Text
                            style={[
                              typography.labelSmall,
                              styles.footerPlayStoreComingSoon,
                              { color: themeColors.onSurfaceVariant },
                            ]}
                          >
                            {tCommon.playStoreComingSoon}
                          </Text>
                        </View>
                      )}
                    </View>
                  ))}
                </View>
              </View>
            ))}
          </View>
        </View>

        <View
          style={[
            styles.footerHr,
            { backgroundColor: themeColors.outlineVariant },
          ]}
        />

        {/* Bottom: copyright + theme menu. Mobile: column (copyright then button) so button isn't hidden; desktop: row with centered copyright and menu on right (Flowbite-style). */}
        <View
          style={[
            styles.footerBottomRow,
            isLg ? styles.footerBottomRowDesktop : styles.footerBottomRowMobile,
          ]}
        >
          {isLg ? (
            <>
              <View style={styles.footerBottomSpacer} />
              <Text
                style={[
                  styles.footerCopyright,
                  { color: themeColors.onSurfaceVariant },
                ]}
              >
                {Platform.OS === "web" && typeof document !== "undefined"
                  ? `© ${new Date().getFullYear()} ${tCommon.allRightsReserved}`
                  : `© ${tCommon.allRightsReserved}`}
              </Text>
              <View
                style={[styles.footerBottomSpacer, { alignItems: "flex-end" }]}
              >
                <FooterThemeDropdown />
              </View>
            </>
          ) : (
            <>
              <Text
                style={[
                  styles.footerCopyright,
                  styles.footerCopyrightCenter,
                  { color: themeColors.onSurfaceVariant },
                ]}
              >
                {Platform.OS === "web" && typeof document !== "undefined"
                  ? `© ${new Date().getFullYear()} ${tCommon.allRightsReserved}`
                  : `© ${tCommon.allRightsReserved}`}
              </Text>
              <FooterThemeDropdown />
            </>
          )}
        </View>
      </View>
    </View>
  );
}

/**
 * Wraps marketing/landing page content with shared navbar (fixed on web), scrollable body, and footer.
 * Use for all web landing routes (home, about, help, contact, changelog, etc.).
 */
export function LandingLayout({ children }: { children: React.ReactNode }) {
  const { themeColors } = useTheme();
  const pathname = usePathname();
  // Primitive suffix so routeKey deps match window URL (query/hash) without a fake searchParams dep.
  const webUrlSuffix =
    Platform.OS === "web" && typeof window !== "undefined"
      ? `${window.location.search}${window.location.hash}`
      : "";
  const scrollRef = useRef<ScrollView>(null);
  const hasCompletedInitialScrollReset = useRef(false);
  const isInitialFocusGuardActive = useRef(true);

  // Keep one reset function so web browser and RN ScrollView stay aligned on navigation.
  const resetScrollToTop = useCallback((animated: boolean) => {
    scrollRef.current?.scrollTo({ y: 0, animated });
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, []);

  // Route key includes search/hash on web so query/hash navigations also reset to top.
  const routeKey = useMemo(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return pathname;
    return `${pathname}${webUrlSuffix}`;
  }, [pathname, webUrlSuffix]);

  // Use manual scroll restoration on landing pages to prevent browser restoring old positions.
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const previousValue = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => {
      window.history.scrollRestoration = previousValue;
    };
  }, []);

  // On first mount, footer theme toggle can receive focus and pull the page to bottom.
  // If that happens, blur that control once and hard-reset to top before user interaction.
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    let secondFrame: number | null = null;

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      const isFooterThemeToggle = target?.id === FOOTER_THEME_TOGGLE_ID;

      // Block only unexpected auto-focus during initial load; allow normal focus after user interaction.
      if (isInitialFocusGuardActive.current && isFooterThemeToggle) {
        target?.blur();
        resetScrollToTop(false);
      }
    };
    const disableInitialFocusGuard = () => {
      isInitialFocusGuardActive.current = false;
    };
    window.addEventListener("focusin", handleFocusIn);
    window.addEventListener("pointerdown", disableInitialFocusGuard, {
      once: true,
    });
    window.addEventListener("keydown", disableInitialFocusGuard, { once: true });

    const resetAfterHydration = () => {
      const focusedElement = document.activeElement as HTMLElement | null;
      if (focusedElement?.id === FOOTER_THEME_TOGGLE_ID) focusedElement.blur();
      resetScrollToTop(false);
      hasCompletedInitialScrollReset.current = true;
    };

    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(resetAfterHydration);
    });

    return () => {
      window.removeEventListener("focusin", handleFocusIn);
      window.removeEventListener("pointerdown", disableInitialFocusGuard);
      window.removeEventListener("keydown", disableInitialFocusGuard);
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame !== null) window.cancelAnimationFrame(secondFrame);
    };
  }, [resetScrollToTop]);

  // When navigating between landing routes, keep the smooth animated return to top.
  useEffect(() => {
    if (!hasCompletedInitialScrollReset.current) return;
    resetScrollToTop(true);
  }, [routeKey, resetScrollToTop]);

  // Landing uses the theme background so it stays consistent with the rest of the app.
  return (
    <View
      style={[styles.container, { backgroundColor: themeColors.background }]}
    >
      <LandingNavbar />
      {/* Spacer so content is not hidden under fixed navbar on web */}
      {Platform.OS === "web" && <View style={styles.navbarSpacer} />}

      {/* Main content has max-width; footer spans full width below */}
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.contentWrapper}>{children}</View>
        <FooterBlock />
      </ScrollView>
    </View>
  );
}

/** Max width for navbar, main content, and footer (Flowbite max-w-screen-xl; we use containerWidth.lg = 1240px). */
const LANDING_MAX_WIDTH = containerWidth.lg;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: "100%",
  } as ViewStyle,
  // --- Navbar (Flowbite-style: fixed, full width, border-b, inner max-width) ---
  navbar: {
    borderBottomWidth: components.divider.thickness,
    paddingHorizontal: layout.contentHorizontalPaddingMin,
    paddingVertical: spacing.md,
    width: "100%",
  } as ViewStyle,
  navbarFixed: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
  } as ViewStyle,
  /** Height reserved below fixed navbar on web so content doesn’t sit under it. */
  navbarSpacer: {
    height: layout.landingNavbarHeight,
  } as ViewStyle,
  navbarInner: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    maxWidth: LANDING_MAX_WIDTH,
    width: "100%",
    alignSelf: "center",
  } as ViewStyle,
  logoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  } as ViewStyle,
  /** Horizontal logo in navbar; height matches previous icon+text visual weight. */
  horizontalLogo: {
    height: iconSize.lg,
    width: layout.horizontalLogoWidth,
  } as ImageStyle,
  logoText: {
    ...typography.titleLarge,
  } as TextStyle,
  nav: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.lg,
  } as ViewStyle,
  navLink: {
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
  } as ViewStyle,
  navLinkText: {
    ...typography.labelLarge,
  } as TextStyle,
  /** M3 icon-button touch target (40dp). */
  hamburgerButton: {
    width: components.iconButton.stateLayerWidth,
    height: components.iconButton.stateLayerHeight,
    borderRadius: borderRadius.sm,
    alignItems: "center",
    justifyContent: "center",
  } as ViewStyle,
  /** Flowbite-style: border, rounded container, padded so link pills don’t touch edges. */
  mobileMenu: {
    width: "100%",
    marginTop: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: components.divider.thickness,
    borderRadius: borderRadius.sm,
    overflow: "hidden",
  } as ViewStyle,
  /** Each link rounded (Flowbite “rounded” on <a>); optional marginBottom applied inline for gap. */
  mobileMenuItem: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: borderRadius.xs,
  } as ViewStyle,
  mobileMenuLinkText: {
    ...typography.labelLarge,
  } as TextStyle,
  scroll: {
    flex: 1,
  } as ViewStyle,
  scrollContent: {
    flexGrow: 1,
    alignSelf: "stretch",
  } as ViewStyle,
  contentWrapper: {
    maxWidth: LANDING_MAX_WIDTH,
    width: "100%",
    alignSelf: "center",
    paddingHorizontal: layout.contentHorizontalPaddingMin,
    paddingTop: spacing.xxl,
    paddingBottom: spacing.xxxl,
  } as ViewStyle,
  // --- Footer (Flowbite: p-4 sm:p-6, mx-auto max-w-screen-xl) ---
  footer: {
    width: "100%",
    borderTopWidth: components.divider.thickness,
    marginTop: spacing.xxxl,
    paddingVertical: spacing.md,
    paddingHorizontal: layout.contentHorizontalPaddingMin,
    ...(Platform.OS === "web" && {
      paddingVertical: spacing.lg,
      paddingHorizontal: spacing.lg,
    }),
  } as ViewStyle,
  footerInner: {
    maxWidth: LANDING_MAX_WIDTH,
    width: "100%",
    alignSelf: "center",
  } as ViewStyle,
  /** Top row: brand block + link columns (row on lg, column on small). */
  footerTopRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xl,
    width: "100%",
  } as ViewStyle,
  footerTopColumn: {
    flexDirection: "column",
  } as ViewStyle,
  /** Brand block: logo, description, social. Col-span-2 on lg (flex: 2). */
  footerBrandBlock: {
    width: "100%",
  } as ViewStyle,
  footerBrandBlockLg: {
    flex: 2,
    width: undefined,
    minWidth: 0,
  } as ViewStyle,
  footerLogoLink: {
    flexDirection: "row",
    alignItems: "center",
  } as ViewStyle,
  /** Horizontal logo in footer; same height as navbar for consistency. */
  footerLogoImage: {
    height: iconSize.lg,
    width: layout.horizontalLogoWidth,
  } as ImageStyle,
  footerLogoText: {
    ...typography.titleLarge,
    marginLeft: spacing.sm,
  } as TextStyle,
  /** Tagline under logo (Flowbite: font-light text-gray-500). */
  footerDescription: {
    ...typography.bodyMedium,
    marginTop: spacing.sm,
    marginBottom: spacing.lg,
    maxWidth: 320,
  } as TextStyle,
  /** Link columns container: 2-col wrap on mobile, row on lg (flex: 4). */
  footerLinkGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xl,
    width: "100%",
  } as ViewStyle,
  footerLinkGridTwoCols: {
    gap: spacing.xl,
  } as ViewStyle,
  footerLinkGridRow: {
    flex: 4,
    width: undefined,
    minWidth: 0,
  } as ViewStyle,
  footerGridCell: {},
  footerGridCellHalf: {
    width: "47%",
  } as ViewStyle,
  /** Single column in the 4-col row on lg. */
  footerGridCellFlex: {
    flex: 1,
    minWidth: 0,
  } as ViewStyle,
  /** Footer column titles: M3 label large emphasized (700) + uppercase. */
  footerGridTitle: {
    ...typography.labelLargeEmphasized,
    textTransform: "uppercase",
    marginBottom: spacing.lg,
  } as TextStyle,
  footerGridList: {
    gap: spacing.md,
  } as ViewStyle,
  footerGridListItem: {},
  /** Non-link Play Store row: aligns like footer Link (`alignSelf: flex-start`). */
  footerDisabledStore: {
    alignSelf: "flex-start",
  } as ViewStyle,
  /** Same scale as `Link` muted footer links. */
  footerLinkMutedText: {
    ...typography.labelLarge,
  } as TextStyle,
  footerPlayStoreComingSoon: {
    marginTop: spacing.xs,
  } as TextStyle,
  footerHr: {
    height: components.divider.thickness,
    marginVertical: spacing.lg,
    ...(Platform.OS === "web" && { marginVertical: spacing.xl }),
  } as ViewStyle,
  footerCopyright: {
    ...typography.bodySmall,
  } as TextStyle,
  /** Bottom row: base; desktop = row with spacers, mobile = column so theme button isn't hidden. */
  footerBottomRow: {
    alignItems: "center",
    gap: spacing.md,
  } as ViewStyle,
  footerBottomRowDesktop: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  } as ViewStyle,
  footerBottomRowMobile: {
    flexDirection: "column",
  } as ViewStyle,
  /** Spacer for centering copyright on desktop; left and right each flex 1. */
  footerBottomSpacer: {
    flex: 1,
  } as ViewStyle,
  footerCopyrightCenter: {
    textAlign: "center",
  } as TextStyle,
  /** Anchor for Paper Menu: icon + label + chevron (M3 dropdown style). */
  themeMenuAnchor: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: borderRadius.sm,
  } as ViewStyle,
  themeMenuAnchorText: {
    ...typography.bodySmall,
    maxWidth: 120,
  } as TextStyle,
  footerSocial: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.lg,
  } as ViewStyle,
  footerSocialIcon: {
    padding: spacing.xs,
  } as ViewStyle,
});
