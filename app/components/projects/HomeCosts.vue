<!--
  HomeCosts — what a project cost a home (docs/plan-nested-projects.md §4.5).
  An owner reads their own: the amount and its share of the project. Whoever
  reads the books gets every home, and why owners do not see theirs yet; also
  what each home owes, both together, which homes do not carry an even share
  (§4.6), and each home's invoices and payments when opened. With nothing to show there is no
  card.
-->
<script setup lang="ts">
import { formatCalendarDay } from "#core/shared/calendar-day";
import { failureReason } from "#core/shared/failure-reason";
import type { HomeCostsAnswer } from "#core/shared/projects/home-costs";
import type { HomeStanding } from "#core/shared/projects/home-owed";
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
const standing = computed(() => answer.value?.standing ?? null);
const uneven = computed(() => standing.value?.homes.filter((h) => h.uneven) ?? []);
/** Closed, the homes to look at; with none, the first few. */
const standingShown = computed(() => {
  const list = standing.value?.homes ?? [];
  return all.value ? list : uneven.value.length ? uneven.value : list.slice(0, FIRST);
});
const off = (cents: number) => `${dollars(Math.abs(cents) / 100)} ${cents < 0 ? "under" : "over"} its share`;
/** The one share every home has, or null when homes have different ones. */
const evenShare = computed(() => {
  const list = standing.value?.homes ?? [];
  const first = list[0];
  return first?.expected != null && list.every((h) => h.expected === first.expected) ? first : null;
});
const compared = computed(() => standing.value?.homes.some((h) => h.expected != null) ?? false);
/** What opens under a home. */
const partsOf = (h: HomeStanding) => [
  { title: "Invoices", none: "None in HOA Connect.", rows: h.charges.map((c) => ({ label: c.due ? `${c.title}, due ${formatCalendarDay(c.due)}` : c.title, cents: c.cents, note: null as string | null })) },
  { title: "Payments", none: "None matched to this home yet.", rows: h.payments.map((p) => ({ label: formatCalendarDay(p.date), cents: p.cents, note: p.note })) },
];
const editing = ref(false);
const own = computed(() => answer.value?.view === "own");
const homes = computed(() => answer.value?.homes ?? []);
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
      <p class="mt-1 text-sm t-text-muted">What each home paid into {{ funds }} and still owes, and its share of what the project has cost. Open a home to see its payments.</p>
      <template v-if="standing">
        <p v-if="compared" class="mt-2 text-sm t-text" data-testid="home-costs-even">
          {{ evenShare ? `An even share is ${evenShare.sharePct}%, ${dollars(evenShare.expected! / 100)} a home.` : "Each home's share is its voting percentage." }}
          {{ uneven.length ? `${uneven.length} of ${standing.homes.length} ${uneven.length === 1 ? "is" : "are"} more than 10% away from it.` : "Every home is within 10% of it." }}
        </p>
        <ul class="mt-3 divide-y divide-[var(--theme-border-light)]">
          <li v-for="h in standingShown" :key="h.unitId" data-testid="home-cost" :data-uneven="h.uneven || undefined">
            <details class="group">
              <summary class="flex cursor-pointer list-none items-start gap-2 rounded py-2 text-sm t-focus-ring [&::-webkit-details-marker]:hidden">
                <Icon name="lucide:chevron-right" class="mt-0.5 h-4 w-4 shrink-0 t-text-muted transition-transform group-open:rotate-90" aria-hidden="true" />
                <span class="min-w-0 flex-1">
                  <span class="flex items-baseline gap-3">
                    <span class="min-w-0 flex-1 t-text">{{ h.label }}</span>
                    <span class="shrink-0 tabular-nums t-text">{{ dollars(h.total / 100) }}</span>
                    <span class="w-14 shrink-0 text-right tabular-nums" :class="h.uneven ? 'font-semibold t-text' : 't-text-muted'">{{ h.pct == null ? "" : `${h.pct}%` }}</span>
                  </span>
                  <span v-if="h.owed" class="block text-xs tabular-nums t-text-muted">Paid {{ dollars(h.paid / 100) }}, still owes {{ dollars(h.owed / 100) }}</span>
                  <span v-if="h.offBy" class="block text-xs tabular-nums" :class="h.uneven ? 'text-warning' : 't-text-muted'">
                    <Icon v-if="h.uneven" name="lucide:triangle-alert" class="mr-1 inline-block h-3.5 w-3.5 align-text-bottom" aria-hidden="true" />{{ off(h.offBy) }}
                  </span>
                </span>
              </summary>
              <div class="space-y-3 pb-3 pl-6 text-sm">
                <div v-for="part in partsOf(h)" :key="part.title">
                  <p class="font-medium t-text-secondary">{{ part.title }}</p>
                  <p v-if="!part.rows.length" class="t-text-muted">{{ part.none }}</p>
                  <ul v-else class="mt-1 space-y-1">
                    <li v-for="(r, i) in part.rows" :key="i">
                      <span class="flex items-baseline justify-between gap-3">
                        <span class="min-w-0 t-text-secondary">{{ r.label }}</span>
                        <span class="shrink-0 tabular-nums t-text">{{ dollars(r.cents / 100) }}</span>
                      </span>
                      <span v-if="r.note" class="block text-xs t-text-muted">{{ r.note }}</span>
                    </li>
                  </ul>
                </div>
              </div>
            </details>
          </li>
        </ul>
        <p v-if="standing.on" class="mt-3 text-sm t-text-muted">Owed amounts are from {{ formatCalendarDay(standing.on) }}, less what was paid since.</p>
        <div class="mt-2 flex flex-wrap gap-2">
          <AppButton v-if="all || standing.homes.length > standingShown.length" variant="ghost" size="sm" data-testid="home-costs-all" @click="all = !all">{{ all ? "Show Less" : `Show All ${standing.homes.length} Homes` }}</AppButton>
          <AppButton v-if="standing.canEdit" variant="ghost" size="sm" data-testid="home-owed-edit" @click="editing = true">Edit What Homes Owe</AppButton>
        </div>
        <ProjectsHomeOwedSheet v-if="standing.canEdit" v-model:open="editing" :project-id="projectId" :org-id="orgId" :homes="standing.homes" @saved="load" />
      </template>
      <p v-if="answer?.mayBeLow" class="mt-3 text-sm t-text-muted" data-testid="home-costs-low">Some payments aren't matched to a home yet, so some of these are low.</p>
      <div v-if="answer?.blockers.length" class="mt-3 text-sm t-text-muted" data-testid="home-costs-blockers">
        <p>Owners will see only their own home. They can't yet:</p>
        <ul class="mt-1 list-disc space-y-0.5 pl-5"><li v-for="b in answer.blockers" :key="b">{{ b }}</li></ul>
      </div>
    </template>
  </section>
</template>
