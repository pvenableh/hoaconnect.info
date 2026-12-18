/**
 * Wear a community's public site theme (style, mode, palette) while a surface
 * is mounted (docs/spec-page-themes.md §1). A community with no valid theme
 * gets classic, as its landing does. A property of the community, never the
 * visitor's preference. SSR-safe (forceThemeStyle uses useHead).
 *
 * `forceThemeStyle` also writes the classes straight onto <html>, which the
 * workspace's `theme-app` does not remove: on leaving for a workspace surface
 * they are taken off and the person's own appearance is put back.
 */
import { landingPaletteClass } from "#core/shared/landing/palettes";

const STYLES = ["classic", "modern", "luxury"] as const;

export function useCommunitySiteTheme(organization: () => any) {
  const { forceThemeStyle } = useTheme();
  const appearance = useAppearance();

  const paletteClass = computed(() => {
    const org = organization();
    return org ? landingPaletteClass(org.settings?.theme, org.settings?.landing?.palette) : "";
  });
  useHead({ htmlAttrs: { class: paletteClass } });
  watchEffect(() => {
    const org = organization();
    if (!org) return;
    const style = STYLES.find((s) => s === org.settings?.theme) ?? "classic";
    forceThemeStyle(style, org.settings?.landing?.mode === "dark" ? "dark" : "light");
  });

  onUnmounted(() => {
    // After the head has caught up: only a workspace surface releases the theme
    // (another themed surface has already forced its own).
    setTimeout(() => {
      const html = document.documentElement;
      if (!html.classList.contains(appearance.APP_THEME_CLASS)) return;
      for (const style of STYLES) html.classList.remove(`theme-${style}-light`, `theme-${style}-dark`);
      appearance.apply();
    }, 50);
  });
}
