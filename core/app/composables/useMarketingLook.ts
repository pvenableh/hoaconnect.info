// The look a visitor sees on the platform's marketing pages: Modern or Classic,
// the same two looks a community's own site can wear (core/app/assets/css/theme.css).
//
// Modern is what a visitor lands on. The choice lasts for the visit only, so it
// is `useState` (server and client agree, nothing is written to storage). Light
// only: the marketing site has no dark mode.
export type MarketingLook = "modern" | "classic";

export function useMarketingLook() {
  const look = useState<MarketingLook>("marketing-look", () => "modern");

  // `marketing-page` marks the <html> element so the page-ground rule can't leak
  // onto the app's pages; the head entry goes away when the page unmounts.
  useHead({
    htmlAttrs: {
      class: computed(() => ["marketing-page", `theme-${look.value}-light`]),
    },
  });

  return { look };
}
