<script setup lang="ts">
import { meets, navEntry } from "#core/shared/nav/registry";

const { user } = useDirectusAuth();
const route = useRoute();
const config = useRuntimeConfig();

const currentYear = new Date().getFullYear();

// Check if we're on an organization page (slug route)
const isOnOrgPage = computed(() => !!route.params.slug);

interface FooterLink {
  label: string;
  path: string;
  external?: boolean;
}

interface FooterSection {
  title: string;
  links: FooterLink[];
}

// Footer links for authenticated users. On a community page "Platform" is
// built from the nav registry for the person viewing it (Session 12 fix #4):
// each link carries the community's slug and its entry's label, and shows only
// when that entry's needs hold, as the dock's do. Off a community page the
// only platform link is the slug-agnostic /dashboard, which resolves to the
// person's own community.
const nav = useNavContext();
const { buildOrgPath } = useOrgNavigation();
const PLATFORM_ADMIN = ["dashboard", "documents-admin", "members", "domains"] as const;
const PLATFORM_MEMBER = ["home", "documents"] as const;
const platformLinks = computed<FooterLink[]>(() => {
  if (!isOnOrgPage.value) return [{ label: "Dashboard", path: "/dashboard" }];
  const ids = nav.ctx.value.admin ? PLATFORM_ADMIN : PLATFORM_MEMBER;
  return ids.flatMap((id) => {
    const e = navEntry(id);
    return e && meets(e, nav.ctx.value) ? [{ label: e.label, path: buildOrgPath(e.path) }] : [];
  });
});

const authenticatedLinks = computed<FooterSection[]>(() => [
  { title: "Platform", links: platformLinks.value },
  {
    title: "Account",
    links: [
      { label: "My Profile", path: "/account" },
      { label: "Help Center", path: "/help" },
      { label: "Contact", path: "/contact" },
    ],
  },
]);

// Get Started URL - redirects to main domain setup page when on org pages
const getStartedUrl = computed(() => {
  if (isOnOrgPage.value && config.public.mainDomain) {
    return `https://${config.public.mainDomain}/setup`;
  }
  return "/setup";
});

// Check if Get Started link should be external (on org pages)
const isGetStartedExternal = computed(
  () => isOnOrgPage.value && !!config.public.mainDomain
);

// Footer links for public users
const publicLinks = computed<FooterSection[]>(() => [
  {
    title: "Product",
    links: [
      { label: "Features", path: "/#features" },
      { label: "Pricing", path: "/#plans" },
      // Always show Get Started - links to main domain on org pages
      {
        label: "Get Started",
        path: getStartedUrl.value,
        external: isGetStartedExternal.value,
      },
    ],
  },
  {
    title: "Company",
    links: [
      { label: "About", path: "/about" },
      { label: "Contact", path: "/contact" },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy Policy", path: "/privacy" },
      { label: "Terms of Service", path: "/terms" },
    ],
  },
]);

const footerLinks = computed(() =>
  user.value ? authenticatedLinks.value : publicLinks.value
);
</script>

<template>
  <footer class="t-text-muted">
    <div class="max-w-7xl mx-auto px-6 py-12">
      <div class="grid grid-cols-1 md:grid-cols-4 gap-8">
        <!-- Brand Section -->
        <div class="md:col-span-1">
          <h3 class="t-text text-xl font-bold mb-4">HOA Connect</h3>
          <p class="text-sm t-text-muted">
            Simplifying HOA management for communities of all sizes.
          </p>
        </div>

        <!-- Footer Links -->
        <div
          v-for="section in footerLinks"
          :key="section.title"
          class="md:col-span-1"
        >
          <h4
            class="t-text font-semibold mb-4 uppercase text-xs tracking-wider"
          >
            {{ section.title }}
          </h4>
          <ul class="space-y-2">
            <li v-for="link in section.links" :key="link.path">
              <!-- External links (including Get Started on org pages) -->
              <a
                v-if="link.external || link.path.startsWith('/#')"
                :href="link.path"
                :target="link.external ? '_blank' : undefined"
                :rel="link.external ? 'noopener noreferrer' : undefined"
                class="inline-flex items-center text-sm hover:t-text transition max-md:min-h-11"
              >
                {{ link.label }}
              </a>
              <!-- Internal NuxtLinks -->
              <NuxtLink
                v-else
                :to="link.path"
                class="inline-flex items-center text-sm hover:t-text transition max-md:min-h-11"
              >
                {{ link.label }}
              </NuxtLink>
            </li>
          </ul>
        </div>
      </div>

      <!-- Bottom Bar -->
      <div
        class="mt-12 pt-8 border-t t-border flex flex-col md:flex-row justify-between items-center"
      >
        <p class="text-sm t-text-muted">
          &copy; {{ currentYear }} HOA Connect. All rights reserved.
        </p>

        <!-- Social Links (Optional) -->
        <div class="flex gap-4 mt-4 md:mt-0 hidden">
          <a
            href="#"
            class="t-text-muted hover:t-text transition"
            aria-label="Twitter"
          >
            <Icon name="i-lucide-twitter" class="w-5 h-5" />
          </a>
          <a
            href="#"
            class="t-text-muted hover:t-text transition"
            aria-label="LinkedIn"
          >
            <Icon name="i-lucide-linkedin" class="w-5 h-5" />
          </a>
          <a
            href="#"
            class="t-text-muted hover:t-text transition"
            aria-label="Facebook"
          >
            <Icon name="i-lucide-facebook" class="w-5 h-5" />
          </a>
        </div>
      </div>
    </div>
  </footer>
</template>
