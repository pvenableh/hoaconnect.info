<!--
  PaymentCollectionsDesk — the collections desk (docs/spec-payments-desk.md §5):
  who has paid this month, what was billed and collected (each figure opens its
  rows), and who is late in three stages. A phone lists a stage's households
  (`PaymentWhoPaid`); the desk has a table with checkboxes and the W5.5 keys.
  A household opens a sheet with Record Payment, Send Reminder Now and
  Statement, and for a manager who may ask, Ask to Waive and Move per charge
  (plan-payments-easy 4.15); several take reminders or statements together.

  Payment plans (docs/spec-payment-plans.md §8.2): a household says it is on
  one, behind on one or has asked; a Plans tab filters them; the household
  sheet shows each plan and, for an admin or a board seat, asks for one.

  Below the stages, the "I've sent it" notices waiting 10 days or more
  (`PaymentNoticesToLookAt`, spec-payment-options §6.4), then what late fees
  and interest post tomorrow (`PaymentWillPost`, §19.7).

  It reads GET /api/org/money/desk and computes no money
  (core/shared/money/desk.ts). Admin Payments and a manager's Who Owes tab
  both mount it.
-->
<script setup lang="ts">
import { formatCalendarDay } from "#core/shared/calendar-day";
import { defaultStage, LATE_STAGES, STAGE_WORDS, type Desk, type DeskHousehold, type DeskStage } from "#core/shared/money/desk";
import { dollars, householdWords, paidSentence } from "#core/shared/money/who-paid";
import { localDay } from "#core/shared/billing/bills";
import type { PlanView } from "#core/shared/billing/payment-plan-run";
import { LIST_KEYS, stepRow } from "#core/shared/shortcuts";
import { useShortcuts } from "#core/app/composables/useShortcuts";
import { usePhoneLayout } from "#core/app/composables/usePhoneLayout";
import type { SelectionAction } from "~/components/App/selection";
import type { DataTableSort } from "~/components/App/DataTable.vue";

type DeskResponse = Desk & {
  quickbooksLeads: boolean;
  /** Who makes the bills; absent on an older answer. */
  billedBy?: "app" | "quickbooks" | "other_system";
  /** Money nobody has named yet (spec-payments-desk §18.1). */
  needsName?: { count: number; amount: number } | null;
  access: { canRecord: boolean; canRemind: boolean; canStatements: boolean; canBill: boolean; canCredit?: boolean };
  /** Per charge, for a manager who may ask to Move or Waive (plan-payments-easy 4.15); else null. */
  asks?: Record<string, { movable: boolean; pending: boolean }> | null;
  /** Payment plans asked or running. */
  plans?: PlanView[];
};

const props = withDefaults(
  defineProps<{
    orgId: string | null;
    /** Bumped by the page after a write, so the desk reads again. */
    version?: number;
    /** Whether a charge row opens its record (not for a manager: that page is the board's). */
    chargeLinks?: boolean;
  }>(),
  { version: 0, chargeLinks: true },
);
const emit = defineEmits<{ changed: []; "set-up-dues": []; "needs-name": [] }>();

const { buildOrgPath } = useOrgNavigation();
const phone = usePhoneLayout();

const desk = ref<DeskResponse | null>(null);
const failed = ref(false);
async function load() {
  const orgId = props.orgId;
  if (!orgId) return;
  failed.value = false;
  try {
    const next = await $fetch<DeskResponse>("/api/org/money/desk", { query: { orgId } });
    if (orgId === props.orgId) desk.value = next;
  } catch {
    if (!desk.value) failed.value = true;
  }
}
watch(
  () => props.orgId,
  () => {
    desk.value = null;
    void load();
  },
);
watch(() => props.version, load);
onMounted(load);

const day = (d?: string | null) => (d ? formatCalendarDay(d, { month: "short", day: "numeric" }) : "");
const money = (c: number) => dollars(c / 100);
const monthName = computed(() => (desk.value ? formatCalendarDay(`${desk.value.month.key}-01`, { month: "long" }) : ""));

/** With nothing billed: what to do about it depends on who sends the bills. */
const noBills = computed(
  () =>
    ({
      app: "Set up dues to bill every home each month.",
      quickbooks: "Your bookkeeper sends the bills from QuickBooks. They show here once QuickBooks is connected.",
      other_system: "Your other system sends the bills. What each home owes is kept there.",
    })[desk.value?.billedBy ?? "app"],
);

