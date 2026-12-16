<script setup lang="ts">
/**
 * LegalDocument: the reading page for the Privacy Policy and the Terms of
 * Service (`/privacy`, `/terms`).
 *
 * Public on every host: signed out, signed in, the app host and a community's
 * own domain. It wears the workspace theme in the reader's light or dark, like
 * the sign-in pages, and has no dock or nav. The page supplies the sections;
 * this supplies the wordmark, the title, the date, a contents list, the
 * measure the text is set to, and a foot that links the other document.
 */
import { isMarketingHost } from "#core/shared/domains/host";

defineProps<{
  title: string;
  /** "December 3, 2026": when this version took effect. */
  effective: string;
  sections: { id: string; label: string }[];
  other: { to: string; label: string };
}>();

// On the marketing host these two pages are part of the public site: they wear
// the marketing look and carry the shared header and footer. On a community's
// own domain nothing changes (no platform chrome, the workspace appearance).
const config = useRuntimeConfig();
const host = import.meta.client ? window.location.host : useRequestURL({ xForwardedHost: true }).host;
const onMarketingHost = isMarketingHost(host, config.public.mainDomain as string | undefined);

if (onMarketingHost) useMarketingLook();
else useWorkspaceAppearance();
</script>

<template>
  <div :class="onMarketingHost ? 'legal t-bg t-text min-h-screen' : 'legal t-bg t-text min-h-screen px-4 pb-16 pt-10 sm:pt-14'">
    <MarketingHeader v-if="onMarketingHost" :section-links="false" />
    <div :class="['mx-auto max-w-2xl', onMarketingHost ? 'px-4 pb-16 pt-10 sm:pt-14' : '']">
      <NuxtLink v-if="!onMarketingHost" to="/" class="inline-block transition hover:opacity-80">
        <span class="text-xl font-semibold uppercase tracking-extra-wide t-text">
          <span class="font-light">HOA</span>Connect
        </span>
      </NuxtLink>

      <header :class="onMarketingHost ? 'mb-8' : 'mt-10 mb-8'">
        <h1 class="type-display t-text">{{ title }}</h1>
        <p class="type-meta t-text-muted mt-2">Effective {{ effective }}</p>
      </header>

      <!-- Collapsed by default: fourteen 44px rows would fill a phone's first
           screen before a word of the document. -->
      <details class="legal__contents ios-card mb-10">
        <summary class="legal__summary text-sm font-medium t-text">
          Contents
          <span class="t-text-muted font-normal">{{ sections.length }} sections</span>
          <Icon name="i-lucide-chevron-down" class="legal__chevron size-4 t-text-muted" />
        </summary>
        <ol class="px-5 pb-4">
          <li v-for="(s, i) in sections" :key="s.id">
            <a :href="`#${s.id}`" class="legal__toc-link text-sm t-text">
              <span class="t-text-muted tabular-nums">{{ i + 1 }}.</span> {{ s.label }}
            </a>
          </li>
        </ol>
      </details>

      <article class="legal__body">
        <slot />
      </article>

      <footer class="mt-14 pt-6 border-t t-border flex flex-wrap items-center gap-x-6 gap-y-2 text-sm t-text-muted">
        <NuxtLink :to="other.to" class="legal__foot-link hover:t-text">{{ other.label }}</NuxtLink>
        <a href="mailto:support@hoaconnect.info" class="legal__foot-link hover:t-text">support@hoaconnect.info</a>
        <NuxtLink to="/" class="legal__foot-link hover:t-text">HOA Connect</NuxtLink>
      </footer>
    </div>
    <MarketingFooter v-if="onMarketingHost" />
  </div>
</template>

<style scoped>
.legal__toc-link,
.legal__foot-link {
  display: inline-flex;
  align-items: center;
  min-height: 2.75rem;
  gap: 0.375rem;
}
@media (min-width: 768px) {
  .legal__toc-link,
  .legal__foot-link {
    min-height: 2rem;
  }
}
.legal__summary {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 3rem;
  padding: 0 1.25rem;
  cursor: pointer;
  list-style: none;
}
.legal__summary::-webkit-details-marker {
  display: none;
}
.legal__chevron {
  margin-left: auto;
  transition: transform var(--motion-fast, 160ms) ease;
}
.legal__contents[open] .legal__chevron {
  transform: rotate(180deg);
}
.legal__toc-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>

<style>
/* The document's own text, set for reading: one measure, a steady rhythm.
   Unscoped so it reaches the page's slotted markup; the class keeps it here.
   Headings take the app's type scale on the elements themselves
   (type-section for h2, type-card for h3). */
.legal__body section {
  scroll-margin-top: 1.5rem;
  margin-top: 2.5rem;
}
.legal__body section:first-child {
  margin-top: 0;
}
.legal__body h2 {
  margin-bottom: 0.75rem;
}
.legal__body h3 {
  margin-top: 1.25rem;
  margin-bottom: 0.5rem;
}
.legal__body p,
.legal__body li {
  font-size: 1rem;
  line-height: 1.65;
  color: var(--theme-text-secondary);
}
.legal__body p + p,
.legal__body p + ul,
.legal__body ul + p {
  margin-top: 0.75rem;
}
.legal__body ul {
  list-style: disc;
  padding-left: 1.25rem;
}
.legal__body li + li {
  margin-top: 0.375rem;
}
.legal__body a {
  color: var(--theme-accent-primary);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.legal__body strong {
  font-weight: 600;
  color: var(--theme-text-primary);
}
</style>
