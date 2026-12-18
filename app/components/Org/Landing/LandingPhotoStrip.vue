<!--
  An edge-to-edge strip of the gallery's photos drifting sideways, as on
  1033lenox.com above its closing. Hover, focus or a press holds it still. With
  reduced motion it doesn't move: one set of photos, scrolled by hand.

  The photos load two at a time, and only once the strip is near. A photo's first
  request at a size makes Directus resize the original, and a whole gallery asked
  for at once stalled it for every site it serves (2026-12-15).
-->
<template>
  <div v-if="set.length" ref="root" class="landing-strip" role="group" :aria-label="`Photos of ${name || 'the community'}`" tabindex="0">
    <div class="landing-strip__track" :style="{ '--count': set.length }">
      <div v-for="copy in 2" :key="copy" class="landing-strip__set" :aria-hidden="copy === 2 || undefined">
        <div v-for="(img, i) in set" :key="i" :data-tone="img.tone || undefined" class="landing-strip__frame" :class="i >= photos.length ? 'landing-strip__frame--repeat' : ''">
          <img
            v-if="loaded.has(img.id)"
            :src="src(img.id)"
            :alt="copy === 1 && i < photos.length ? img.title || '' : ''"
            class="size-full object-cover"
            decoding="async"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { assetImageUrl } from "#core/shared/asset-url";
import type { LandingGalleryConfig } from "#core/shared/utils/landing";

const props = defineProps<{ slug: string; gallery?: LandingGalleryConfig | null; name?: string }>();
const config = useRuntimeConfig();
const src = (id: string) => assetImageUrl(config.public.directus.url, id, "card");

const images = await useLandingGalleryImages(
  () => props.slug,
  () => props.gallery
);

/** Photos in one set: enough to pass the widest screen. More are left out; fewer repeat. */
const IN_SET = 12;
const AT_ONCE = 2;

const loaded = ref(new Set<string>());
const failed = ref(new Set<string>());
const photos = computed(() => images.value.slice(0, IN_SET).filter((p) => !failed.value.has(p.id)));
const set = computed(() =>
  photos.value.length ? Array.from({ length: Math.ceil(IN_SET / photos.value.length) }, () => photos.value).flat() : []
);

const root = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;
let gone = false;

function load(id: string) {
  return new Promise<void>((done) => {
    const img = new Image();
    img.onload = () => (loaded.value.add(id), done());
    img.onerror = () => (failed.value.add(id), done());
    img.src = src(id);
  });
}
async function loadAll() {
  const queue = photos.value.map((p) => p.id);
  const worker = async () => {
    for (let id = queue.shift(); id && !gone; id = queue.shift()) await load(id);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}
onMounted(() => {
  if (!root.value) return;
  observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      observer?.disconnect();
      void loadAll();
    },
    { rootMargin: "400px" }
  );
  observer.observe(root.value);
});
onBeforeUnmount(() => {
  gone = true;
  observer?.disconnect();
});
</script>

<style scoped>
.landing-strip {
  overflow: hidden;
}
.landing-strip__track,
.landing-strip__set {
  display: flex;
  width: max-content;
}
.landing-strip__track {
  animation: landing-strip-drift calc(var(--count) * 4s) linear infinite;
}
.landing-strip:is(:hover, :focus-visible, :active) .landing-strip__track {
  animation-play-state: paused;
}
.landing-strip__frame {
  height: 180px;
  aspect-ratio: 4 / 3;
  /* A margin, not a gap, so that each set is exactly half the track. */
  margin-right: 2px;
  background: var(--theme-bg-tertiary);
}
@media (min-width: 640px) {
  .landing-strip__frame {
    height: 250px;
  }
}
@keyframes landing-strip-drift {
  to {
    transform: translateX(-50%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .landing-strip {
    overflow-x: auto;
  }
  .landing-strip__track {
    animation: none;
  }
  .landing-strip__set[aria-hidden],
  .landing-strip__frame--repeat {
    display: none;
  }
}
</style>