// ── Facts ──────────────────────────────────────────────────────────────────
const sentence = computed(() => {
  const d = desk.value;
  if (!d) return "";
  const owed = `${money(d.figures.outstandingCents)} outstanding`;
  const paid = paidSentence(d.paid);
  return paid ? `${paid} · ${owed}` : owed;
});

type FigureKey = "billed" | "collected" | "rate";
const openFigure = ref<FigureKey | null>(null);
const shownFigure = ref<FigureKey>("billed");
watch(openFigure, (v) => v && (shownFigure.value = v));
const chargeById = computed(() => new Map((desk.value?.chargeRows ?? []).map((c) => [c.id, c])));
const figureTitle = computed(
  () => ({ billed: `Billed for ${monthName.value}`, collected: `Collected in ${monthName.value}`, rate: `Collected toward ${monthName.value} charges` })[shownFigure.value],
);
const figureRows = computed(() => {
  const d = desk.value;
  if (!d) return [] as Array<{ id: string; label: string; meta: string; amount: number }>;
  if (shownFigure.value === "collected") {
    return d.lines.map((l) => {
      const c = l.charge ? chargeById.value.get(l.charge) : null;
      const what = l.kind === "refund" ? "Refund" : l.kind === "credit_applied" ? "Credit applied" : "Payment";
      return { id: l.id, label: c ? `${what}: ${c.title}` : what, meta: [c?.who, day(l.date)].filter(Boolean).join(" · "), amount: Number(l.amount) };
    });
  }
  return d.ids[shownFigure.value].flatMap((id) => {
    const c = chargeById.value.get(id);
    return c ? [{ id, label: c.title, meta: [c.who, c.unit, c.due ? `due ${day(c.due)}` : ""].filter(Boolean).join(" · "), amount: c.amount }] : [];
  });
});

// ── Payment plans ──────────────────────────────────────────────────────────
type PlanKind = "behind" | "active" | "asked";
const PLAN_CHIP: Record<PlanKind, { label: string; tone: "bad" | "good" | "info" }> = {
  behind: { label: "Plan behind", tone: "bad" },
  active: { label: "On a plan", tone: "good" },
  asked: { label: "Plan asked", tone: "info" },
};
const kindOf = (p: PlanView): PlanKind => (p.status === "asked" ? "asked" : p.state?.state === "late" ? "behind" : "active");
const plansOf = (h: DeskHousehold) => (desk.value?.plans ?? []).filter((p) => p.member.id && p.member.id === h.memberId);
/** One chip a household: behind before running before asked. */
const planChip = (h: DeskHousehold) => {
  const kinds = new Set(plansOf(h).map(kindOf));
  const kind = (["behind", "active", "asked"] as const).find((k) => kinds.has(k));
  return kind ? PLAN_CHIP[kind] : null;
};
const planFilter = ref<"all" | PlanKind>("all");
const onPlans = computed(() => (desk.value?.households ?? []).filter((h) => plansOf(h).length));
const planFilters = computed(() => [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "behind", label: "Behind" },
  { value: "asked", label: "Asked" },
]);
const today = localDay();

// ── Stages ─────────────────────────────────────────────────────────────────
const stage = ref<DeskStage | "plans">("current");
let chosen = false;
watch(desk, (d) => {
  if (!d || chosen) return;
  stage.value = defaultStage(d.stages);
  chosen = true;
});
const households = computed(() => desk.value?.households ?? []);
const inStage = computed(() => {
  if (stage.value !== "plans") return households.value.filter((h) => h.stage === stage.value);
  // "Active" counts a plan that is behind too: it is still running.
  const wanted = planFilter.value;
  return onPlans.value.filter((h) =>
    plansOf(h).some((p) => wanted === "all" || kindOf(p) === wanted || (wanted === "active" && kindOf(p) === "behind")),
  );
});
const currentCount = computed(() => households.value.filter((h) => h.stage === "current").length);
const tabs = computed(() => [
  ...LATE_STAGES.map((s) => ({ value: s, label: STAGE_WORDS[s], count: desk.value?.stages.find((x) => x.stage === s)?.households ?? 0 })),
  // The phone lists who is late; the households not yet late follow when there are any.
  ...(!phone.value || currentCount.value ? [{ value: "current", label: STAGE_WORDS.current, count: currentCount.value }] : []),
  ...(onPlans.value.length ? [{ value: "plans", label: "Plans", count: onPlans.value.length }] : []),
]);
const emptyText = computed(() =>
  stage.value === "plans" ? "No plans like that." : stage.value === "past_grace" ? "No one is past grace." : stage.value === "sixty" ? "No one is 60 days late." : stage.value === "reminded" ? "No one is within grace." : "No one owes without being late.",
);

