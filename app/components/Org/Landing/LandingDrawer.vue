<!--
  Glass side drawer for the public landing (imitates 1033lenox.com's NavDrawer).
  A frosted hamburger button (top-right) slides in a right-hand panel with:
    • Explore — anchors to the public landing's sections.
    • The member portal — the resident-portal sections shown as LOCKED links for
      logged-out visitors, so they sense a full portal/website behind the page.
    • Footer — log in / request access / create account (or portal when signed in).
  Closes on link click, scrim, or Escape.
-->
<template>
  <div>
    <!-- Trigger — a wide two-line mark, no background (imitates 1033lenox). -->
    <!-- allow-raw-button: public landing site: carries the community's theme -->
    <button
      type="button"
      class="landing-menu-btn"
      aria-label="Open menu"
      @click="open = true"
    >
      <span class="landing-menu-btn__lines"><span /><span /></span>
    </button>

    <!-- "#teleports" is the one target Nuxt renders on the server; "body" mismatched on hydration. -->
    <Teleport to="#teleports">
      <!-- Scrim -->
      <Transition name="landing-fade">
        <div v-if="open" class="fixed inset-0 z-[60] bg-black/40" @click="open = false" />
      </Transition>

      <!-- Panel -->
      <aside
        class="landing-drawer fixed top-0 right-0 z-[61] h-full w-[88%] max-w-sm sm:max-w-md flex flex-col t-text transition-transform duration-300 ease-out"
        :class="open ? 'translate-x-0 is-open' : 'translate-x-full'"
        :style="{ '--n': navCount }"
        role="dialog"
        aria-modal="true"
      >
        <div class="flex items-center justify-between px-5 h-16 border-b t-border">
          <span class="text-sm uppercase tracking-ultra-wide truncate">{{ organization?.name }}</span>
          <!-- allow-raw-button: public landing site: carries the community's theme -->
          <button
            type="button"
            class="inline-flex items-center justify-center w-9 h-9 t-text-secondary hover:t-text transition-colors"
            aria-label="Close menu"
            @click="open = false"
          >
            <Icon name="lucide:x" class="w-5 h-5" />
          </button>
        </div>

        <nav class="flex-1 overflow-y-auto px-5 py-6">
          <!-- Explore (public sections) -->
          <p class="px-3 mb-2 text-[10px] uppercase tracking-[0.22em] t-text-muted">Explore</p>
          <ul class="landing-drawer__list space-y-0.5">
            <li v-for="(link, i) in links" :key="link.label" :style="{ '--i': i }">
              <component
                :is="link.to ? NuxtLink : 'a'"
                v-bind="link.to ? { to: link.to } : { href: link.href }"
                class="landing-drawer__link flex items-center gap-3 px-3 py-3 rounded-lg text-[11px] uppercase tracking-[0.3em] t-text-secondary hover:t-bg-subtle transition-colors"
                @click="open = false"
              >
                <Icon v-if="link.icon" :name="link.icon" class="w-4 h-4 opacity-80" />
                {{ link.label }}
              </component>
            </li>
          </ul>

          <!-- The member portal — locked, hinting the full site behind the landing.
               (PublicLanding only renders for non-members, so a logged-in viewer
               here isn't a member yet — point them at "request access".) -->
          <template v-if="portalLinks.length">
            <p class="px-3 mt-7 mb-2 text-[10px] uppercase tracking-[0.22em] t-text-muted">
              {{ memberNoun.singular }} portal
            </p>
            <ul class="landing-drawer__list space-y-0.5">
              <li v-for="(p, i) in portalLinks" :key="p.key" :style="{ '--i': links.length + i }">
                <a
                  :href="lockHref"
                  class="landing-drawer__link flex items-center gap-3 px-3 py-3 rounded-lg text-[11px] uppercase tracking-[0.3em] t-text-muted hover:t-text-secondary hover:t-bg-subtle transition-colors"
                  @click="open = false"
                >
                  <Icon :name="p.icon" class="w-4 h-4 opacity-60" />
                  {{ p.label }}
                  <Icon name="lucide:lock" class="w-3.5 h-3.5 ml-auto opacity-50" />
                </a>
              </li>
            </ul>
            <p class="px-3 mt-3 text-[11px] normal-case tracking-normal t-text-muted leading-relaxed">
              <template v-if="user">Request access to unlock the full {{ memberNoun.plural.toLowerCase() }} portal — documents, payments, meetings and more.</template>
              <template v-else>Sign in to unlock the full {{ memberNoun.plural.toLowerCase() }} portal — documents, payments, meetings and more.</template>
            </p>
          </template>
        </nav>

        <!-- Footer actions -->
        <div class="px-5 py-5 border-t t-border space-y-2.5">
          <a
            v-if="user"
            href="/dashboard"
            class="landing-cta-primary flex items-center justify-center gap-2 w-full px-4 py-3 rounded-[2px] text-sm uppercase tracking-wide font-medium"
          >
            <Icon name="lucide:layout-dashboard" class="w-4 h-4" />
            {{ memberNoun.singular }} portal
          </a>
          <template v-else>
            <a
              href="/auth/login"
              class="landing-cta-primary flex items-center justify-center gap-2 w-full px-4 py-3 rounded-[2px] text-sm uppercase tracking-wide font-medium"
              @click="open = false"
            >
              <Icon name="lucide:log-in" class="w-4 h-4" />
              {{ memberNoun.singular }} login
            </a>
            <div class="grid grid-cols-2 gap-2.5">
              <NuxtLink
                :to="`/${slug}/request-join`"
                class="landing-cta-secondary flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-[2px] text-xs uppercase tracking-wide transition-colors"
                @click="open = false"
              >
                <Icon name="lucide:key-round" class="w-3.5 h-3.5" />
                Request access
              </NuxtLink>
              <NuxtLink
                :to="`/${slug}/signup`"
                class="landing-cta-secondary flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-[2px] text-xs uppercase tracking-wide transition-colors"
                @click="open = false"
              >
                <Icon name="lucide:user-plus" class="w-3.5 h-3.5" />
                Create account
              </NuxtLink>
            </div>
          </template>
        </div>
      </aside>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { NuxtLink } from "#components";

const props = defineProps<{
  organization: any;
  slug: string;
  user?: any;
  hasAmenities?: boolean;
  hasListings?: boolean;
  hasFaq?: boolean;
}>();

const open = ref(false);

// Shared nav model (explore anchors, locked portal links, terminology, lockHref).
const { memberNoun, lockHref, exploreLinks: links, portalLinks } = useLandingNav({
  organization: () => props.organization,
  slug: () => props.slug,
  user: () => props.user,
  hasAmenities: () => props.hasAmenities,
  hasListings: () => props.hasListings,
  hasFaq: () => props.hasFaq,
});

// Total menu item count drives a count-scaled stagger (quick regardless of size).
const navCount = computed(() => links.value.length + portalLinks.value.length);

// Close on Escape.
const onKey = (e: KeyboardEvent) => {
  if (e.key === "Escape") open.value = false;
};
onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));
</script>

