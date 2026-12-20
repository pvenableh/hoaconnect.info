<script setup lang="ts">
/**
 * Decisions (docs/plan-community-simple.md §2.2): one page, up to three tabs: Ideas · Open votes ·
 * Closed. The route stays `/polls` (spec §7 point 3), every layout; the tab is `?tab=`. A tab shows
 * when its feature is on and the viewer may open it (`tabsOf`): the `ideas` and `polls` switches
 * work on their own. `/ideas` redirects to `?tab=ideas`; `/ideas/:id` and `/polls/:id` stay.
 * Each tab body is today's list. Above the strip, every track not yet finished
 * (docs/spec-decision-track.md, slice 3).
 */
definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

import { tabsOf } from "#core/shared/nav/registry";

const nav = useNavContext();
await nav.ready();
const tabs = computed(() => tabsOf("decisions", nav.ctx.value));
// Before the strip mounts, the first tab is the one shown (the strip falls back the same way).
const route = useRoute();
const active = computed(() => {
  const q = route.query.tab;
  const v = Array.isArray(q) ? q[0] : q;
  return tabs.value.some((t) => t.key === v) ? (v as string) : (tabs.value[0]?.key ?? "");
});
</script>

<template>
  <DecisionsIdeasTab v-if="active === 'ideas'">
    <template #tabs>
      <TrackWhereThingsStand />
      <AppTabStrip :items="tabs" label="Decisions" />
    </template>
  </DecisionsIdeasTab>
  <DecisionsVotesTab v-else-if="active" :key="active" :mode="active === 'closed' ? 'closed' : 'open'">
    <template #tabs>
      <TrackWhereThingsStand />
      <AppTabStrip :items="tabs" label="Decisions" />
    </template>
  </DecisionsVotesTab>
</template>