/** Why a household is not late, when it isn't: the payment on its way, or the waiting credit. */
const notLate = (h: DeskHousehold) => (h.onItsWayCents ? "On its way" : h.heldCents ? "Paid ahead, not posted yet" : "");
const lateWords = (h: DeskHousehold) => {
  if (h.daysLate > 0) return `${h.daysLate} ${h.daysLate === 1 ? "day" : "days"} late`;
  return notLate(h) || (h.oldestDue ? `Due ${day(h.oldestDue)}` : "");
};
const metaOf = (h: DeskHousehold) =>
  [planChip(h)?.label, h.unitLabels.join(", "), lateWords(h), h.lastReminder ? `reminded ${day(h.lastReminder.at)}` : ""].filter(Boolean).join(" · ");

// ── Selection ──────────────────────────────────────────────────────────────
const access = computed(() => desk.value?.access ?? { canRecord: false, canRemind: false, canStatements: false, canBill: false });
const canSelect = computed(() => access.value.canRemind || access.value.canStatements);
const selecting = ref(false);
const selected = ref(new Set<string>());
const selectedRows = computed(() => households.value.filter((h) => selected.value.has(h.key)));
function toggle(h: DeskHousehold) {
  const next = new Set(selected.value);
  if (next.has(h.key)) next.delete(h.key);
  else next.add(h.key);
  selected.value = next;
}
function enterSelection(h?: DeskHousehold) {
  selecting.value = true;
  selected.value = new Set(h ? [h.key] : []);
}
function leaveSelection() {
  selecting.value = false;
  selected.value = new Set();
}
const allChosen = computed(() => !!inStage.value.length && inStage.value.every((h) => selected.value.has(h.key)));
const chooseAll = () => (selected.value = new Set([...selected.value, ...inStage.value.map((h) => h.key)]));
// The phone's bar has room for one verb beside the count at 375; with Remind
// there, Statements waits behind ⋯.
const statementsVerb = () => statements(selectedRows.value);
const bulkActions = computed<SelectionAction[]>(() =>
  access.value.canRemind
    ? [{ label: "Remind", icon: "lucide:bell", testid: "remind-selected", run: () => remind(selectedRows.value) }]
    : [{ label: "Statements", icon: "lucide:mail", testid: "statements-selected", run: statementsVerb }],
);
const bulkMore = computed(() => [
  ...(access.value.canRemind && access.value.canStatements && selected.value.size
    ? [{ label: "Send Statements", icon: "lucide:mail", testid: "statements-selected", onSelect: statementsVerb }]
    : []),
  allChosen.value
    ? { label: "Deselect All", icon: "lucide:list-x", onSelect: () => (selected.value = new Set()) }
    : { label: "Select All", icon: "lucide:list-checks", onSelect: chooseAll },
]);
function downloadSelected() {
  const ids = selectedRows.value.map((h) => h.memberId).filter(Boolean);
  if (!ids.length || !props.orgId) return;
  const year = new Date().getFullYear();
  const q = new URLSearchParams({ orgId: props.orgId, from: `${year}-01-01`, to: new Date().toLocaleDateString("en-CA"), memberIds: ids.join(",") });
  window.open(`/api/org/money/statements/batch.pdf?${q}`, "_blank", "noopener");
}

