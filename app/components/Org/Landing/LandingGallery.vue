<!--
  Full-bleed editorial image gallery (swiper) for the landing narrative. Images
  come either from a hand-picked list of Directus file ids (source: "manual") or
  live from one of the org's storage folders (source: "folder", via
  /api/landing/gallery). Self-hides when there are no images. Wrapped in the
  numbered editorial shell; the swiper itself is client-only with an SSR grid
  fallback so images still render without JS.
-->
<template>
  <OrgLandingNarrativeSection
    v-if="images.length"
    id="gallery"
    :number="number"
    :numbered="numbered"
    :alt="alt"
    eyebrow="Gallery"
    :title="gallery?.caption || 'A Closer Look'"
    full-bleed
  >
    <div class="reveal">
      <ClientOnly>
        <Swiper
          :modules="modules"
          :slides-per-view="1.15"
          :centered-slides="true"
          :space-between="16"
          :loop="images.length > 2"
          :grab-cursor="true"
          :keyboard="{ enabled: true }"
          :autoplay="{ delay: 4200, disableOnInteraction: true }"
          :pagination="{ clickable: true }"
          :breakpoints="{ 768: { slidesPerView: 1.6, spaceBetween: 24 } }"
          class="landing-gallery"
        >
          <SwiperSlide v-for="(img, i) in images" :key="i" class="landing-gallery__slide" :data-tone="img.tone || undefined">
            <img
              :src="imgUrl(img.id)"
              :alt="img.title || `${organizationName} — image ${i + 1}`"
              class="landing-gallery__img"
              loading="lazy"
              decoding="async"
            />
          </SwiperSlide>
        </Swiper>

        <!-- SSR / no-JS fallback: a simple peeking row of the first few images. -->
        <template #fallback>
          <div class="flex gap-4 overflow-x-auto px-6 lg:px-16 pb-2">
            <img
              v-for="(img, i) in images.slice(0, 4)"
              :key="i"
              :src="imgUrl(img.id)"
              :alt="img.title || organizationName"
              class="h-64 sm:h-80 w-auto object-cover rounded-sm shrink-0"
              loading="lazy"
            />
          </div>
        </template>
      </ClientOnly>
    </div>
  </OrgLandingNarrativeSection>
</template>

<script setup>
import { Swiper, SwiperSlide } from "swiper/vue";
import { Autoplay, Keyboard, Pagination, A11y } from "swiper/modules";
import "swiper/css";
import "swiper/css/pagination";
import OrgLandingNarrativeSection from "./LandingNarrativeSection.vue";

const props = defineProps({
  slug: { type: String, required: true },
  gallery: { type: Object, default: null },
  organizationName: { type: String, default: "" },
  number: { type: String, default: "" },
  numbered: { type: Boolean, default: true },
  alt: { type: Boolean, default: false },
});

const config = useRuntimeConfig();
const modules = [Autoplay, Keyboard, Pagination, A11y];

const images = await useLandingGalleryImages(
  () => props.slug,
  () => props.gallery
);

const imgUrl = (id) =>
  `${config.public.directus.url}/assets/${id}?width=1400&height=1000&fit=cover&quality=80`;
</script>

<style scoped>
.landing-gallery {
  padding-bottom: 2.5rem; /* room for pagination bullets */
}
.landing-gallery__slide {
  height: auto;
}
.landing-gallery__img {
  display: block;
  width: 100%;
  aspect-ratio: 7 / 5;
  object-fit: cover;
  border-radius: 2px;
  background: color-mix(in srgb, var(--theme-text-primary) 6%, transparent);
}
/* Full muted, not muted at half opacity: at 0.5 the resting dots were about
   2:1 on the dark looks' ground, under the 3:1 a position marker needs. The
   active dot is still told apart by the accent. */
.landing-gallery :deep(.swiper-pagination-bullet) {
  background: var(--theme-text-muted);
  opacity: 1;
}
.landing-gallery :deep(.swiper-pagination-bullet-active) {
  background: var(--theme-accent-primary);
  opacity: 1;
}
/* Modern theme rounds the gallery imagery to match its iOS card language. */
html.theme-modern-light .landing-gallery__img,
html.theme-modern-dark .landing-gallery__img {
  border-radius: 1rem;
}
</style>
