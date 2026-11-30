// The public landing's title, description, share card and robots rule, from
// the community's SEO tab with its branding as fallback (#core/shared/seo/landing).
// Used by both landings: a community's own domain (pages/index.vue) and its path
// on the platform host (pages/[slug]/index.vue).
import { landingSeo, type LandingSeoOrg } from "#core/shared/seo/landing";

export function useLandingSeo(org: Ref<LandingSeoOrg | null | undefined>, missingTitle: string) {
  const config = useRuntimeConfig();
  const seo = computed(() => landingSeo(org.value, config.public.directus.url));

  // The community's title is the whole title: no platform name after it.
  useHead({ titleTemplate: () => (seo.value ? "%s" : undefined) });
  useSeoMeta({
    title: () => seo.value?.title ?? missingTitle,
    description: () => seo.value?.description,
    ogTitle: () => seo.value?.ogTitle ?? missingTitle,
    ogDescription: () => seo.value?.description,
    ogImage: () => seo.value?.ogImage ?? "/og-image.jpg",
    twitterImage: () => seo.value?.ogImage ?? "/og-image.jpg",
  });
  // Only when the SEO tab asks for it; otherwise the site's own rule stands.
  if (seo.value?.robots) useRobotsRule(seo.value.robots);
  return seo;
}
