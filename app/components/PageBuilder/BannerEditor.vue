<!-- The banner (docs/spec-page-themes.md §2.3): it draws the page's own title and cover. -->
<script setup lang="ts">
import type { PageBannerBlock } from "#core/shared/pages/blocks";

const props = defineProps<{ block: PageBannerBlock }>();
// Edited in place, through a local handle (as LandingBuilderContentEditor does).
const b = computed(() => props.block);
</script>

<template>
  <div class="grid gap-3">
    <p class="text-sm t-text-muted">The banner shows the page's title over its cover photo. Change both in Page settings.</p>
    <div class="grid gap-1.5">
      <Label :for="`banner-eyebrow-${b.id}`">Line above the title</Label>
      <AppInput :id="`banner-eyebrow-${b.id}`" v-model="b.eyebrow" maxlength="60" />
    </div>
    <div class="grid gap-1.5">
      <Label :for="`banner-tagline-${b.id}`">Line below the title</Label>
      <AppInput :id="`banner-tagline-${b.id}`" v-model="b.tagline" maxlength="120" />
    </div>
  </div>
</template>
