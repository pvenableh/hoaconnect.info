<!--
  ProjectProposals: who quoted for this project, for how much, and what was
  decided (docs/spec-vendor-history.md). Shown to whoever may add one here with
  the paper wizard (`adds`), empty or not; to anyone else only when there is
  something they may read.
-->
<script setup lang="ts">
import { formatCalendarDay } from "#core/shared/calendar-day";
import { OUTCOME_TONES, RECORD_KIND_LABELS, RECORD_OUTCOME_LABELS, priceOf, type ProjectRecord } from "#core/shared/vendors/history";

const props = defineProps<{ projectId: string; orgId: string; /** A vendor's page opens to admins. */ linkVendors?: boolean; /** May add a contract or proposal to this project. */ adds?: boolean }>();
const emit = defineEmits<{ loaded: [records: ProjectRecord[]]; add: [] }>();
const { buildOrgPath } = useOrgNavigation();

const records = ref<ProjectRecord[]>([]);
const failed = ref(false);
const loaded = ref(false);
async function load() {
  failed.value = false;
  const asked = props.projectId;
  try {
    const r = await $fetch<{ records: ProjectRecord[] }>("/api/org/vendors/for-project", { query: { orgId: props.orgId, project: asked } });
    if (asked !== props.projectId) return;
    records.value = r.records ?? [];
  } catch (e) {
    if (asked !== props.projectId) return;
    records.value = [];
    const status = (e as { statusCode?: number })?.statusCode;
    failed.value = status !== 401 && status !== 403;
  }
  loaded.value = true;
  emit("loaded", records.value);
}
onMounted(load);
watch(() => [props.projectId, props.orgId], load);
defineExpose({ reload: load });

const meta = (r: ProjectRecord) => [RECORD_KIND_LABELS[r.kind], r.datedOn ? formatCalendarDay(r.datedOn) : null, priceOf(r)].filter(Boolean).join(" · ");
const fileOf = (r: ProjectRecord) => `/api/org/vendors/${encodeURIComponent(r.vendor.id)}/records/${encodeURIComponent(r.id)}/file?orgId=${encodeURIComponent(props.orgId)}`;
</script>

<template>
  <section v-if="records.length || failed || (adds && loaded)" class="ios-card p-4 lg:p-5" aria-labelledby="project-proposals" data-testid="project-proposals">
    <div class="flex items-center justify-between gap-3">
      <h2 id="project-proposals" class="type-card">Proposals and Contracts</h2>
      <ActionButton v-if="adds" link variant="primary" class="min-h-[44px] text-xs sm:min-h-0" icon="lucide:plus" data-testid="paper-add" @click="emit('add')">Add One</ActionButton>
    </div>
    <p v-if="failed" class="mt-1 text-sm t-text-muted">These didn't load. <ActionButton link class="text-sm" @click="load">Try Again</ActionButton></p>
    <p v-else-if="!records.length" class="mt-1 text-sm t-text-muted">Add the contract or a proposal, and its dates join this project.</p>
    <ul v-else class="mt-2 divide-y divide-[var(--theme-border-light)]">
      <li v-for="r in records" :key="r.id" class="space-y-0.5 py-2.5 text-sm" data-testid="project-proposal">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <NuxtLink v-if="linkVendors" :to="buildOrgPath(`/admin/vendors/${r.vendor.id}`)" class="min-w-0 break-words t-text underline">{{ r.vendor.label }}</NuxtLink>
          <span v-else class="min-w-0 break-words t-text">{{ r.vendor.label }}</span>
          <AppStatusDot :tone="OUTCOME_TONES[r.outcome]" :label="RECORD_OUTCOME_LABELS[r.outcome]" />
        </div>
        <p class="break-words t-text-secondary">{{ r.title }}</p>
        <p class="text-xs tabular-nums t-text-muted">{{ meta(r) }}</p>
        <a v-if="r.file" :href="fileOf(r)" target="_blank" rel="noopener" :aria-label="`Open document: ${r.vendor.label}, ${r.title}`" class="inline-flex min-h-11 items-center underline sm:min-h-0" data-testid="proposal-open">Open document</a>
      </li>
    </ul>
  </section>
</template>