// ── One household, and its verbs (each its own sheet, opened once this one has closed) ──
const shownKey = ref<string | null>(null);
const sheetOpen = ref(false);
const shown = computed(() => households.value.find((h) => h.key === shownKey.value) ?? null);
const shownCharges = computed(() => (shown.value?.chargeIds ?? []).flatMap((id) => chargeById.value.get(id) ?? []));
/** Titles two of this household's charges share (a plan payment billed in two funds): those rows name their fund. */
const sharedTitles = computed(() => {
  const seen = new Map<string, number>();
  for (const c of shownCharges.value) seen.set(c.title, (seen.get(c.title) ?? 0) + 1);
  return new Set([...seen].filter(([, n]) => n > 1).map(([t]) => t));
});
const chargeMeta = (c: { title: string; fund?: string; due: string | null }) =>
  [sharedTitles.value.has(c.title) ? c.fund : "", c.due ? `Due ${day(c.due)}` : ""].filter(Boolean).join(" · ") || undefined;
function openHousehold(h: DeskHousehold) {
  shownKey.value = h.key;
  sheetOpen.value = true;
}
const remindOpen = ref(false);
const remindFor = ref<DeskHousehold[]>([]);
const statementOpen = ref(false);
const statementFor = ref<DeskHousehold[]>([]);
const recordOpen = ref(false);
const recordFor = ref<string | null>(null);
const after = (open: () => void) => {
  sheetOpen.value = false;
  void nextTick(open);
};
const creditOpen = ref(false);
const creditFor = ref<DeskHousehold | null>(null);
function credit(h: DeskHousehold) {
  creditFor.value = h;
  after(() => (creditOpen.value = true));
}
function remind(list: DeskHousehold[]) {
  if (!list.length) return;
  remindFor.value = list;
  after(() => (remindOpen.value = true));
}
function statements(list: DeskHousehold[]) {
  if (!list.length) return;
  statementFor.value = list;
  after(() => (statementOpen.value = true));
}
function record(h: DeskHousehold) {
  recordFor.value = h.memberId;
  after(() => (recordOpen.value = true));
}
// A manager's Ask to Waive and Move (4.15). The board asks from the charge itself.
const askFor = (id: string) => (props.chargeLinks ? null : (desk.value?.asks?.[id] ?? null));
const askOpen = ref(false);
const askMode = ref<"waive" | "move">("waive");
const asking = ref<{ id: string; title: string; who: string; owed: number; memberId: string | null } | null>(null);
function ask(mode: "waive" | "move", c: { id: string; title: string; amount: number; remaining?: number | null }) {
  const h = shown.value;
  if (!h) return;
  askMode.value = mode;
  asking.value = { id: c.id, title: c.title, who: h.name, owed: c.remaining ?? c.amount, memberId: h.memberId };
  after(() => (askOpen.value = true));
}
// Ask for a payment plan on a household's behalf: an admin or a board seat, per home with no plan.
const planHomes = (h: DeskHousehold) => {
  if (!access.value.canCredit || !h.memberId || h.daysLate <= 0) return [];
  const taken = new Set(plansOf(h).map((p) => p.unit));
  return (h.homes ?? []).filter((u) => !taken.has(u.id));
};
const planAsk = ref<{ unitId: string; memberId: string } | null>(null);
function askPlan(h: DeskHousehold, unitId: string) {
  const memberId = h.memberId!;
  after(() => (planAsk.value = { unitId, memberId }));
}
/** Bumped after a payment is recorded here, so the will-post list reads again. */
const paidVersion = ref(0);
function reminded() {
  if (selecting.value || selected.value.size) leaveSelection();
  void load();
}
function recorded() {
  paidVersion.value++;
  void load();
  emit("changed");
}

// ── The desk's table ───────────────────────────────────────────────────────
const columns = computed(() => [
  ...(canSelect.value ? [{ key: "__select", label: "", class: "w-10", hideOnMobile: true }] : []),
  { key: "name", label: "Household", sortable: true },
  { key: "units", label: "Units", value: (h: DeskHousehold) => h.unitLabels.join(", ") },
  { key: "owedCents", label: "Owed", align: "right" as const, sortable: true, class: "tabular-nums" },
  { key: "oldestDue", label: "Oldest due", sortable: true },
  { key: "daysLate", label: "Days late", align: "right" as const, sortable: true, class: "tabular-nums" },
  { key: "stage", label: "Stage" },
  { key: "lastReminder", label: "Last reminder", value: (h: DeskHousehold) => h.lastReminder?.at ?? "" },
  { key: "autopay", label: "Autopay" },
  { key: "actions", label: "Actions", align: "right" as const },
]);
const sort = ref<DataTableSort | null>(null);
const tone = (s: DeskStage) => (s === "current" ? "neutral" : s === "reminded" ? "warn" : "bad");

