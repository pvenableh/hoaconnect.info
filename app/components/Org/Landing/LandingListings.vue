<!--
  "Available units" — admin-curated real-estate links (settings.landing.listings),
  in the numbered section shell. With no photo and no price on any listing, the
  reference's compact link cards; otherwise unit cards, where a listing without a
  photo shows its ringed icon instead of an empty frame. Hides when empty.
-->
<template>
  <PageBlocksSection v-if="listings.length" id="listings" :head="head" :alt="alt" reveal>
    <!-- Sale/Rent filter (only when both kinds exist) -->
    <div v-if="showFilter" class="reveal mb-8 inline-flex rounded-full border t-border p-0.5">
      <!-- allow-raw-button: public landing site: carries the community's theme -->
      <button
        v-for="opt in FILTERS"
        :key="opt.key"
        type="button"
        class="px-4 py-1.5 rounded-full text-xs uppercase tracking-wide transition-colors"
        :class="filter === opt.key ? 't-text' : 't-text-muted hover:t-text'"
        :style="filter === opt.key ? 'background: var(--theme-accent-primary); color: var(--theme-text-inverse)' : ''"
        :aria-pressed="filter === opt.key"
        @click="filter = opt.key"
      >
        {{ opt.label }}
      </button>
    </div>

    <div
      class="grid grid-cols-1 gap-6 mb-8"
      :class="kind === 'compact' ? 'sm:grid-cols-3 sm:mt-4' : 'sm:grid-cols-2 lg:grid-cols-3'"
    >
      <a
        v-for="(l, i) in shown"
        :key="`${l.url}-${i}`"
        :href="l.url"
        target="_blank"
        rel="noopener noreferrer"
        class="landing-listing reveal"
        :class="kind === 'compact' ? 'sm:aspect-[4/3] items-center justify-center text-center p-6' : ''"
      >
        <template v-if="kind === 'compact'">
          <span class="landing-listing__ring shrink-0 mb-4"><Icon :name="l.icon || 'lucide:home'" class="w-5 h-5" /></span>
          <span class="text-sm font-medium t-text mb-1">{{ l.title }}</span>
          <span v-if="l.description" class="text-xs t-text-muted">{{ l.description }}</span>
          <span class="landing-listing__more mt-4">View listings →</span>
        </template>

        <template v-else>
          <img
            v-if="!listingShowsIcon(kind, l)"
            :src="imgUrl(l.image!)"
            :alt="l.title"
            class="w-full aspect-[4/3] object-cover"
          />
          <span v-else class="aspect-[4/3] flex items-center justify-center">
            <span class="landing-listing__ring"><Icon :name="l.icon || 'lucide:home'" class="w-5 h-5" /></span>
          </span>
          <span class="flex flex-1 flex-col p-5 border-t t-border-divider">
            <span class="text-xs uppercase tracking-wider t-text-tertiary mb-2">
              {{ l.type === "rental" ? "For Rent" : "For Sale" }}
            </span>
            <span class="t-heading text-xl t-text leading-snug">{{ l.title }}</span>
            <span v-if="l.description" class="mt-1 text-sm t-text-muted">{{ l.description }}</span>
            <span v-if="l.price" class="mt-2 font-medium t-text-secondary">{{ l.price }}</span>
            <span class="landing-listing__more mt-auto pt-4">View listing →</span>
          </span>
        </template>
      </a>
    </div>

    <p v-if="block?.tagline" class="landing-tagline reveal">{{ block.tagline }}</p>
  </PageBlocksSection>
</template>

<script setup lang="ts">
import { assetImageUrl } from "#core/shared/asset-url";
import { listingCardKind, listingShowsIcon, type LandingBlock, type LandingListing } from "#core/shared/utils/landing";

const props = defineProps<{
  listings: LandingListing[];
  /** The block itself, which may carry a label, title, body and tagline. */
  block?: LandingBlock;
  /** Its place in the page's numbered sequence. */
  number?: string;
  alt?: boolean;
}>();
const config = useRuntimeConfig();

const head = computed(() => ({
  number_label: props.number,
  category: props.block?.category || "Availability",
  title: props.block?.title || "Available Units",
  body: props.block?.body,
}));

const listings = computed(() => props.listings || []);
const kind = computed(() => listingCardKind(listings.value));
const imgUrl = (id: string) => assetImageUrl(config.public.directus.url, id, "card");

// Sale/Rent filter — only offered when the org has both kinds.
type Filter = "all" | "sale" | "rental";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "sale", label: "For Sale" },
  { key: "rental", label: "For Rent" },
];
const filter = ref<Filter>("all");
const showFilter = computed(() => new Set(listings.value.map((l) => l.type)).size > 1);
const shown = computed(() =>
  filter.value === "all" ? listings.value : listings.value.filter((l) => l.type === filter.value)
);
</script>
