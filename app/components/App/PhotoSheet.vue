<!--
  AppPhotoSheet — photos one at a time and large, in a sheet, with previous and
  next by button and by arrow key (docs/plan-ux-rollout.md W1.4: a request's
  photos). Generic: `photos` are { src, alt }. The large detent on a phone, a
  centred dialog at the desk.
-->
<script setup lang="ts">
export interface Photo {
  src: string;
  alt?: string;
}

const props = defineProps<{ photos: readonly Photo[]; title?: string }>();
const open = defineModel<boolean>("open", { required: true });
const index = defineModel<number>("index", { default: 0 });

const current = computed(() => props.photos[index.value] ?? props.photos[0] ?? null);
const many = computed(() => props.photos.length > 1);
const step = (by: number) => {
  const n = props.photos.length;
  if (n) index.value = (index.value + by + n) % n;
};
const onKey = (e: KeyboardEvent) => {
  if (e.key === "ArrowRight") step(1);
  else if (e.key === "ArrowLeft") step(-1);
};
</script>

<template>
  <AppBottomSheet
    v-model:open="open"
    :title="title ?? 'Photos'"
    :description="many ? `Photo ${index + 1} of ${photos.length}` : undefined"
    size="lg"
  >
    <div v-if="current" class="py-2" data-testid="photo-sheet" @keydown="onKey">
      <div class="photo-sheet__frame t-bg-subtle rounded-xl overflow-hidden">
        <img :src="current.src" :alt="current.alt || `Photo ${index + 1}`" class="size-full object-contain" />
      </div>
    </div>
    <template #footer>
      <AppButton v-if="many" type="button" variant="outline" aria-label="Previous photo" @click="step(-1)">
        <Icon name="lucide:chevron-left" class="size-4" />
      </AppButton>
      <AppButton v-if="many" type="button" variant="outline" aria-label="Next photo" @click="step(1)">
        <Icon name="lucide:chevron-right" class="size-4" />
      </AppButton>
      <AppButton type="button" @click="open = false">Done</AppButton>
    </template>
  </AppBottomSheet>
</template>

<style scoped>
.photo-sheet__frame {
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 4 / 3;
  max-height: 70vh;
}
</style>
