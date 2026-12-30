<script setup lang="ts">
/**
 * A community's page, /[slug]/p/<page> (docs/spec-pages.md, "Pages" › Viewer;
 * Decided 6, 7; docs/spec-page-themes.md §1). One address, and the look
 * follows who the page is for: a public page wears the community's public
 * site theme; a members-only page is drawn in the workspace, as one of the
 * signed-in pages. Two reads:
 *
 *  - Signed out: GET /api/public/pages/:orgSlug/:pageSlug, rendered on the
 *    server with SEO. Anything but a published public
 *    page is that route's 404.
 *  - Signed in: GET /api/org/pages/by-slug/:pageSlug, which answers every page
 *    the caller may open (a public one with its written blocks only, as the
 *    public read does). A session the read refuses (401) falls
 *    back to the public read.
 *
 * Either way it is one read. A 404 shows the same "This page isn't
 * available" for an unknown page, a draft and a page the viewer may not open.
 * The `pages` module is module.global's (the registry's `pages` entry covers
 * /p); who sees a page is the route's, so no nav-gate here.
 */
import type { PageRead } from "#core/app/composables/usePages";
import type { AssetPreset } from "#core/shared/asset-url";
import { landingSeo } from "#core/shared/seo/landing";

definePageMeta({ layout: false, layoutTransition: false });

const route = useRoute();
const slug = computed(() => String(route.params.slug ?? ""));
const pageSlug = computed(() => String(route.params.page ?? "").trim().toLowerCase());
const { user } = useDirectusAuth();
if (user.value) await useSelectedOrg();
const { isMemberOfCurrentDomain, isAdminOfCurrentDomain } = useCurrentDomainAccess();
const requestFetch = useRequestFetch();
const pagesApi = usePages();

type Loaded =
  | { kind: "member"; read: PageRead }
  | { kind: "public"; read: Pick<PageRead, "page" | "blocks"> & { canEdit?: false } }
  | { kind: "missing" };

const statusOf = (e: unknown) => (e as { statusCode?: number; status?: number } | null)?.statusCode ?? (e as { status?: number } | null)?.status;

const { data: loaded } = await useAsyncData<Loaded>(
  () => `page-view-${slug.value}-${pageSlug.value}`,
  async () => {
    if (user.value) {
      try {
        const read = await requestFetch<PageRead>(`/api/org/pages/by-slug/${encodeURIComponent(pageSlug.value)}`, {
          query: { slug: slug.value },
        });
        return { kind: "member", read };
      } catch (e) {
        if (statusOf(e) !== 401) return { kind: "missing" };
      }
    }
    try {
      const read = await requestFetch<Pick<PageRead, "page" | "blocks">>(
        `/api/public/pages/${encodeURIComponent(slug.value)}/${encodeURIComponent(pageSlug.value)}`
      );
      return { kind: "public", read };
    } catch {
      return { kind: "missing" };
    }
  },
  { default: () => ({ kind: "missing" }) as Loaded }
);

// The community's public record: the page reads its theme, nav and
// footer from it. The same read the landing makes.
const { data: organization } = await useAsyncData(
  () => `page-view-org-${slug.value}`,
  () => requestFetch<any>("/api/hoa/find", { query: { slug: slug.value } }).catch(() => null)
);

const read = computed(() => (loaded.value?.kind === "missing" ? null : loaded.value?.read ?? null));
const visibility = computed(() => (read.value?.page as { visibility?: string } | undefined)?.visibility ?? (loaded.value?.kind === "public" ? "public" : null));
const isPublic = computed(() => visibility.value === "public");
const isWorkspaceUser = computed(() => !!user.value && (isMemberOfCurrentDomain.value || isAdminOfCurrentDomain.value));

/**
 * site: a public page in the community's site theme, and a visitor's "not
 * available". workspace: a members-only page, and a member's "not available".
 */
const shell = computed<"site" | "workspace">(() => {
  if (read.value) return isPublic.value ? "site" : "workspace";
  return isWorkspaceUser.value ? "workspace" : "site";
});
const layoutName = computed(() => (shell.value === "workspace" ? "auth" : "auth-blank"));
// The site theme is worn only in the site shell ("not available" too, when the community was found).
useCommunitySiteTheme(() => (shell.value === "site" ? organization.value : null));

const imageUrl = (id: string, size?: number | AssetPreset) => pagesApi.imageUrl(id, visibility.value, size);
const canEdit = computed(() => loaded.value?.kind === "member" && loaded.value.read.canEdit === true);
const editHref = computed(() =>
  canEdit.value && read.value
    ? `/${slug.value}/${isAdminOfCurrentDomain.value ? "admin" : "manage"}/pages/${encodeURIComponent(read.value.page.slug)}`
    : null
);

// ── Head ────────────────────────────────────────────────────────────────────
// A public page is indexed like the landing: its title with the community's
// name, its intro as the description, its cover as the share card. Anything
// else stays out of the index.
const config = useRuntimeConfig();
const origin = useRequestURL({ xForwardedHost: true }).origin;
// The community's own SEO tab: its share image when the page has no cover,
// and its noindex / nofollow, which cover its public pages too.
const orgSeo = computed(() => landingSeo(organization.value, config.public.directus.url));
const orgName = computed(() => (organization.value?.name as string | undefined) ?? "");
const indexed = computed(() => isPublic.value && !!read.value);
const title = computed(() => {
  if (!read.value) return "Page not available";
  return isPublic.value && orgName.value ? `${read.value.page.title} · ${orgName.value}` : read.value.page.title;
});
const description = computed(() => read.value?.page.intro?.trim() || undefined);
const ogImage = computed(() => {
  if (!indexed.value) return undefined;
  const cover = read.value?.page.cover;
  return cover ? `${origin}${imageUrl(cover.id, "og")}` : orgSeo.value?.ogImage;
});
// The page's title is the whole title when indexed; otherwise the app's own template.
useHead(() => (indexed.value ? { titleTemplate: "%s" } : {}));
useSeoMeta({
  title,
  description,
  ogTitle: title,
  ogDescription: description,
  ogImage,
  twitterImage: ogImage,
  twitterCard: () => (ogImage.value ? "summary_large_image" : "summary"),
  robots: () => (indexed.value ? (orgSeo.value?.robots ?? undefined) : "noindex, nofollow"),
});

const homeHref = computed(() => `/${slug.value}`);
const homeLabel = computed(() => (organization.value?.name ? `Back to ${organization.value.name}` : "Back"));
</script>

<template>
  <div>
    <NuxtLayout :name="layoutName">
      <template v-if="shell === 'workspace'">
        <PagesCommunityPageViewPage v-if="loaded?.kind === 'member'" :read="loaded.read" :image-url="imageUrl" :edit-href="editHref" />
        <PageBlocksUnavailable v-else :home-href="homeHref" :home-label="homeLabel" />
      </template>
      <template v-else>
        <PageBlocksThemedPage
          v-if="read && organization"
          :organization="organization"
          :slug="slug"
          :page="read.page"
          :blocks="read.blocks"
          :image-url="imageUrl"
          :edit-href="editHref"
          :member="isWorkspaceUser"
        />
        <div v-else class="t-bg t-text min-h-screen">
          <PageBlocksUnavailable :home-href="homeHref" :home-label="homeLabel" />
        </div>
      </template>
    </NuxtLayout>
  </div>
</template>
