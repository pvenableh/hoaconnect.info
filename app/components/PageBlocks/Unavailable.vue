<script setup lang="ts">
/**
 * What a page address shows when the read answers 404 (docs/spec-pages.md,
 * "Who sees a page"): an unknown page, a draft, another community's, and one
 * this viewer may not open all read the same, so nothing here says whether
 * the page exists.
 */
defineProps<{ homeHref: string; homeLabel: string }>();
</script>

<template>
  <div class="min-h-[60vh] flex items-center justify-center px-6 py-16" data-testid="page-unavailable">
    <AppEmptyState
      icon="lucide:file-question"
      title="This page isn't available"
      description="The link may be out of date, or the page may not be shared with you."
    >
      <template #actions>
        <AppButton as-child>
          <NuxtLink :to="homeHref">{{ homeLabel }}</NuxtLink>
        </AppButton>
      </template>
    </AppEmptyState>
  </div>
</template>