// W5.5's keys, as AppResourceIndex has them.
const tableEl = ref<HTMLElement | null>(null);
let currentKey: string | null = null;
const rows = () => [...(tableEl.value?.querySelectorAll<HTMLElement>(".data-table__row[data-flip-id]") ?? [])];
const live = () => !phone.value && !!tableEl.value && tableEl.value.offsetParent !== null && !document.querySelector('[aria-modal="true"], [role="alertdialog"]');
function currentRow(list = rows()) {
  return list.find((r) => r === document.activeElement) ?? list.find((r) => r.dataset.flipId === currentKey) ?? null;
}
function move(dir: 1 | -1) {
  const list = rows();
  const at = currentRow(list);
  const el = list[stepRow(at ? list.indexOf(at) : -1, list.length, dir)];
  if (!el) return;
  currentKey = el.dataset.flipId ?? null;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest" });
}
useShortcuts([
  { ...LIST_KEYS.next, when: live, run: () => move(1) },
  { ...LIST_KEYS.prev, when: live, run: () => move(-1) },
  {
    ...LIST_KEYS.open,
    when: live,
    claim: () => (!document.activeElement || document.activeElement === document.body) && !!currentRow(),
    run: () => currentRow()?.click(),
  },
  {
    ...LIST_KEYS.select,
    when: () => live() && canSelect.value,
    claim: () => !!currentRow(),
    run: () => {
      const h = households.value.find((x) => x.key === currentRow()?.dataset.flipId);
      if (h) toggle(h);
    },
  },
]);
</script>

