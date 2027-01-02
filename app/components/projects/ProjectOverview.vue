<!--
  ProjectOverview — one project at a glance (docs/spec-project-story.md §5):
  what it cost and where the money went, what happened in order, the payments
  behind the cost, its files and who did the work. A phone reads the same, in
  that order.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { ProjectRow } from "#core/app/composables/useProjects";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { failureReason } from "#core/shared/failure-reason";
import { projectFileOut, type ProjectFile } from "#core/shared/projects/files";
import { eventsByKind, paidByVendor, spendOverTime } from "#core/shared/projects/figures";
import { wholeCost, wholeEvents, wholePayments, type WholePayment } from "#core/shared/projects/phases";
import type { ProjectRecord } from "#core/shared/vendors/history";
import { dollars } from "./dollars";

const props = defineProps<{ project: ProjectRow; orgId: string; canConnect?: boolean; /** May read the community's books. */ readsBooks?: boolean; linkVendors?: boolean }>();
const emit = defineEmits<{ changed: []; "open-step": [stepId: string | null, projectId?: string]; files: []; "add-phase": []; "move-in": [] }>();

const { buildOrgPath } = useOrgNavigation();
const { confirm } = useConfirm();
const saving = useSaving();

/** With phases, every figure here is the whole project's: its own part and theirs. */
const cost = computed(() => wholeCost(props.project));
const hasPhases = computed(() => !!props.project.children?.length);
/** What Happened as a list beside the cards, or across the page with the cards under it. */
const layout = useCookie<"list" | "across">("project-story-layout", { maxAge: 31536000, sameSite: "lax", default: () => "list" });
const events = computed(() => wholeEvents(props.project));
const across = computed(() => layout.value === "across" && !!events.value.length);
const fundingShown = ref(false);
/** Phases and how it was paid for share a row of their own, so what follows starts one lower. */
const rowAt = computed(() => (hasPhases.value || fundingShown.value ? { cost: "lg:row-start-3", next: "lg:row-start-4", last: "lg:row-start-5" } : { cost: "lg:row-start-2", next: "lg:row-start-3", last: "lg:row-start-4" }));
const under = computed(() => (spend.value.length > 1 ? rowAt.value.next : rowAt.value.cost));
/** The bar: the budget, and what went past it, as shares of whichever is more. */
const bar = computed(() => {
  const { paid, budget } = cost.value;
  if (!budget) return null;
  const whole = Math.max(paid, budget);
  return { within: (Math.min(paid, budget) / whole) * 100, over: (Math.max(0, paid - budget) / whole) * 100 };
});
/** Two payment days or more make a line. */
const spend = computed(() => spendOverTime(payments.value));
const kinds = computed(() => eventsByKind(events.value));
const vendorPaid = computed(() => paidByVendor(payments.value));
/** Against the budget, in words. */
const against = computed(() => {
  const { budget, over } = cost.value;
  if (budget == null || over == null) return null;
  if (over > 0) return `${dollars(over)} over the ${dollars(budget)} budget`;
  return over < 0 ? `${dollars(-over)} left of the ${dollars(budget)} budget` : `On the ${dollars(budget)} budget`;
});

const PAYMENTS = 5;
const allPayments = ref(false);
const payments = computed(() => wholePayments(props.project) ?? []);
const shownPayments = computed(() => (allPayments.value ? payments.value : payments.value.slice(0, PAYMENTS)));
/** Payments with no invoice or receipt on their bank row: said once above the list, and on each. */
const bare = computed(() => payments.value.filter((p) => p.hasPaper === false).length);
const connecting = ref(false);
const offersConnect = computed(() => !!props.canConnect && !!props.project.payments_ready);

async function disconnect(p: WholePayment) {
  const ok = await confirm({
    title: `Take ${dollars(p.amount)} for ${p.label} off ${p.phase ?? "this project"}?`,
    body: "The bank payment and its label in Past Years stay as they are.",
    confirmLabel: "Take Off",
  });
  if (!ok) return;
  await saving.run(p.id, async () => {
    try {
      await $fetch(`/api/org/projects/${p.projectId}/payments/${p.id}`, { method: "DELETE", query: { orgId: props.orgId } });
      emit("changed");
    } catch (e) {
      toast.error(failureReason(e, "Couldn't take that off. Try again."));
    }
  });
}

const FILES = 6;
const allFiles = computed(() => (props.project.files ?? []).map(projectFileOut).filter((f): f is ProjectFile => !!f));
/** A document under Proposals and Contracts is not listed again here (the same file, to the byte); the Files tab still has it. */
const proposals = ref<ProjectRecord[]>([]);
const files = computed(() => {
  const shown = new Set(proposals.value.map((r) => r.fileSize).filter(Boolean));
  return allFiles.value.filter((f) => !f.filesize || !shown.has(f.filesize));
});
</script>

