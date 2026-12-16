<!--
  The contact section's "closing" look, as 1033lenox.com ends: the gallery's
  photos in a strip, then a last word over a darkened photo, the address, and
  the inquiry button. Without a photo it is a plain dark band. Always light on
  dark, in every style and mode.
-->
<template>
  <div>
    <OrgLandingPhotoStrip v-if="strip" :slug="slug" :gallery="strip" :name="organization?.name" />
    <section id="contact" class="landing-closing landing-section overflow-hidden px-6 lg:px-16 py-32 lg:py-40">
      <img v-if="photo" :src="photo" alt="" class="landing-closing__photo" loading="lazy" decoding="async" />
      <div class="relative max-w-3xl mx-auto text-center">
        <h2 class="landing-title [--landing-title-max:3.5rem] whitespace-pre-line mb-8 reveal">{{ block.title || "Get in Touch" }}</h2>
        <p v-if="block.body" class="text-[1.0625rem] leading-relaxed t-text-secondary whitespace-pre-line mb-12 reveal">{{ block.body }}</p>
        <div class="landing-rule mx-auto mb-12 reveal" />
        <p v-if="address" class="text-sm tracking-wide uppercase t-text-secondary mb-12 reveal">{{ address }}</p>
        <div v-if="inquiry" class="reveal">
          <!-- allow-raw-button: public landing site: carries the community's theme -->
          <button type="button" class="landing-cta" @click="$emit('inquire', 'general')">Send an inquiry</button>
        </div>
        <p v-if="phone || email" class="mt-10 flex flex-wrap items-center justify-center gap-x-8 gap-y-1 text-sm reveal">
          <a v-if="phone" :href="`tel:${phone}`" class="landing-closing__link">{{ phone }}</a>
          <a v-if="email" :href="`mailto:${email}`" class="landing-closing__link break-all">{{ email }}</a>
        </p>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import type { LandingBlock, LandingGalleryConfig } from "#core/shared/utils/landing";
import OrgLandingPhotoStrip from "./LandingPhotoStrip.vue";

const props = defineProps<{
  block: LandingBlock;
  organization?: Record<string, any> | null;
  slug: string;
  /** The gallery to run as a strip above, or null for none. */
  strip?: LandingGalleryConfig | null;
  /** The community takes inquiries here. */
  inquiry?: boolean;
  phone?: string | null;
  email?: string | null;
}>();
defineEmits<{ (e: "inquire", category: string): void }>();

const config = useRuntimeConfig();
const photo = computed(() => {
  const id = props.block.images?.[0]?.file;
  return id ? `${config.public.directus.url}/assets/${id}?width=1920&quality=75&format=webp` : "";
});

const address = computed(() => {
  const o = props.organization;
  const town = [o?.city, [o?.state, o?.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [o?.street_address, town].filter(Boolean).join(" · ");
});
</script>
