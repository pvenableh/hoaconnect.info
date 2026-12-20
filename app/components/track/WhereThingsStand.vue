<!--
  TrackWhereThingsStand — every track not yet finished, on the decisions page
  (docs/spec-decision-track.md, "Slice 3"): the furthest record's title, the
  stop it is at and that stop's sentence, linking there. Nothing unfinished (or
  a failed read) draws nothing.
-->
<script setup lang="ts">
import { trackOf, type TrackFacts } from "#core/shared/track/stage";

const FOLD = 5;

const route = useRoute();
const href = useTrackHref();
const facts = ref<TrackFacts[]>([]);
const all = ref(false);

onMounted(async () => {
  const slug = String(route.params.slug ?? "").trim();
  if (!slug) return;
  try {
    facts.value = (await $fetch<{ tracks: TrackFacts[] }>("/api/org/tracks", { query: { slug } })).tracks;
  } catch {
    facts.value = [];
  }
});

const rows = computed(() =>
  facts.value.flatMap((f) => {
    const track = trackOf(f);
    const record = track.furthest;
    const stage = track.stages.find((s) => s.key === track.current)!;
    return record ? [{ key: `${record.kind}:${record.id}`, title: record.title, meta: `${stage.label} · ${stage.sentence}`, to: href(record) }] : [];
  })
);
const shown = computed(() => (all.value ? rows.value : rows.value.slice(0, FOLD)));
</script>

<template>
  <section v-if="rows.length" class="space-y-2" aria-labelledby="where-things-stand" data-testid="where-things-stand">
    <h2 id="where-things-stand" class="type-section t-text">Where things stand</h2>
    <AppGroupedList as="ul">
      <li v-for="r in shown" :key="r.key" data-testid="where-row">
        <AppGroupedRow :title="r.title" :meta="r.meta" :to="r.to" />
      </li>
    </AppGroupedList>
    <AppButton v-if="rows.length > FOLD" variant="ghost" size="sm" :aria-expanded="all" data-testid="where-toggle" @click="all = !all">
      {{ all ? "Show fewer" : `Show all ${rows.length}` }}
    </AppButton>
  </section>
</template>