<template>
  <div :ref="saving.root" class="grid gap-3 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-4" data-testid="project-overview">
    <ProjectsProjectFigures :project="project" class="lg:col-span-2" />

    <div v-show="hasPhases || fundingShown" class="min-w-0 space-y-3 lg:col-span-2 lg:space-y-4">
      <ProjectsProjectPhases v-if="hasPhases" :project="project" @add="emit('add-phase')" @move-in="emit('move-in')" />
      <ProjectsProjectFunding v-if="readsBooks" v-model:shown="fundingShown" :project-id="String(project.id)" :org-id="orgId" :spent="project.payments === null || project.phases === null ? null : cost.paid" />
    </div>

    <!-- The cost first on a phone, beside what was paid over time at the desk. -->
    <section class="ios-card p-4 lg:col-start-2 lg:p-5" :class="[rowAt.cost, spend.length > 1 ? 'lg:self-stretch' : '']" aria-labelledby="project-cost" data-testid="project-cost">
      <h2 id="project-cost" class="type-card">Cost</h2>
      <p class="mt-1 text-3xl font-semibold tabular-nums t-text">{{ dollars(cost.paid) }}</p>
      <p class="text-sm t-text-muted">
        Paid<template v-if="against"> · <span :class="(cost.over ?? 0) > 0 ? 'text-destructive' : ''">{{ against }}</span></template>
      </p>
      <div v-if="bar" class="mt-3 flex h-3 gap-0.5 overflow-hidden rounded-full t-bg-subtle" aria-hidden="true" data-testid="cost-bar">
        <span v-if="bar.within" class="block h-full bg-success" :style="{ width: `${bar.within}%` }" />
        <span v-if="bar.over" class="block h-full bg-destructive" :style="{ width: `${bar.over}%` }" />
      </div>
      <p v-if="bar?.over" class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs t-text-secondary" aria-hidden="true">
        <span class="inline-flex items-center gap-1.5"><span class="size-2 rounded-full bg-success" />Within budget</span>
        <span class="inline-flex items-center gap-1.5"><span class="size-2 rounded-full bg-destructive" />Over budget</span>
      </p>
      <p v-if="project.payments === null" class="mt-2 text-sm t-text-muted">The connected payments didn't load, so this may be low.</p>
      <p v-if="cost.budget && cost.unbudgeted" class="mt-2 text-sm t-text-muted" data-testid="cost-unbudgeted">{{ cost.unbudgeted === 1 ? "1 phase has" : `${cost.unbudgeted} phases have` }} no budget yet, so the budget is not the whole picture.</p>

      <ul v-if="cost.groups.length" class="mt-4 space-y-2.5" aria-label="Where the money went">
        <li v-for="g in cost.groups" :key="g.label">
          <p class="flex items-baseline justify-between gap-3 text-sm">
            <span class="min-w-0 t-text-secondary">{{ g.label }}</span>
            <span class="shrink-0 tabular-nums t-text">{{ dollars(g.amount) }}</span>
          </p>
          <span aria-hidden="true" class="mt-1 block h-1.5 overflow-hidden rounded-full t-bg-subtle">
            <span class="block h-full min-w-1 rounded-full bg-[var(--theme-text-muted)]" :style="{ width: `${g.pct}%` }" />
          </span>
        </li>
      </ul>
    </section>

    <section v-if="spend.length > 1" class="ios-card p-4 lg:col-start-1 lg:flex lg:flex-col lg:self-stretch lg:p-5" :class="rowAt.cost" aria-labelledby="project-spend" data-testid="project-spend">
      <h2 id="project-spend" class="type-card mb-3">Paid Over Time</h2>
      <ProjectsSpendChart :points="spend" :budget="cost.budget" class="lg:flex-1" />
    </section>

    <ProjectsProjectStory :project="project" v-model:layout="layout" :class="across ? ['min-w-0 lg:col-span-2', rowAt.next] : ['min-w-0 lg:col-start-1', under, spend.length > 1 ? '' : 'lg:row-span-2']" @open="(step: string | null, phase?: string) => emit('open-step', step, phase)" />

    <div :class="across ? ['gap-4 space-y-3 lg:col-span-2 lg:columns-2 lg:space-y-4 [&>*]:break-inside-avoid', rowAt.last] : ['space-y-3 lg:col-start-2 lg:space-y-4', rowAt.next]">
      <ProjectsHomeCosts :project-id="String(project.id)" :org-id="orgId" />
      <section v-if="kinds.length" class="ios-card p-4 lg:p-5" aria-labelledby="project-kinds" data-testid="project-kinds">
        <h2 id="project-kinds" class="type-card">Events</h2>
        <ul class="mt-3 space-y-2">
          <li v-for="k in kinds" :key="k.kind" class="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-3 text-sm">
            <span class="t-text-secondary">{{ k.label }}</span>
            <span class="flex items-center gap-2">
              <span aria-hidden="true" class="block h-2.5 min-w-1 rounded-r bg-[var(--theme-accent-mark)]" :style="{ width: `calc((100% - 2rem) * ${k.count / kinds[0]!.count})` }" />
              <span class="tabular-nums t-text">{{ k.count }}</span>
            </span>
          </li>
        </ul>
      </section>

      <section class="ios-card p-4 lg:p-5">
        <ProjectsVendorChips :project-id="String(project.id)" :vendors="project.vendors" :phases="project.phases" :paid="vendorPaid" :can-write="true" @changed="emit('changed')" />
      </section>

      <ProjectsProjectPapers :project="project" :org-id="orgId" :link-vendors="linkVendors" @loaded="proposals = $event" @changed="emit('changed')" />

      <section v-if="payments.length || offersConnect" class="ios-card p-4 lg:p-5" aria-labelledby="project-payments" data-testid="project-payments">
        <div class="flex items-center justify-between gap-3">
          <h2 id="project-payments" class="type-card">Payments</h2>
          <ActionButton v-if="offersConnect" link variant="primary" class="text-xs" icon="lucide:plus" data-testid="payment-connect" @click="connecting = true">Connect</ActionButton>
        </div>
        <p v-if="!payments.length" class="mt-1 text-sm t-text-muted">Connect the bank payments that paid for this, and the cost adds up by itself.</p>
        <p v-if="bare" class="mt-1 text-sm t-text-muted" data-testid="payments-bare">{{ bare }} of {{ payments.length }} {{ bare === 1 ? "has" : "have" }} no invoice or receipt.</p>
        <ul v-if="payments.length" class="mt-2 divide-y divide-[var(--theme-border-light)]">
          <li v-for="p in shownPayments" :key="p.id" class="flex items-center gap-2 py-2 text-sm" data-testid="project-payment">
            <span class="min-w-0 flex-1">
              <span class="block t-text">{{ p.label }}</span>
              <span class="block text-xs t-text-muted">{{ formatCalendarDay(p.date) }}<template v-if="p.phase"> · {{ p.phase }}</template></span>
              <span v-if="p.hasPaper === false" class="flex items-center gap-1 text-xs text-warning" data-testid="payment-bare"><Icon name="lucide:file-x" class="size-3.5 shrink-0" aria-hidden="true" />No invoice or receipt</span>
            </span>
            <span class="shrink-0 tabular-nums t-text">{{ dollars(p.amount) }}</span>
            <ActionButton v-if="offersConnect" size="xs" icon="lucide:x" :saving="saving.is(p.id)" :title="`Take ${p.label}, ${dollars(p.amount)}, off ${p.phase ?? 'this project'}`" @click="disconnect(p)" />
          </li>
        </ul>
        <AppButton v-if="payments.length > PAYMENTS" variant="ghost" size="sm" class="mt-1" @click="allPayments = !allPayments">
          {{ allPayments ? "Show Less" : `Show All ${payments.length} Payments` }}
        </AppButton>
      </section>

      <section class="ios-card p-4 lg:p-5" aria-labelledby="project-papers">
        <div class="flex items-center justify-between gap-3">
          <h2 id="project-papers" class="type-card">Files</h2>
          <ActionButton link variant="primary" class="text-xs" @click="emit('files')">{{ files.length > FILES ? `See All ${allFiles.length}` : allFiles.length ? "Manage" : "Add" }}</ActionButton>
        </div>
        <p v-if="!files.length" class="mt-1 text-sm t-text-muted">{{ allFiles.length ? "Its files are listed under Proposals and Contracts." : "Keep the contract, invoices and warranty here." }}</p>
        <ul v-else class="mt-2 space-y-1.5">
          <li v-for="f in files.slice(0, FILES)" :key="f.id">
            <a :href="f.url" target="_blank" rel="noopener" class="flex items-start gap-2 text-sm t-text hover:underline">
              <Icon :name="f.isImage ? 'lucide:image' : 'lucide:file-text'" class="mt-0.5 size-4 shrink-0 t-text-muted" aria-hidden="true" />
              <span class="min-w-0 break-words line-clamp-2">{{ f.filename || "File" }}</span>
            </a>
          </li>
        </ul>
      </section>

      <section v-if="project.requests?.length" class="ios-card p-4 lg:p-5">
        <h2 class="type-card mb-1">Linked Requests</h2>
        <NuxtLink v-for="r in project.requests" :key="r.id" :to="buildOrgPath(`/admin/requests/${r.id}`)" class="flex items-center gap-2 py-1.5 text-sm t-text hover:underline">
          <span class="min-w-0 flex-1 truncate">{{ r.title }}</span>
          <span class="text-xs capitalize t-text-muted">{{ r.status }}</span>
        </NuxtLink>
      </section>
    </div>

    <ProjectsConnectPaymentSheet v-if="offersConnect" v-model:open="connecting" :project="project" :org-id="orgId" @connected="emit('changed')" />
  </div>
</template>
