<template>
  <div v-if="logoUrl || iconUrl || headerUrl" class="mt-6 space-y-3" data-brand-mark-preview>
    <p class="text-sm font-medium">Where they show</p>
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
      <figure class="space-y-2">
        <!-- allow-nested-box: a stand-in for the app header, where the mark is seen -->
        <div class="flex h-20 items-center justify-center rounded-lg border px-4" :class="headerUrl ? 'bg-muted-foreground' : 'bg-background'">
          <img v-if="topUrl" :src="topUrl" alt="" class="h-9 w-auto max-w-full object-contain" >
          <span v-else class="truncate text-sm font-medium">{{ name }}</span>
        </div>
        <figcaption class="text-xs text-muted-foreground">App header: {{ headerUrl ? "header image" : squareSource }}</figcaption>
      </figure>

      <figure v-if="squareUrl" class="space-y-2">
        <!-- allow-nested-box: a stand-in for the switcher, where the mark is seen -->
        <div class="flex h-20 items-center justify-center gap-2 rounded-lg border bg-background px-4">
          <span class="h-8 w-8 shrink-0 overflow-hidden rounded-full bg-muted">
            <img :src="squareUrl" alt="" class="h-full w-full object-cover" data-preview="switcher" >
          </span>
          <span class="truncate text-sm">{{ name }}</span>
        </div>
        <figcaption class="text-xs text-muted-foreground">Community switcher: {{ squareSource }}</figcaption>
      </figure>

      <figure v-if="squareUrl" class="space-y-2">
        <!-- allow-nested-box: a stand-in for the Home Screen, where the icon is seen -->
        <div class="flex h-20 items-center justify-center rounded-lg border bg-muted px-4">
          <!-- allow-color-literal: the Home Screen tile is drawn on white in every theme
               (core/server/api/app-icon). -->
          <span class="flex h-14 w-14 items-center justify-center overflow-hidden rounded-xl bg-white">
            <img
              :src="squareUrl"
              alt=""
              :class="iconUrl ? 'h-full w-full object-cover' : 'h-4/5 w-4/5 object-contain'"
              data-preview="home-screen"
            >
          </span>
        </div>
        <figcaption class="text-xs text-muted-foreground">Home Screen: {{ squareSource }}</figcaption>
      </figure>
    </div>
    <p v-if="hint" role="status" class="text-sm text-warning" data-icon-hint>{{ hint }}</p>
  </div>
</template>

<script setup lang="ts">
/** The logo and icon as the app draws them, before they're saved, with a hint when a shape won't fit. */
import { iconHint, type MarkSize } from "#core/shared/branding/mark-shape";

const props = defineProps<{
  logoUrl: string | null;
  iconUrl: string | null;
  headerUrl?: string | null;
  name: string;
}>();

const squareUrl = computed(() => (props.iconUrl || props.logoUrl) as string);
/** The top of the app: the header image, else the icon, else the logo (App/Nav.vue). */
const topUrl = computed(() => props.headerUrl || squareUrl.value);
const squareSource = computed(() => (props.iconUrl ? "icon" : "logo, no icon set"));

/** An image's own size, in the browser only; null until it loads or if it can't. */
function useImageSize(url: () => string | null) {
  const size = ref<MarkSize | null>(null);
  watch(
    url,
    (src) => {
      size.value = null;
      if (!src || import.meta.server) return;
      const img = new Image();
      img.onload = () => {
        if (url() === src) size.value = { width: img.naturalWidth, height: img.naturalHeight };
      };
      img.src = src;
    },
    { immediate: true }
  );
  return size;
}
const logoSize = useImageSize(() => props.logoUrl);
const iconSize = useImageSize(() => props.iconUrl);

const hint = computed(() =>
  iconHint({ hasLogo: !!props.logoUrl, hasIcon: !!props.iconUrl, logo: logoSize.value, icon: iconSize.value })
);
</script>
