<!-- The close (plan §3.9): the waitlist form over the building photograph, under the dark wash so the white type passes contrast. -->
<template>
  <section :id="copy.id" class="relative overflow-hidden mk-wash-ground t-text-inverse">
    <img
      :src="copy.photo"
      alt=""
      width="2400"
      height="1800"
      loading="lazy"
      decoding="async"
      class="absolute inset-0 w-full h-full object-cover"
    />
    <div class="absolute inset-0 mk-wash-close" />
    <div class="relative max-w-3xl mx-auto px-4 sm:px-6 py-24 lg:py-32 text-center">
      <h2
        class="t-heading font-light tracking-tight leading-[1.05] mb-10 text-[clamp(2.25rem,6vw,4.5rem)]"
      >
        {{ copy.headline }}
      </h2>
      <MarketingWaitlistForm class="mx-auto text-left t-text" source-page="home" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { MARKETING_CLOSE as copy } from "~/config/marketing-copy";
</script>
