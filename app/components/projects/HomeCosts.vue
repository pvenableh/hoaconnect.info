<!--
  HomeCosts — what a project cost a home (docs/plan-nested-projects.md §4.5).
  An owner reads their own: the amount and its share of the project. Whoever
  reads the books gets every home, and why owners do not see theirs yet. With
  nothing to show there is no card.
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import type { HomeCostsAnswer } from "#core/shared/projects/home-costs";
import { dollars } from "./dollars";

const props = defineProps<{ projectId: string; orgId: string }>();
const answer = ref<HomeCostsAnswer | null>(null);
const problem = ref("");

async function load() {
  const asked = props.projectId;
  answer.value = null;
  problem.value = "";
  try {
    const got = await $fetch<HomeCostsAnswer>(`/api/org/projects/${asked}/home-costs`, { query: { orgId: props.orgId } });
    if (asked === props.projectId) answer.value = got;
  } catch (e) {
    if (asked !== props.projectId) return;
    // Someone who may not see it is not told there is something to see.
    const status = (e as { statusCode?: number })?.statusCode;
    if (status !== 403 && status !== 404) problem.value = failureReason(e, "What this cost each home didn't load. Reload the page to try again.");
  }
}
watch(() => [props.projectId, props.orgId], load);
onMounted(load);

const FIRST = 5;
const all = ref(false);
const own = computed(() => answer.value?.view === "own");
const homes = computed(() => answer.value?.homes ?? []);
const shown = computed(() => (own.value || all.value ? homes.value : homes.value.slice(0, FIRST)));
const funds = computed(() => (answer.value?.funds ?? []).join(" and "));
const share = (pct: number) => (pct < 0.1 ? "Under 0.1%" : `${pct}%`);
</script>

<template>
  <section v-if="problem || homes.length" class="ios-card p-4 lg:p-5" aria-labelledby="home-costs" data-testid="home-costs">
    <h2 id="home-costs" class="type-card">{{ own ? "What It Cost You" : "Cost by Home" }}</h2>
    <p v-if="problem" class="mt-1 text-sm t-text-muted">{{ problem }}</p>

    <template v-else-if="own">
      <div v-for="h in homes" :key="h.unitId" class="mt-2" data-testid="home-cost">
        <p v-if="homes.length > 1" class="text-sm t-text-secondary">{{ h.label }}</p>
        <p class="text-3xl font-semibold tabular-nums t-text">{{ dollars(h.cents / 100) }}</p>
        <p v-if="h.pct != null" class="text-sm t-text-secondary">{{ share(h.pct) }} of what the project has cost</p>
      </div>
      <p class="mt-2 text-sm t-text-muted">Paid into {{ funds }} for your home while you have owned it.</p>
      <p v-if="answer?.mayBeLow" class="mt-1 text-sm t-text-muted" data-testid="home-costs-low">Some payments aren't matched to a home yet, so this may be low.</p>
    </template>

    <template v-else>
      <p class="mt-1 text-sm t-text-muted">What each home paid into {{ funds }}, and its share of what the project has cost.</p>
      <ul class="mt-3 space-y-2">
        <li v-for="h in shown" :key="h.unitId" class="flex items-baseline gap-3 text-sm" data-testid="home-cost">
          <span class="min-w-0 flex-1 t-text-secondary">{{ h.label }}</span>
          <span class="shrink-0 tabular-nums t-text">{{ dollars(h.cents / 100) }}</span>
          <span class="w-14 shrink-0 text-right tabular-nums t-text-muted">{{ h.pct == null ? "" : share(h.pct) }}</span>
        </li>
      </ul>
      <AppButton v-if="homes.length > FIRST" variant="ghost" size="sm" class="mt-2" data-testid="home-costs-all" @click="all = !all">{{ all ? "Show Less" : `Show All ${homes.length} Homes` }}</AppButton>
      <p v-if="answer?.mayBeLow" class="mt-3 text-sm t-text-muted" data-testid="home-costs-low">Some payments aren't matched to a home yet, so some of these are low.</p>
      <div v-if="answer?.blockers.length" class="mt-3 text-sm t-text-muted" data-testid="home-costs-blockers">
        <p>Owners will see only their own home. They can't yet:</p>
        <ul class="mt-1 list-disc space-y-0.5 pl-5"><li v-for="b in answer.blockers" :key="b">{{ b }}</li></ul>
      </div>
    </template>
  </section>
</template>
