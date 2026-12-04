<script setup lang="ts">
/**
 * An option's images, one at a time and large, with previous and next
 * (docs/spec-decisions.md, "Pages": "an image gallery (lightbox)"). The images
 * are record files served by the asset proxy, sized by its transforms.
 */
import type { DecisionFileOut } from "#core/shared/decisions/files";

const props = defineProps<{ images: readonly DecisionFileOut[]; title: string }>();
const open = defineModel<boolean>("open", { required: true });
const index = defineModel<number>("index", { default: 0 });

const current = computed(() => props.images[index.value] ?? props.images[0] ?? null);
const many = computed(() => props.images.length > 1);
const step = (by: number) => {
  const n = props.images.length;
  if (n) index.value = (index.value + by + n) % n;
};
const onKey = (e: KeyboardEvent) => {
  if (e.key === "ArrowRight") step(1);
  else if (e.key === "ArrowLeft") step(-1);
};
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="title" :description="many ? `Image ${index + 1} of ${images.length}` : undefined" size="lg">
    <div v-if="current" class="py-2" tabindex="-1" @keydown="onKey">
      <div class="lightbox-frame t-bg-subtle rounded-xl overflow-hidden">
        <img :src="`${current.url}?width=1600&fit=inside`" :alt="current.title || `${title}, image ${index + 1}`" class="size-full object-contain" />
      </div>
    </div>
    <template #footer>
      <AppButton v-if="many" type="button" variant="outline" aria-label="Previous image" @click="step(-1)">
        <Icon name="lucide:chevron-left" class="size-4" />
      </AppButton>
      <AppButton v-if="many" type="button" variant="outline" aria-label="Next image" @click="step(1)">
        <Icon name="lucide:chevron-right" class="size-4" />
      </AppButton>
      <AppButton type="button" @click="open = false">Done</AppButton>
    </template>
  </AppBottomSheet>
</template>

<style scoped>
.lightbox-frame {
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 4 / 3;
  max-height: 70vh;
}
</style>
