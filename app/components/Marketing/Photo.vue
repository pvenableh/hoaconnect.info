<!--
  A photograph in a fixed frame, with the place named in small tracked capitals.
  Shown as it is: no tint. The image drifts inside the frame with the scroll (useMarketingMotion). Width and height are required so the page does not
  jump while it loads. (NuxtImg is installed but not used anywhere in the
  project yet, so this is a plain img; the file is already webp.)
  Slot state: with no `src` the frame is an empty panel in the page's secondary
  ground that says "Photo to come" and describes the shot, so a real file goes
  in later by adding its src in marketing-copy.ts.
-->
<template>
  <figure
    v-if="src"
    class="relative m-0 overflow-hidden t-bg-alt"
    data-mk-photo
    :style="{ height }"
  >
    <img
      :src="src"
      :alt="alt"
      :width="width"
      :height="height_"
      :loading="eager ? 'eager' : 'lazy'"
      decoding="async"
      class="mk-img absolute left-0 w-full object-cover"
    />
    <figcaption
      v-if="caption"
      class="absolute left-6 bottom-4 text-[11px] uppercase tracking-[0.2em] text-white [text-shadow:0_1px_8px_rgba(0,0,0,0.5)]"
    >
      {{ caption }}
    </figcaption>
  </figure>
  <figure
    v-else
    class="photo-slot m-0 flex items-center justify-center text-center p-6 t-bg-alt border t-border-secondary"
  >
    <div>
      <figcaption
        class="mb-2 text-xs uppercase tracking-[0.2em] t-text-tertiary"
      >
        Photo to come
      </figcaption>
      <p class="mx-auto max-w-[220px] text-sm t-text-secondary">
        {{ description }}
      </p>
    </div>
  </figure>
</template>

<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    /** Leave out to show the empty "Photo to come" panel. */
    src?: string;
    width?: number;
    height?: number;
    alt?: string;
    caption?: string;
    /** For the empty panel: what the shot will be. */
    description?: string;
    /** First screen: load at once instead of lazily. */
    eager?: boolean;
    /** The frame's height; the image fills it and is cropped, not stretched. */
    frameHeight?: string;
  }>(),
  {
    src: undefined,
    width: undefined,
    height: undefined,
    alt: "",
    caption: undefined,
    description: "",
    eager: false,
    frameHeight: "clamp(280px, 56vh, 620px)",
  }
);

const height_ = computed(() => props.height);
const height = computed(() => props.frameHeight);
</script>

<style scoped>
/* Oversized by the drift (28px each way) so no edge shows as it moves. */
.mk-img {
  top: -28px;
  height: calc(100% + 56px);
}
.photo-slot {
  border-radius: var(--theme-radius-lg);
  aspect-ratio: 16 / 9;
}
@media (min-width: 640px) {
  .photo-slot {
    aspect-ratio: 4 / 5;
  }
}
</style>
