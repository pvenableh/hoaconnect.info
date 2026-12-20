<!--
  DecisionsPipelineTab — the Decisions page's Pipeline tab, for whoever runs
  decisions (docs/spec-decision-track.md, "Slice 3"): every track not yet
  finished, as cards in a column per stage (TrackPipeline). One read:
  GET /api/org/tracks, read again after each step.
-->
<script setup lang="ts">
import type { TrackFacts } from "#core/shared/track/stage";
import type { PipelineFeatures } from "#core/shared/track/pipeline";

const props = defineProps<{ features: PipelineFeatures }>();

const route = useRoute();
const facts = ref<TrackFacts[]>([]);
const pending = ref(true);
const failed = ref(false);

async function load() {
  const slug = String(route.params.slug ?? "").trim();
  if (!slug) return;
  failed.value = false;
  try {
    facts.value = (await $fetch<{ tracks: TrackFacts[] }>("/api/org/tracks", { query: { slug } })).tracks;
  } catch {
    failed.value = true;
  } finally {
    pending.value = false;
  }
}
onMounted(load);
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Decisions" description="Every idea and decision on its way to a project, a column per stage." />
      <slot name="tabs" />
      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the pipeline" /></div>
      <div v-else-if="failed" class="ios-card p-4 space-y-2">
        <p class="text-sm t-text">The pipeline didn't load.</p>
        <AppButton size="sm" variant="outline" @click="load">Try again</AppButton>
      </div>
      <TrackPipeline v-else :facts="facts" :features="props.features" @changed="load" />
    </PageContainer>
  </div>
</template>
