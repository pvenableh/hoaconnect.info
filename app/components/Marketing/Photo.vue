<!--
  A photograph in a fixed frame, with the place named in small tracked capitals.
  Shown as it is: no tint. Width and height are required so the page does not
  jump while it loads. (NuxtImg is installed but not used anywhere in the
  project yet, so this is a plain img; the file is already webp.)
-->
<template>
  <figure class="relative m-0 overflow-hidden t-bg-alt" :style="{ height }">
    <img
      :src="src"
      :alt="alt"
      :width="width"
      :height="height_"
      :loading="eager ? 'eager' : 'lazy'"
      decoding="async"
      class="absolute inset-0 w-full h-full object-cover"
    />
    <figcaption
      v-if="caption"
      class="absolute left-6 bottom-4 text-[11px] uppercase tracking-[0.2em] text-white [text-shadow:0_1px_8px_rgba(0,0,0,0.5)]"
    >
      {{ caption }}
    </figcaption>
  </figure>
</template>

<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    src: string;
    width: number;
    height: number;
    alt: string;
    caption?: string;
    /** First screen: load at once instead of lazily. */
    eager?: boolean;
    /** The frame's height; the image fills it and is cropped, not stretched. */
    frameHeight?: string;
  }>(),
  { caption: undefined, eager: false, frameHeight: "clamp(280px, 56vh, 620px)" }
);

const height_ = computed(() => props.height);
const height = computed(() => props.frameHeight);
</script>
