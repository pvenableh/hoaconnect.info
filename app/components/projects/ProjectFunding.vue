<!--
  ProjectFunding — how a project was paid for (docs/plan-nested-projects.md
  §4.4): from owners, from the loan, what was spent, and what is left in the
  fund. For whoever reads the books. An admin links the fund here; with no fund
  to link and none linked, nothing is shown.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { failureReason } from "#core/shared/failure-reason";
import type { ProjectFundingAnswer } from "#core/shared/projects/funding";
import { dollars } from "./dollars";

const props = defineProps<{ projectId: string; orgId: string; /** What the whole project cost so far; null when its payments did not load. */ spent: number | null }>();
/** Whether there is anything to show, so the page keeps no empty row for it. */
const shown = defineModel<boolean>("shown", { default: false });

const { buildOrgPath } = useOrgNavigation();
const { confirm } = useConfirm();
const saving = useSaving();
const answer = ref<ProjectFundingAnswer | null>(null);
const problem = ref("");
const picked = ref("");

async function load() {
  const asked = props.projectId;
  problem.value = "";
  try {
    const got = await $fetch<ProjectFundingAnswer>(`/api/org/projects/${asked}/funding`, { query: { orgId: props.orgId } });
    if (asked === props.projectId) answer.value = got;
  } catch (e) {
    if (asked !== props.projectId) return;
    answer.value = null;
    // Someone who may not read the books is not told there is something to read.
    const status = (e as { statusCode?: number })?.statusCode;
    if (status !== 403 && status !== 404) problem.value = failureReason(e, "How it was paid for didn't load. Reload the page to try again.");
  }
}
watch(
  () => [props.projectId, props.orgId],
  () => {
    answer.value = null;
    picked.value = "";
    void load();
  }
);
onMounted(load);

const f = computed(() => answer.value?.funding ?? null);
const offers = computed(() => !f.value && !!answer.value?.canLink && answer.value.choices.length > 0);
watchEffect(() => (shown.value = !!problem.value || !!f.value || offers.value));

const money = (cents: number) => dollars(cents / 100);
const names = computed(() => (answer.value?.funds ?? []).map((x) => x.name).join(" and "));
const figures = computed(() => {
  const v = f.value;
  if (!v) return [];
  // What is labelled is not the total while money waits for a label, so it is never the headline then.
  const waiting = v.unlabelled.cents + Math.max(0, v.elsewhere);
  const out = [{ key: "owners", label: "From Owners", value: waiting ? `Up to ${money(v.owners + waiting)}` : money(v.owners), note: waiting ? `Not final. Only ${money(v.owners)} is labelled to this fund so far.` : "" }];
  if (v.loan) {
    const { borrowed, repaid, owed } = v.loan;
    out.push({
      key: "loan",
      label: "From the Loan",
      value: money(owed ?? borrowed),
      note: owed == null ? "Borrowed" : owed > 0 ? `Still owed. ${money(borrowed)} was borrowed and ${money(repaid)} paid back.` : `${money(borrowed)} was borrowed, and all of it is paid back.`,
    });
  }
  out.push({ key: "spent", label: "Spent", value: props.spent == null ? "Not loaded" : dollars(props.spent), note: "On this project" });
  if (v.left != null) out.push({ key: "left", label: "Left in the Fund", value: money(v.left), note: v.leftOn ? `In the bank on ${formatCalendarDay(v.leftOn)}` : "" });
  return out;
});
const gaps = computed(() => {
  const v = f.value;
  if (!v) return [];
  const out: string[] = [];
  if (v.unlabelled.cents) out.push(`${money(v.unlabelled.cents)} came into this fund's accounts with no label yet (${v.unlabelled.count} ${v.unlabelled.count === 1 ? "deposit" : "deposits"}).`);
  if (v.elsewhere > 0) out.push(`${money(v.elsewhere)} of assessment payments are labelled to another fund.`);
  return out;
});

const link = (fund: string, project: string | null) => $fetch(`/api/org/funds/${fund}`, { method: "PATCH", body: { orgId: props.orgId, fund: { project } } });
const add = () =>
  saving.run("link", async () => {
    try {
      await link(picked.value, props.projectId);
    } catch (e) {
      toast.error(failureReason(e, "Couldn't link that fund. Try again."));
      return;
    }
    picked.value = "";
    await load();
  });
async function unlink(fund: { id: string; name: string }) {
  const ok = await confirm({ title: `Unlink ${fund.name}?`, body: "The fund, its money and its labels stay as they are. This section stops showing it.", confirmLabel: "Unlink" });
  if (!ok) return;
  await saving.run(fund.id, async () => {
    try {
      await link(fund.id, null);
    } catch (e) {
      toast.error(failureReason(e, "Couldn't unlink that fund. Try again."));
      return;
    }
    await load();
  });
}
</script>

<template>
  <section v-if="shown" :ref="saving.root" class="ios-card p-4 lg:p-5" aria-labelledby="project-funding" data-testid="project-funding">
    <h2 id="project-funding" class="type-card">How It Was Paid For</h2>
    <p v-if="problem" role="alert" class="mt-1 text-sm text-destructive">{{ problem }}</p>

    <form v-else-if="offers" class="mt-1" @submit.prevent="add">
      <p class="text-sm t-text-muted">If owners paid a special assessment for this, choose its fund to see what came in and what is left.</p>
      <div class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
        <div class="grid min-w-0 flex-1 gap-1.5 sm:max-w-sm">
          <Label for="project-fund">Fund</Label>
          <AppCombobox id="project-fund" v-model="picked" :options="answer!.choices.map((c) => ({ value: c.id, label: c.name }))" class="w-full" placeholder="Choose a fund" empty-text="No fund matches." />
        </div>
        <AppButton type="submit" :saving="saving.is('link')" saving-label="Linking…" :disabled="!picked">Link Fund</AppButton>
      </div>
    </form>

    <template v-else-if="f">
      <p class="mt-1 flex flex-wrap items-center gap-x-2 text-sm t-text-muted">
        {{ names }}
        <template v-if="answer?.canLink">
          <ActionButton v-for="x in answer.funds.filter((y) => y.own && !y.closed)" :key="x.id" link class="text-xs" :saving="saving.is(x.id)" :aria-label="`Unlink ${x.name}`" @click="unlink(x)">Unlink</ActionButton>
        </template>
      </p>
      <dl class="mt-3 grid gap-x-6 gap-y-4 sm:grid-cols-2" :class="figures.length > 3 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'">
        <div v-for="x in figures" :key="x.key" :data-testid="`funding-${x.key}`">
          <dt class="text-sm t-text-secondary">{{ x.label }}</dt>
          <dd class="mt-0.5 text-xl font-semibold tabular-nums t-text">{{ x.value }}</dd>
          <dd v-if="x.note" class="mt-0.5 text-xs t-text-muted">{{ x.note }}</dd>
        </div>
      </dl>
      <p v-if="f.borrowingCost > 0" class="mt-4 text-sm t-text-muted" data-testid="funding-borrowing">Borrowing cost {{ money(f.borrowingCost) }} in interest and bank fees, which is not part of the project's cost.</p>
      <p v-if="gaps.length" class="mt-4 flex items-start gap-2 text-sm t-text" data-testid="funding-gaps">
        <Icon name="lucide:tag" class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
        <span>From Owners is final once this money is labelled. {{ gaps.join(" ") }} <NuxtLink :to="buildOrgPath('/admin/past-years')" class="font-medium underline underline-offset-2">Label them in Past Years</NuxtLink></span>
      </p>
    </template>
  </section>
</template>