<style scoped>
.landing-fade-enter-active,
.landing-fade-leave-active {
  transition: opacity 0.25s ease;
}
.landing-fade-enter-from,
.landing-fade-leave-to {
  opacity: 0;
}

/* Menu links use the default sans (kept legible at small sizes); the editorial
   serif is reserved for headings/eyebrows, not nav links. */

/* Wide two-line menu mark — no background; color flips to dark via the header's
   --scrolled rule (LandingNav) when the frosted bar fades in. */
.landing-menu-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 40px;
  background: none;
  border: 0;
  color: #fff;
  cursor: pointer;
}
.landing-menu-btn__lines {
  position: relative;
  width: 40px;
  height: 9px;
}
.landing-menu-btn__lines > span {
  position: absolute;
  left: 0;
  width: 100%;
  height: 1.5px;
  border-radius: 2px;
  background: currentColor;
  transition: transform 0.25s ease;
}
.landing-menu-btn__lines > span:nth-child(1) {
  top: 0;
}
.landing-menu-btn__lines > span:nth-child(2) {
  bottom: 0;
}

/* Footer CTAs — square (classic) frosted-glass, matching the public page's
   glass buttons. Primary reads stronger via a denser frost. */
.landing-cta-primary,
.landing-cta-secondary {
  color: #fff;
  -webkit-backdrop-filter: blur(var(--landing-blur-cta));
  backdrop-filter: blur(var(--landing-blur-cta));
  transition: background 0.2s ease;
}
.landing-cta-primary {
  background: rgba(255, 255, 255, 0.16);
  border: 1px solid rgba(255, 255, 255, 0.3);
}
.landing-cta-primary:hover {
  background: rgba(255, 255, 255, 0.24);
}
.landing-cta-secondary {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.2);
}
.landing-cta-secondary:hover {
  background: rgba(255, 255, 255, 0.14);
}
/* Reduce Transparency / Increase Contrast: no frost. The drawer behind is
   already opaque under the same settings, so the fills can stay. */
@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
  .landing-cta-primary,
  .landing-cta-secondary {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}

/* Editorial staggered entrance — mirrors 1033lenox.com's NavDrawer: items
   start nudged right + faded, then settle one after another once the panel is
   open. The per-item index (--i, set inline and continuous across both lists)
   drives the delay, so the cascade covers ANY number of menu items in BOTH
   directions; capped so a very long menu still settles promptly. */
.landing-drawer__list > li {
  opacity: 0;
  transform: translateX(36px);
  transition:
    opacity 0.4s cubic-bezier(0.23, 1, 0.32, 1),
    transform 0.4s cubic-bezier(0.23, 1, 0.32, 1);
  /* Count-scaled stagger: the whole cascade fits a fixed ~0.3s window, so it
     stays snappy and sequential whether there are 4 items or 24. */
  transition-delay: calc(var(--i, 0) / var(--n, 1) * 0.3s);
}
.landing-drawer.is-open .landing-drawer__list > li {
  opacity: 1;
  transform: translateX(0);
}

@media (prefers-reduced-motion: reduce) {
  .landing-drawer__list > li {
    opacity: 1;
    transform: none;
    transition: none;
  }
}
</style>
