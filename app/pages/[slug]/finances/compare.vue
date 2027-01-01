<script setup lang="ts">
/**
 * Compare Years (docs/spec-finance-dashboard.md §10): each year's budget beside
 * what was spent, in all, by category and by vendor. Opened from Finances and
 * from Budget. GET /api/org/money/compare-years decides what each viewer gets;
 * picking years only hides columns already here.
 */
import { categoryName, compareSentence, type CompareAnswer, type CompareCategory, type ComparePayee, type CompareYear } from "#core/shared/reporting/compare-years";
import { formatDay } from "#core/shared/ledger/entries";
import CompareColumns from "~/components/Finances/CompareColumns.vue";
import CompareVerdict from "~/components/Finances/CompareVerdict.vue";
import { money, shortMoney } from "~/components/Finances/money";

definePageMeta({ middleware: ["nav-gate", "subscription"], layout: "auth" });

const MOST_YEARS = 6;
const FIRST_YEARS = 5;
const FIRST_PAYEES = 10;

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const { isAdminOfCurrentDomain } = useCurrentDomainAccess();

const fund = ref<string | null>(null);
const soFar = ref(false);
const { data: answer, status, error, refresh } = await useAsyncData(
  () => `compare-years-${selectedOrgId.value}-${fund.value}-${soFar.value}`,
  () =>
    selectedOrgId.value
      ? $fetch<CompareAnswer>("/api/org/money/compare-years", { query: { orgId: selectedOrgId.value, ...(fund.value ? { fund: fund.value } : {}), ...(soFar.value ? { soFar: 1 } : {}) } })
      : Promise.resolve(null),
  { server: false, watch: [selectedOrgId, fund, soFar] },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
// The last answer stays up while the next one loads.
const data = shallowRef<CompareAnswer | null>(answer.value ?? null);
watch(answer, (a) => {
  if (a) data.value = a;
});

/** The years turned off or on by hand; the newest five show until then. */
const picked = ref<number[] | null>(null);
watch(selectedOrgId, () => {
  fund.value = picked.value = data.value = null;
  soFar.value = false;
});
const finished = computed(() => (data.value?.years ?? []).filter((y) => !data.value!.soFar || y.year !== data.value!.current?.year));
const on = computed(() => new Set(picked.value ?? finished.value.slice(-FIRST_YEARS).map((y) => y.year)));
/** The columns shown, as indexes into every figure's list. */
const shown = computed(() => (data.value?.years ?? []).map((y, i) => ({ y, i })).filter(({ y }) => on.value.has(y.year) || (data.value!.soFar && y.year === data.value!.current?.year)).map(({ i }) => i));
const full = computed(() => on.value.size + (soFar.value ? 1 : 0) >= MOST_YEARS);
function toggle(year: number) {
  const next = new Set(on.value);
  if (!next.delete(year)) {
    if (full.value) return;
    next.add(year);
  }
  if (next.size) picked.value = [...next];
}

const view = ref<"category" | "vendor">("category");
const open = ref<string | null>(null);
watch([view, fund], () => (open.value = null));
watch(data, (d) => {
  if (d && !d.payees) view.value = "category";
});

const years = computed(() => shown.value.map((i) => data.value!.years[i]!));
const newestFirst = computed(() => [...shown.value].reverse());
const last = computed(() => shown.value.at(-1) ?? null);
const sentence = computed(() => (data.value ? compareSentence(data.value, shown.value, (n) => money(Math.round(n))) : ""));
const some = (list: readonly (number | null)[]) => shown.value.some((i) => list[i]);

const yearColumns = computed(() => years.value.map((y) => ({ key: y.year, label: y.label, spent: y.spent, budget: y.budget, firstBudget: y.firstBudget, atLeast: y.atLeast })));
const columnsOf = (spent: readonly number[], budget?: readonly (number | null)[], first?: readonly (number | null)[]) =>
  shown.value.map((i) => ({ key: data.value!.years[i]!.year, label: data.value!.years[i]!.label, spent: spent[i]!, budget: budget?.[i] ?? null, firstBudget: first?.[i] ?? null, atLeast: data.value!.years[i]!.atLeast }));

const categories = computed(() => (data.value?.categories ?? []).filter((c) => some(c.spent) || some(c.budget) || some(c.toProjects)));
const allPayees = ref(false);
const sumShown = (list: readonly number[]) => shown.value.reduce((s, i) => s + list[i]!, 0);
const payees = computed(() =>
  (data.value?.payees ?? [])
    .filter((p) => some(p.spent) || some(p.toProjects))
    .sort((a, b) => Number(a.kind !== "vendor") - Number(b.kind !== "vendor") || sumShown(b.spent) - sumShown(a.spent) || sumShown(b.toProjects) - sumShown(a.toProjects)),
);
const payeesShown = computed(() => (allPayees.value ? payees.value : payees.value.slice(0, FIRST_PAYEES)));
const paidIn = (category: string) =>
  (data.value?.payees ?? [])
    .flatMap((p) => p.byCategory.filter((c) => c.category === category && some(c.spent)).map((c) => ({ key: p.key, name: p.name, spent: c.spent })))
    .sort((a, b) => sumShown(b.spent) - sumShown(a.spent));
const shownCategories = (p: ComparePayee) => p.byCategory.filter((c) => some(c.spent));
const payeeWords = (p: ComparePayee) => {
  const names = shownCategories(p).map((c) => categoryName(c.category));
  return names.length > 2 ? `${names.slice(0, 2).join(", ")} and more` : names.length ? names.join(", ") : "Projects only";
};
const budgetOf = (category: string, i: number) => data.value!.categories.find((c) => c.key === category)?.budget[i] ?? null;
const share = (spent: number, budget: number | null, y: CompareYear) => (budget == null ? "No budget" : !budget ? "Nothing budgeted" : `${y.atLeast && spent ? "At least " : ""}${Math.round((spent / budget) * 100)}%`);
/** "$18,500 more was spent on projects in 2024." */
const moved = (c: CompareCategory) => shown.value.filter((i) => c.toProjects[i]).map((i) => ({ year: data.value!.years[i]!.label, amount: c.toProjects[i]! }));
const firsts = (c: CompareCategory) => shown.value.filter((i) => c.firstBudget[i] != null).map((i) => ({ y: data.value!.years[i]!, amount: c.firstBudget[i]! }));

const board = computed(() => data.value?.viewer === "board");
const toProject = (id: string) => buildOrgPath(`${isAdminOfCurrentDomain.value ? "/admin" : ""}/projects/${id}`);
const notes = computed(() =>
  years.value.flatMap((y) => [
    ...(y.budget == null ? [{ key: `${y.year}-budget`, text: `No budget for ${y.label}.`, add: board.value ? y.year : null }] : []),
    ...(y.draft ? [{ key: `${y.year}-draft`, text: `The ${y.label} budget is a draft. Only the board sees it.`, add: null }] : []),
    ...y.changes.map((c, n) => ({ key: `${y.year}-change-${n}`, text: `The ${y.label} budget changed on ${formatDay(c.on)}: ${money(c.from)} became ${money(c.to)}. ${c.reason}${/[.!?]$/.test(c.reason) ? "" : "."}`, add: null })),
    ...y.missingStatements.map((m, n) => ({ key: `${y.year}-missing-${n}`, text: `${m.accounts === 1 ? "One account has" : `${m.accounts} accounts have`} no statements for ${m.months}. The real figures are likely higher.`, add: null })),
    ...(y.noRecords ? [{ key: `${y.year}-none`, text: `Nothing to show for ${y.noRecords}.`, add: null }] : []),
    ...(y.notLabelled ? [{ key: `${y.year}-label`, text: `${money(y.notLabelled)} spent in ${y.label} is not labelled yet, so it is in no category.`, add: null }] : []),
    ...(y.notRecorded ? [{ key: `${y.year}-bank`, text: `${money(y.notRecorded)} left the bank in ${y.label} and has no category yet.`, add: null }] : []),
  ]),
);
const rowsBelow = computed(() => [
  { key: "projects", name: "Projects", sub: "One-time work, not in the columns above", values: shown.value.map((i) => data.value!.years[i]!.projects) },
  { key: "open", name: "Not labelled yet", sub: "Not in the columns above", values: shown.value.map((i) => data.value!.years[i]!.notLabelled) },
].filter((r) => r.values.some(Boolean)));
const projects = computed(() => (data.value?.projects ?? []).filter((p) => some(p.spent)));
const projectBudgets = computed(() => years.value.filter((y) => y.projectBudget != null));
const tabs = computed(() => [{ value: "category", label: "By category" }, ...(data.value?.payees ? [{ value: "vendor", label: "By vendor" }] : [])]);
const selectClass = "px-3 py-2 border rounded-md bg-background text-sm";
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-4">
      <AppPageHeader :back-to="buildOrgPath('/finances')" back-label="Finances" title="Compare Years" description="What was budgeted and what was spent, year by year." />

      <div v-if="pending && !data" class="py-16 flex justify-center">
        <span class="spinner-ios" role="status" aria-label="Loading the years" />
      </div>
      <FinancesUnavailable v-else-if="(error && !pending) || !data" icon="lucide:chart-column" title="The years can't be compared right now" :error="error" :back-home="false" @retry="refresh()" />
      <div v-else-if="!data.years.length" class="ios-card">
        <AppEmptyState icon="lucide:chart-column" title="No finished year to compare yet" description="A year shows here once it is over and its spending is in HOA Connect." size="sm">
          <template v-if="data.current" #actions><AppButton variant="outline" @click="soFar = true">Show {{ data.current.label }} So Far</AppButton></template>
        </AppEmptyState>
      </div>

      <template v-else>
        <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Years to show">
          <AppButton v-for="y in finished" :key="y.year" size="sm" :variant="on.has(y.year) ? 'default' : 'outline'" :aria-pressed="on.has(y.year)" :disabled="full && !on.has(y.year)" :data-testid="`compare-year-${y.year}`" @click="toggle(y.year)">{{ y.label }}</AppButton>
          <AppButton v-if="data.current" size="sm" :variant="soFar ? 'default' : 'outline'" :aria-pressed="soFar" :disabled="!soFar && full" data-testid="compare-so-far" @click="soFar = !soFar">{{ data.current.label }} so far</AppButton>
          <label v-if="data.funds.length > 1" class="flex items-center gap-2 text-sm t-text-muted">
            Fund
            <select :value="data.fund ?? ''" :class="selectClass" data-testid="compare-fund" @change="fund = ($event.target as HTMLSelectElement).value">
              <option v-for="f in data.funds" :key="f.id" :value="f.id">{{ f.name }}</option>
            </select>
          </label>
        </div>
        <p v-if="data.soFar && data.current" class="type-meta" data-testid="compare-span">Every year here is {{ data.current.months.replace(/ \d{4}/g, "") }} only, so they can be compared.</p>

        <section class="ios-card p-4 space-y-4" aria-labelledby="cmp-all" data-testid="compare-overall">
          <h2 id="cmp-all" class="type-card">Budget and spending</h2>
          <p class="type-body text-base" data-testid="compare-sentence">{{ sentence }}</p>
          <CompareColumns v-slot="{ column }" :columns="yearColumns" :height="170" big>
            <span class="block text-sm font-semibold pt-1">{{ column.label }}</span>
            <span class="block type-meta"><CompareVerdict v-bind="years.find((y) => y.year === column.key)!" /></span>
          </CompareColumns>
          <p class="flex flex-wrap gap-x-4 gap-y-1 type-meta" aria-hidden="true">
            <span class="cmp-key"><i class="cmp-swatch" />Spent</span>
            <span v-if="years.some((y) => y.verdict === 'over')" class="cmp-key"><i class="cmp-swatch cmp-swatch--over" />Over budget</span>
            <span v-if="years.some((y) => y.budget != null)" class="cmp-key"><i class="cmp-dash" />Budget</span>
            <span v-if="years.some((y) => y.firstBudget != null)" class="cmp-key"><i class="cmp-dash cmp-dash--first" />First budget</span>
            <span v-if="years.some((y) => y.atLeast)" class="cmp-key"><i class="cmp-swatch cmp-swatch--part" />Not complete</span>
          </p>
          <ul v-if="notes.length" class="space-y-1.5" data-testid="compare-notes">
            <li v-for="n in notes" :key="n.key" class="type-meta border-l-2 pl-3">
              {{ n.text }}
              <NuxtLink v-if="n.add" :to="`${buildOrgPath('/admin/budget')}?year=${n.add}`" class="underline">Add It</NuxtLink>
            </li>
          </ul>
        </section>

        <section class="ios-card p-4 space-y-3" aria-labelledby="cmp-where" data-testid="compare-where">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 id="cmp-where" class="type-card">Where it went</h2>
            <AppTabLine v-if="tabs.length > 1" class="max-md:w-full" :items="tabs" :model-value="view" label="Group by" @update:model-value="(v: string) => (view = v as 'category' | 'vendor')" />
          </div>
          <p class="type-meta">
            {{ view === "category" ? "The line on a column is the budget. Each row has its own scale. Tap a row for exact figures." : "Budgets are set by category, so a vendor has none. Each row has its own scale." }}
          </p>
          <div>
            <div class="cmp-row type-meta" aria-hidden="true"><span class="cmp-row__name" /><span class="cmp-years cmp-row__years"><span v-for="y in years" :key="y.year" class="cmp-year">{{ y.label }}</span></span><span /></div>
            <ul class="divide-y divide-[var(--theme-divider)] border-t border-[var(--theme-divider)]">
              <template v-if="view === 'category'">
                <li v-for="c in categories" :key="c.key" :data-testid="`compare-row-${c.key}`">
                  <!-- allow-raw-button: the whole row opens its figures, a grid of name and columns -->
                  <button type="button" class="cmp-row" :aria-expanded="open === c.key" @click="open = open === c.key ? null : c.key">
                    <span class="cmp-row__name">
                      <span class="type-body font-semibold t-text">{{ c.label }}</span>
                      <span v-if="last != null" class="type-meta block">{{ data.years[last]!.label }}: <CompareVerdict :verdict="c.verdict[last]!" :spent="c.spent[last]!" :budget="c.budget[last]!" :at-least="data.years[last]!.atLeast" /></span>
                    </span>
                    <CompareColumns class="cmp-row__years" :columns="columnsOf(c.spent, c.budget, c.firstBudget)" :height="38" />
                    <Icon name="lucide:chevron-right" class="cmp-row__chevron" aria-hidden="true" />
                  </button>
                  <div v-if="open === c.key" class="cmp-open">
                    <table class="cmp-table">
                      <thead><tr><th scope="col">Year</th><th scope="col">Budget</th><th scope="col">Spent</th><th scope="col">Difference</th></tr></thead>
                      <tbody>
                        <tr v-for="i in newestFirst" :key="i">
                          <th scope="row">{{ data.years[i]!.label }}</th>
                          <td>{{ c.budget[i] == null ? "None" : money(c.budget[i]!) }}</td>
                          <td>{{ data.years[i]!.atLeast && c.spent[i] ? "At least " : "" }}{{ money(c.spent[i]!) }}</td>
                          <td><CompareVerdict :verdict="c.verdict[i]!" :spent="c.spent[i]!" :budget="c.budget[i]!" :at-least="data.years[i]!.atLeast" exact /></td>
                        </tr>
                      </tbody>
                    </table>
                    <p v-for="f in firsts(c)" :key="`first-${f.y.year}`" class="type-meta">The first {{ f.y.label }} budget was {{ money(f.amount) }}.</p>
                    <p v-for="m in moved(c)" :key="`moved-${m.year}`" class="type-meta">{{ money(m.amount) }} more was spent on projects in {{ m.year }}. It is in the Projects row.</p>
                    <p v-for="n in c.notes.filter((x) => years.some((y) => y.year === x.year))" :key="n.note" class="type-meta">{{ n.note }}</p>
                    <div v-if="paidIn(c.key).length" class="cmp-scroll">
                      <table class="cmp-table">
                        <thead><tr><th scope="col">Who was paid</th><th v-for="y in years" :key="y.year" scope="col">{{ y.label }}</th></tr></thead>
                        <tbody>
                          <tr v-for="p in paidIn(c.key)" :key="p.key"><th scope="row">{{ p.name }}</th><td v-for="i in shown" :key="i"><template v-if="p.spent[i]"><span class="cmp-long">{{ money(p.spent[i]!) }}</span><span class="cmp-short">{{ shortMoney(p.spent[i]!) }}</span></template><template v-else>–</template></td></tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </li>
              </template>
              <template v-else>
                <li v-for="p in payeesShown" :key="p.key" :data-testid="`compare-payee-${p.kind}`">
                  <!-- allow-raw-button: the whole row opens its figures, a grid of name and columns -->
                  <button type="button" class="cmp-row" :aria-expanded="open === p.key" @click="open = open === p.key ? null : p.key">
                    <span class="cmp-row__name"><span class="type-body font-semibold t-text">{{ p.name }}</span><span class="type-meta block">{{ payeeWords(p) }}</span></span>
                    <CompareColumns class="cmp-row__years" :columns="columnsOf(p.spent)" :height="38" />
                    <Icon name="lucide:chevron-right" class="cmp-row__chevron" aria-hidden="true" />
                  </button>
                  <div v-if="open === p.key" class="cmp-open">
                    <table v-for="c in shownCategories(p)" :key="c.category" class="cmp-table">
                      <thead><tr><th scope="col">Year</th><th scope="col">Paid</th><th scope="col">Share of the {{ categoryName(c.category) }} budget</th></tr></thead>
                      <tbody>
                        <tr v-for="i in newestFirst" :key="i">
                          <th scope="row">{{ data.years[i]!.label }}</th>
                          <td>{{ data.years[i]!.atLeast && c.spent[i] ? "At least " : "" }}{{ money(c.spent[i]!) }}</td>
                          <td>{{ share(c.spent[i]!, budgetOf(c.category, i), data.years[i]!) }}</td>
                        </tr>
                      </tbody>
                    </table>
                    <p v-for="i in shown.filter((n) => p.toProjects[n])" :key="`p-${i}`" class="type-meta">{{ money(p.toProjects[i]!) }} was for projects in {{ data.years[i]!.label }}. It is in the Projects row.</p>
                    <NuxtLink v-if="p.vendorId" :to="buildOrgPath(`/finances/vendors/${p.vendorId}`)" class="text-sm underline">See This Vendor</NuxtLink>
                  </div>
                </li>
                <li v-if="payees.length > FIRST_PAYEES" class="py-2"><AppButton variant="link" size="sm" data-testid="compare-all-payees" @click="allPayees = !allPayees">{{ allPayees ? "Show Fewer" : `Show All ${payees.length}` }}</AppButton></li>
                <li v-if="!payees.length"><AppEmptyState icon="lucide:store" title="No spending to show" description="Nobody was paid in the years picked." size="sm" /></li>
              </template>
              <li v-for="r in rowsBelow" :key="r.key" :data-testid="`compare-below-${r.key}`">
                <component :is="r.key === 'projects' && projects.length ? 'button' : 'div'" :type="r.key === 'projects' && projects.length ? 'button' : undefined" class="cmp-row" :aria-expanded="r.key === 'projects' && projects.length ? open === '~projects' : undefined" @click="r.key === 'projects' && projects.length && (open = open === '~projects' ? null : '~projects')">
                  <span class="cmp-row__name"><span class="type-body font-semibold t-text">{{ r.name }}</span><span class="type-meta block">{{ r.sub }}</span></span>
                  <span class="cmp-years cmp-row__years"><span v-for="(v, n) in r.values" :key="n" class="cmp-year cmp-amount"><template v-if="v"><span class="cmp-long">{{ money(Math.round(v)) }}</span><span class="cmp-short">{{ shortMoney(v) }}</span></template><template v-else>–</template></span></span>
                  <Icon v-if="r.key === 'projects' && projects.length" name="lucide:chevron-right" class="cmp-row__chevron" aria-hidden="true" /><span v-else />
                </component>
                <div v-if="r.key === 'projects' && open === '~projects'" class="cmp-open">
                  <div class="cmp-scroll">
                    <table class="cmp-table">
                      <thead><tr><th scope="col">Project</th><th v-for="y in years" :key="y.year" scope="col">{{ y.label }}</th></tr></thead>
                      <tbody>
                        <tr v-for="p in projects" :key="p.id ?? p.title">
                          <th scope="row"><NuxtLink v-if="p.id" :to="toProject(p.id)" class="underline">{{ p.title }}</NuxtLink><template v-else>{{ p.title }}</template></th>
                          <td v-for="i in shown" :key="i"><template v-if="p.spent[i]"><span class="cmp-long">{{ money(p.spent[i]!) }}</span><span class="cmp-short">{{ shortMoney(p.spent[i]!) }}</span></template><template v-else>–</template></td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <p v-for="y in projectBudgets" :key="y.year" class="type-meta">The {{ y.label }} budget had {{ money(y.projectBudget!) }} for projects. It is not in the budget above.</p>
                </div>
              </li>
            </ul>
          </div>
          <p class="type-meta">Yearly costs, projects and money not labelled add up to money out on Finances.</p>
        </section>
      </template>
    </PageContainer>
  </div>
</template>

<style scoped>
.cmp-key {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
}
.cmp-key .cmp-swatch {
  width: 0.75rem;
  height: 0.75rem;
  border-radius: 0.1875rem;
}
.cmp-dash {
  width: 1.125rem;
  border-top: 2px solid var(--theme-text-primary);
}
.cmp-dash--first {
  border-top: 2px dashed var(--theme-text-muted);
}
.cmp-row {
  display: grid;
  grid-template-columns: 14rem minmax(0, 1fr) 1rem;
  gap: 0.75rem;
  align-items: center;
  width: 100%;
  padding: 0.75rem 0;
  text-align: left;
}
.cmp-row__chevron {
  width: 1rem;
  height: 1rem;
  color: var(--theme-text-muted);
  transition: transform 150ms;
}
.cmp-row[aria-expanded="true"] .cmp-row__chevron {
  transform: rotate(90deg);
}
.cmp-open {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
  padding: 0.25rem 0 1rem;
}
.cmp-scroll {
  overflow-x: auto;
}
.cmp-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;
  font-variant-numeric: tabular-nums;
}
.cmp-table :is(th, td) {
  padding: 0.375rem 0.25rem;
  border-bottom: 1px solid var(--theme-divider);
  font-weight: 400;
  text-align: right;
}
.cmp-table :is(th, td):first-child {
  text-align: left;
}
.cmp-table thead th {
  color: var(--theme-text-muted);
}
@media (max-width: 767px) {
  .cmp-row {
    grid-template-columns: minmax(0, 1fr) 1rem;
    gap: 0.5rem;
  }
  .cmp-row__years {
    grid-column: 1 / -1;
    grid-row: 2;
  }
  .cmp-row__name:empty {
    display: none;
  }
  .cmp-table {
    font-size: 0.8125rem;
  }
}
</style>
