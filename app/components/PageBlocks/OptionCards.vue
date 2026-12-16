<!--
  Option cards (docs/spec-page-themes.md §2.5), with an optional email vote:
  each open card ends in a mailto button. Nothing is recorded or sent by the app.
-->
<script setup lang="ts">
import { voteState, voteHref, type PageOptionCardsBlock } from "#core/shared/pages/blocks";

const props = defineProps<{ block: PageOptionCardsBlock; imageUrl: (id: string) => string }>();
const state = computed(() => (props.block.vote ? voteState(props.block.vote, new Date()) : null));
const when = (d: Date) => d.toLocaleString("en-US", { month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const COLUMNS: Record<number, string> = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3" };
const wide = computed(() => props.block.columns === 1);
</script>

<template>
  <div v-if="block.options.length">
    <div v-if="block.vote && state" class="mb-6 space-y-2" data-testid="vote-status">
      <p v-if="state.open && block.vote.note" class="text-sm t-text-secondary whitespace-pre-line">{{ block.vote.note }}</p>
      <!-- The date is written in the reader's own time zone. -->
      <ClientOnly>
        <p v-if="state.open && state.deadline" class="text-sm font-medium t-text">Voting closes {{ when(state.deadline) }}</p>
        <p v-else-if="!state.open" class="text-sm font-medium t-text">
          {{ state.deadline ? `Voting closed ${day(state.deadline)}` : "Voting is closed" }}
        </p>
      </ClientOnly>
    </div>
    <div class="grid grid-cols-1 gap-5" :class="COLUMNS[block.columns]">
      <article
        v-for="(o, i) in block.options"
        :key="i"
        class="page-card flex flex-col min-w-0 break-words"
        :class="[o.selected ? 'page-card--selected' : '', wide ? 'lg:flex-row' : '']"
      >
        <div v-if="o.images.length" class="grid gap-px" :class="[o.images.length > 1 ? 'grid-cols-2' : 'grid-cols-1', wide ? 'lg:w-1/2 lg:shrink-0 content-start' : '']">
          <img
            v-for="(img, n) in o.images"
            :key="n"
            :src="imageUrl(img.file)"
            :alt="img.alt"
            loading="lazy"
            class="w-full"
            :class="[o.images.length > 1 ? 'aspect-[3/4]' : 'aspect-[4/3]', img.fit === 'contain' ? 'object-contain' : 'object-cover']"
          />
        </div>
        <div class="flex flex-1 flex-col p-6 min-w-0">
          <div class="flex items-center justify-between gap-3 mb-2">
            <p v-if="o.eyebrow" class="page-label text-xs tracking-[0.15em] uppercase t-text-accent">{{ o.eyebrow }}</p>
            <AppBadge v-if="o.selected" variant="secondary" class="ml-auto">Chosen</AppBadge>
          </div>
          <h3 class="landing-heading text-2xl leading-snug">{{ o.title }}</h3>
          <p v-if="o.text" class="mt-3 text-sm leading-relaxed t-text-secondary whitespace-pre-line">{{ o.text }}</p>
          <ul v-if="o.chips.length" class="mt-4 flex flex-wrap gap-2">
            <li v-for="(c, n) in o.chips" :key="n" class="page-chip">{{ c }}</li>
          </ul>
          <PageBlocksLinks :links="o.links" class="mt-4 text-sm" />
          <div v-if="block.vote && state?.open" class="mt-auto pt-6">
            <a :href="voteHref(block.vote, o.title)" class="page-btn w-full">Vote for {{ o.title }}</a>
          </div>
        </div>
      </article>
    </div>
  </div>
</template>
