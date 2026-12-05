<!--
  SyncRuns — the QuickBooks sync log (docs/spec-quickbooks.md §2, §6), newest
  first, a page at a time. The error on a run is our sentence, never Intuit's.
-->
<script setup lang="ts">
import { OUTCOME, errorOf, ftime, isNotConnected, qboOff, runSummary, triggerLabel, type QboRunsAnswer } from "./quickbooks";

const props = defineProps<{ orgId: string; refreshKey?: number }>();
const page = ref(1);

const { data, status, error, refresh } = await useAsyncData<QboRunsAnswer | null>(
  () => `qbo-runs-${props.orgId}`,
  async () => {
    try {
      return await $fetch<QboRunsAnswer>("/api/org/quickbooks/runs", { query: { orgId: props.orgId, page: page.value, limit: 25 } });
    } catch (e) {
      if (qboOff(e) || isNotConnected(e)) return null;
      throw e;
    }
  },
  { server: false, watch: [() => props.orgId, page, () => props.refreshKey], default: () => null },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
</script>

<template>
  <div class="space-y-4" data-testid="qbo-runs">
    <div v-if="pending" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the sync log" /></div>
    <div v-else-if="error" class="ios-card">
      <AppEmptyState icon="lucide:history" title="The sync log isn't available" :description="errorOf(error)" size="sm">
        <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
      </AppEmptyState>
    </div>
    <div v-else-if="!data || !data.runs.length" class="ios-card">
      <AppEmptyState icon="lucide:history" title="No syncs yet" description="Each time QuickBooks is read, a line is added here." size="sm" />
    </div>
    <template v-else>
      <ul class="ios-card divide-y p-0 overflow-hidden">
        <li v-for="r in data.runs" :key="r.id" class="p-3 sm:p-4 space-y-1" :data-run="r.id">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-medium t-text">{{ triggerLabel(r.trigger) }}</span>
            <span class="rounded-full px-2 py-0.5 text-xs font-medium" :class="OUTCOME[r.outcome ?? '']?.cls ?? 't-bg-subtle t-text-muted'">{{ OUTCOME[r.outcome ?? ""]?.label ?? "Running" }}</span>
            <span class="text-xs t-text-muted ml-auto">{{ ftime(r.startedAt) }}</span>
          </div>
          <p class="text-sm t-text-muted">{{ runSummary(r.counts) }}<template v-if="r.counts.unmapped"> · {{ r.counts.unmapped }} unmapped, in Operating</template> · {{ r.calls }} QuickBooks {{ r.calls === 1 ? "call" : "calls" }}</p>
          <p v-if="r.error" class="text-sm text-destructive">{{ r.error }}</p>
        </li>
      </ul>
      <div v-if="page > 1 || data.hasMore" class="flex items-center justify-between">
        <AppButton size="sm" variant="outline" :disabled="page <= 1" @click="page--">Newer</AppButton>
        <span class="text-xs t-text-muted">Page {{ page }}</span>
        <AppButton size="sm" variant="outline" :disabled="!data.hasMore" @click="page++">Older</AppButton>
      </div>
    </template>
  </div>
</template>