<template>
  <div class="space-y-4" data-testid="collections-desk">
    <div v-if="failed" role="alert" class="ios-card p-4 flex items-center justify-between gap-3">
      <p class="type-body t-text">The desk could not be loaded.</p>
      <AppButton variant="outline" size="sm" @click="load">Try Again</AppButton>
    </div>

    <template v-else-if="!desk">
      <div class="river-skeleton h-6 w-64" />
      <div v-for="i in 6" :key="i" class="river-skeleton h-12 w-full" data-testid="desk-skeleton" />
    </template>

    <template v-else>
      <div class="space-y-1">
        <p class="type-body t-text tabular-nums" data-testid="who-paid-facts">{{ sentence }}</p>
        <p v-if="desk.booksStart" class="type-meta t-text-muted" data-testid="desk-books-start">
          Your books in HOA Connect start {{ formatCalendarDay(desk.booksStart) }}.
        </p>
        <p v-else class="type-meta t-text-muted tabular-nums flex flex-wrap items-center gap-x-2" data-testid="desk-figures">
          <AppButton variant="link" size="sm" class="h-auto p-0 type-meta t-text-muted" data-testid="desk-billed" @click="openFigure = 'billed'">
            Billed {{ money(desk.figures.billedCents) }}
          </AppButton>
          <span aria-hidden="true">·</span>
          <AppButton variant="link" size="sm" class="h-auto p-0 type-meta t-text-muted" data-testid="desk-collected" @click="openFigure = 'collected'">
            Collected {{ money(desk.figures.collectedCents) }}
          </AppButton>
          <template v-if="desk.figures.ratePercent != null">
            <span aria-hidden="true">·</span>
            <AppButton variant="link" size="sm" class="h-auto p-0 type-meta t-text-muted" data-testid="desk-rate" @click="openFigure = 'rate'">
              {{ desk.figures.ratePercent }}% of {{ monthName }} bills paid
            </AppButton>
          </template>
        </p>
        <AppButton v-if="desk.needsName" variant="link" size="sm" class="h-auto p-0 type-meta t-text tabular-nums" data-testid="desk-needs-name" @click="emit('needs-name')">
          {{ desk.needsName.count }} {{ desk.needsName.count === 1 ? "payment needs a name" : "payments need a name" }} · {{ money(Math.round(desk.needsName.amount * 100)) }}
        </AppButton>
      </div>

      <AppEmptyState
        v-if="!households.length && !desk.paid.billed"
        icon="lucide:receipt"
        title="No bills this month"
        :description="noBills"
      >
        <AppButton v-if="access.canBill" variant="outline" data-testid="desk-set-up-dues" @click="emit('set-up-dues')">Set Up Dues</AppButton>
      </AppEmptyState>
      <AppEmptyState
        v-else-if="!households.length"
        icon="lucide:check-check"
        title="Everyone is paid up"
        description="Households that owe will show here, longest late first."
        data-testid="desk-paid-up"
      />

      <template v-else>
        <AppTabLine v-model="stage" :items="tabs" label="How late" />
        <AppSegmentedControl v-if="stage === 'plans'" v-model="planFilter" :items="planFilters" size="sm" label="Which plans" data-testid="desk-plan-filter" />

        <PaymentWhoPaid
          v-if="phone"
          :households="inStage"
          :meta-of="metaOf"
          :selecting="selecting"
          :selected="selected"
          :can-select="canSelect"
          :empty-text="emptyText"
          @open="openHousehold"
          @toggle="toggle"
          @enter="enterSelection"
        />

        <template v-else>
          <div v-if="selected.size" class="flex flex-wrap items-center gap-2" role="toolbar" aria-label="households selected" data-testid="desk-bulk-bar">
            <span class="type-meta t-text-muted tabular-nums" aria-live="polite">{{ householdWords(selected.size) }} selected</span>
            <AppButton v-if="access.canRemind" size="sm" variant="outline" data-testid="desk-bulk-remind" @click="remind(selectedRows)">Remind Selected</AppButton>
            <AppButton v-if="access.canStatements" size="sm" variant="outline" data-testid="desk-bulk-send" @click="statements(selectedRows)">Send Statements</AppButton>
            <AppButton v-if="access.canStatements" size="sm" variant="outline" data-testid="desk-bulk-download" @click="downloadSelected">Download Statements</AppButton>
            <AppButton size="sm" variant="ghost" @click="leaveSelection">Clear</AppButton>
          </div>
          <div ref="tableEl" class="ios-card overflow-hidden px-2 pb-2">
            <AppDataTable v-model:sort="sort" :columns="columns" :rows="inStage" row-key="key" :empty-title="emptyText" @row-click="openHousehold">
              <template #cell-__select="{ row }">
                <span class="inline-flex" @click.stop @keydown.stop>
                  <Checkbox :model-value="selected.has(row.key)" :aria-label="`Select ${row.name}`" @update:model-value="toggle(row)" />
                </span>
              </template>
              <template #cell-name="{ row }">
                <span class="t-text">{{ row.name }}</span>
                <AppStatusDot v-if="planChip(row)" class="ml-2" :tone="planChip(row)!.tone" :label="planChip(row)!.label" data-testid="desk-plan-chip" />
              </template>
              <template #cell-owedCents="{ row }"><span class="font-medium t-text">{{ money(row.owedCents) }}</span></template>
              <template #cell-oldestDue="{ row }"><span class="t-text-muted">{{ day(row.oldestDue) }}</span></template>
              <template #cell-daysLate="{ row }"><span>{{ row.daysLate || "—" }}</span></template>
              <template #cell-stage="{ row }">
                <AppStatusDot :tone="tone(row.stage)" :label="notLate(row) && row.stage === 'current' ? notLate(row) : STAGE_WORDS[row.stage as DeskStage]" />
              </template>
              <template #cell-lastReminder="{ row }">
                <span class="t-text-muted">{{ row.lastReminder ? day(row.lastReminder.at) : "—" }}</span>
              </template>
              <template #cell-autopay="{ row }"><span class="t-text-muted">{{ row.autopay ? "On" : "—" }}</span></template>
              <template #cell-actions="{ row }">
                <div class="flex justify-end" @click.stop @keydown.stop>
                  <DropdownMenu v-if="row.memberId && canSelect">
                    <DropdownMenuTrigger as-child>
                      <AppButton variant="ghost" size="icon-sm" aria-label="More actions" title="More actions">
                        <Icon name="lucide:more-horizontal" />
                      </AppButton>
                    </DropdownMenuTrigger>
                    <AppDropdownMenuContent align="end">
                      <DropdownMenuItem v-if="access.canRecord" @click="record(row)">Record Payment</DropdownMenuItem>
                      <DropdownMenuItem v-if="access.canRemind" @click="remind([row])">Send Reminder Now</DropdownMenuItem>
                      <DropdownMenuItem v-if="access.canStatements" @click="statements([row])">Statement</DropdownMenuItem>
                      <DropdownMenuItem v-for="u in planHomes(row)" :key="u.id" data-testid="desk-row-ask-plan" @click="askPlan(row, u.id)">
                        Ask for a Plan<template v-if="(row.homes?.length ?? 0) > 1"> · {{ u.label }}</template>
                      </DropdownMenuItem>
                    </AppDropdownMenuContent>
                  </DropdownMenu>
                </div>
              </template>
            </AppDataTable>
          </div>
        </template>
      </template>

      <PaymentNoticesToLookAt v-if="access.canRecord && orgId" :org-id="orgId" :version="version + paidVersion" @changed="recorded" />
      <PaymentWillPost :org-id="orgId" :version="version + paidVersion" />
    </template>

    <AppSelectionBar
      v-if="phone && selecting"
      :count="selectedRows.length"
      :noun="{ one: 'household', other: 'households' }"
      :actions="bulkActions"
      :more="bulkMore"
      @done="leaveSelection"
    />

    <!-- One household: what it owes, and the three verbs. -->
    <AppBottomSheet v-model:open="sheetOpen" :title="shown?.name ?? 'Household'" :detents="['medium', 'large']" :confirm-discard="false">
      <div v-if="shown" class="space-y-4" data-testid="household-sheet">
        <div class="space-y-1">
          <p class="type-body t-text tabular-nums">
            Owes {{ money(shown.owedCents) }}<template v-if="shown.unitLabels.length || lateWords(shown)">
              · {{ [shown.unitLabels.join(", "), lateWords(shown)].filter(Boolean).join(" · ") }}</template>
          </p>
          <p v-if="shown.lastReminder" class="type-meta t-text-muted" data-testid="household-last-reminded">
            Last reminded {{ day(shown.lastReminder.at) }} (by email)
          </p>
          <p v-if="shown.autopay" class="type-meta t-text-muted">Autopay on</p>
          <p v-if="shown.heldCents" class="type-meta t-text-muted" data-testid="household-held">
            {{ money(shown.heldCents) }} waits for a paid-ahead credit to post. It is not late.
          </p>
          <p v-if="shown.onItsWayCents" class="type-meta t-text-muted">{{ money(shown.onItsWayCents) }} is on its way from the bank.</p>
        </div>
        <div v-for="p in plansOf(shown)" :key="p.id" class="space-y-1" data-testid="household-plan">
          <PaymentPlanCard
            :plan="p"
            :org-id="orgId"
            :today="today"
            :heading="(shown.homes?.length ?? 0) > 1 ? (shown.homes.find((u) => u.id === p.unit)?.label ?? null) : null"
            staff
            :can-withdraw="!!access.canCredit"
            :can-end="!!access.canCredit"
            @changed="load"
          />
          <NuxtLink v-if="p.status === 'asked' && access.canCredit" :to="buildOrgPath('/approvals')" class="type-meta t-text-accent inline-flex min-h-11 items-center px-1 underline-offset-2 hover:underline">
            Decide it in Approvals
          </NuxtLink>
        </div>
        <AppGroupedList as="ul" aria-label="Open charges">
          <li v-for="c in shownCharges" :key="c.id">
            <AppGroupedRow
              :title="c.title"
              :meta="chargeMeta(c)"
              :trailing="dollars(c.remaining ?? c.amount)"
              :to="chargeLinks ? buildOrgPath(`/admin/payments/charges/${c.id}`) : undefined"
            />
            <template v-if="askFor(c.id)">
              <p v-if="askFor(c.id)!.pending" class="type-meta t-text-muted px-4 pb-3" data-testid="household-ask-waiting">
                Waiting on the board
              </p>
              <div v-else class="flex flex-wrap gap-2 px-4 pb-3">
                <AppButton variant="outline" size="sm" data-testid="household-ask-waive" @click="ask('waive', c)">Ask to Waive</AppButton>
                <AppButton v-if="askFor(c.id)!.movable" variant="outline" size="sm" data-testid="household-ask-move" @click="ask('move', c)">
                  Ask to Move
                </AppButton>
              </div>
            </template>
          </li>
        </AppGroupedList>
        <PaymentHouseholdPayLink
          v-if="shown.memberId && access.canRecord && orgId"
          :org-id="orgId"
          :member-id="shown.memberId"
          :home="shown.unitLabels.join(', ') || shown.name"
        />
        <div v-if="shown.memberId" class="flex flex-col gap-2">
          <AppButton v-if="access.canRecord" class="w-full" data-testid="household-record" @click="record(shown)">
            <Icon name="lucide:banknote" class="w-4 h-4 mr-1.5" /> Record Payment
          </AppButton>
          <AppButton v-if="access.canRemind" variant="outline" class="w-full" data-testid="household-remind" @click="remind([shown])">
            <Icon name="lucide:bell" class="w-4 h-4 mr-1.5" /> Send Reminder Now
          </AppButton>
          <AppButton v-if="access.canStatements" variant="outline" class="w-full" data-testid="household-statement" @click="statements([shown])">
            <Icon name="lucide:file-text" class="w-4 h-4 mr-1.5" /> Statement
          </AppButton>
          <AppButton v-for="u in planHomes(shown)" :key="u.id" variant="outline" class="w-full" data-testid="household-ask-plan" @click="askPlan(shown, u.id)">
            <Icon name="lucide:calendar-range" class="w-4 h-4 mr-1.5" /> Ask for a Plan<template v-if="(shown.homes?.length ?? 0) > 1"> · {{ u.label }}</template>
          </AppButton>
          <AppButton v-if="access.canCredit" variant="outline" class="w-full" data-testid="household-credit" @click="credit(shown)">
            <Icon name="lucide:circle-plus" class="w-4 h-4 mr-1.5" /> Issue a Credit
          </AppButton>
        </div>
      </div>
    </AppBottomSheet>

    <Dialog :open="openFigure !== null" @update:open="(v: boolean) => { if (!v) openFigure = null }">
      <DialogContent class="max-w-lg">
        <DialogHeader>
          <DialogTitle>{{ figureTitle }}</DialogTitle>
          <DialogDescription v-if="desk">{{ formatCalendarDay(desk.month.start) }} to {{ formatCalendarDay(desk.month.end) }}</DialogDescription>
        </DialogHeader>
        <ul class="max-h-[60vh] overflow-y-auto divide-y divide-black/[0.06] dark:divide-white/[0.08]" data-testid="desk-figure-rows">
          <li v-for="r in figureRows" :key="r.id" class="flex items-start justify-between gap-3 py-2">
            <span class="min-w-0">
              <span class="block truncate t-text">{{ r.label }}</span>
              <span class="block truncate text-xs t-text-muted">{{ r.meta }}</span>
            </span>
            <span class="shrink-0 tabular-nums t-text">{{ dollars(r.amount) }}</span>
          </li>
          <li v-if="!figureRows.length" class="py-6 text-center text-sm t-text-muted">Nothing here yet.</li>
        </ul>
      </DialogContent>
    </Dialog>

    <PaymentPlanAskSheet
      v-if="planAsk"
      :open="true"
      :org-id="orgId"
      :unit-id="planAsk.unitId"
      :member-id="planAsk.memberId"
      staff
      @asked="load"
      @withdrawn="load"
      @update:open="(v: boolean) => !v && (planAsk = null)"
    />
    <PaymentDeskAskSheet v-if="desk?.asks && !chargeLinks" v-model:open="askOpen" :org-id="orgId" :mode="askMode" :charge="asking" @asked="load" />
    <PaymentCreditSheet v-if="access.canCredit" v-model:open="creditOpen" :org-id="orgId" :member-id="creditFor?.memberId ?? null" :name="creditFor?.name" @asked="emit('changed')" />
    <PaymentRemindSheet v-if="access.canRemind" v-model:open="remindOpen" :org-id="orgId" :households="remindFor" @sent="reminded" />
    <PaymentDeskStatementSheet v-if="access.canStatements" v-model:open="statementOpen" :org-id="orgId" :households="statementFor" @sent="leaveSelection" />
    <ReceivablesRecordPaymentSheet
      v-if="access.canRecord && orgId"
      v-model:open="recordOpen"
      :org-id="orgId"
      :prefill="{ memberId: recordFor }"
      @recorded="recorded"
    />
  </div>
</template>
