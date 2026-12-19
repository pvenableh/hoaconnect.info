<!--
  DuesWizard — set up dues (docs/spec-payments-desk.md §4). Five steps: who
  pays, how much, which funds, when, then the exact charges before anything is
  written. Every number on the last step comes from
  POST /api/org/money/schedules/preview, which makes its charges with the
  billing worker's own function; Start Dues sends the same group to
  POST /api/org/money/schedules.

  `edit` is a group from the Recurring tab: the sheet opens on step 3, who pays
  and how often are fixed, and Save Changes patches that group's schedules
  (amounts from the next period not yet charged).

  `oneHome` opens with "One home" chosen (New charge's Recurring switch),
  `memberId` preselecting that owner's home.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { useId } from "vue";
import {
  CADENCES,
  cadenceWords,
  centsOf,
  defaultStart,
  dollarsOf,
  groupInputOf,
  installmentWords,
  placement,
  previewCsv,
  previewFacts,
  previewRows,
  skippedWords,
  startedWords,
  startMonths,
  type DuesPreview,
  type FundLine,
} from "#core/shared/billing/dues-form";
import type { DuesGroup } from "#core/shared/billing/schedule-group";
import type { Cadence } from "#core/shared/billing/engine";
import type { CoOwnerSplit, SplitMethod } from "#core/shared/billing/split";
import { longDay, usd } from "#core/shared/money/opening";
import { failureReason } from "#core/shared/failure-reason";

interface SetupUnit {
  id: string;
  label: string;
  duesRate: number | null;
  weight: number | null;
  owners: Array<{ memberId: string; name: string; primary: boolean }>;
}
interface Setup {
  quickbooksLeads: boolean;
  booksStart: string | null;
  today: string;
  lateFee: string | null;
  /** Monthly installments can be chosen (PB.9a's field exists). */
  installments?: boolean;
  units: SetupUnit[];
  funds: Array<{ id: string; name: string; kind: string }>;
}

const props = defineProps<{
  open: boolean;
  orgId: string | null;
  edit?: DuesGroup | null;
  oneHome?: boolean;
  memberId?: string | null;
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; saved: [] }>();

const { buildOrgPath } = useOrgNavigation();

const STEPS = ["Who pays", "How much", "Where it goes", "When", "Check and start"] as const;
const step = ref(0);
const setup = ref<Setup | null>(null);
const loadError = ref("");
const error = ref("");
const saving = useSaving();
/** Working out the last step's charges: a read. */
const previewing = ref(false);
const preview = ref<DuesPreview | null>(null);

const whoMode = ref<"all" | "group" | "one">("all");
const picked = ref<string[]>([]);
const oneUnit = ref("");
const coOwner = ref<CoOwnerSplit>("primary");
const method = ref<SplitMethod>("equal");
const amount = ref<string | number>("");
const total = ref<string | number>("");
const rates = ref<Record<string, string | number>>({});
const search = ref("");
const lines = ref<FundLine[]>([{ fundId: "", value: "" }]);
const title = ref("");
const cadence = ref<Cadence>("monthly");
// PB.9a: a quarter's or a year's amount billed as monthly installments.
const billMonthly = ref(false);
const start = ref("");
const endMode = ref<"never" | "date">("never");
const endDate = ref("");
const daysAhead = ref<string | number>(14);
// One key per session: a double press or a retry makes the schedules once.
let clientKey = crypto.randomUUID();

const editing = computed(() => !!props.edit);

// Someone else editing these dues, and the save-time check on the first write
// of a save (plan §3.1, §3.2). The group's rows change together after it, so
// only the lead row's stamp is sent.
const { others: editors } = useEditingPresence("payment_schedules", () => props.edit?.rows[0]?.id ?? null, () => props.open && editing.value, () => props.orgId);
const guard = useSaveGuard({ reload: () => emit("saved") });
// Its value is only a switch: each write sends its own row's stamp (see saveEdit).
watch(() => props.edit?.rows[0]?.date_updated, (d) => (guard.stamp.value = d ?? null), { immediate: true });
const units = computed(() => setup.value?.units ?? []);
const owned = computed(() => units.value.filter((u) => u.owners.length));

const scope = computed<SetupUnit[]>(() => {
  if (whoMode.value === "all") return owned.value;
  const ids = new Set(whoMode.value === "one" ? [oneUnit.value] : picked.value);
  return owned.value.filter((u) => ids.has(u.id));
});

const matches = (u: SetupUnit) => {
  const q = search.value.trim().toLowerCase();
  return !q || `unit ${u.label} ${u.owners.map((o) => o.name).join(" ")}`.toLowerCase().includes(q);
};
const payerOf = (u: SetupUnit) =>
  coOwner.value === "ownership" ? u.owners.map((o) => o.name).join(", ") : (u.owners.find((o) => o.primary) ?? u.owners[0])?.name;

const noWeight = computed(() => scope.value.filter((u) => !(typeof u.weight === "number" && u.weight > 0)));
const noRate = computed(() => scope.value.filter((u) => centsOf(rates.value[u.id]) == null));

const fundTotal = computed<number | null>(() => {
  if (editing.value || method.value === "unit_rate") return null;
  return centsOf(method.value === "equal" ? amount.value : total.value);
});
const placed = computed(() => placement(method.value, fundTotal.value, lines.value));

const months = computed(() => (setup.value ? startMonths(setup.value.today, setup.value.booksStart) : []));

const canNext = computed(() => {
  if (!setup.value || setup.value.quickbooksLeads) return false;
  switch (step.value) {
    case 0:
      return scope.value.length > 0;
    case 1:
      if (method.value === "equal") return editing.value || (centsOf(amount.value) ?? 0) > 0;
      if (method.value === "percent_interest") return noWeight.value.length === 0 && (editing.value || (centsOf(total.value) ?? 0) > 0);
      // Every entry typed is a valid amount, and somebody is billed.
      return scope.value.every((u) => !String(rates.value[u.id] ?? "").trim() || centsOf(rates.value[u.id]) != null) && scope.value.some((u) => (centsOf(rates.value[u.id]) ?? 0) > 0);
    case 2:
      return placed.value.ok;
    case 3: {
      const days = Number(daysAhead.value);
      return (
        !!title.value.trim() &&
        !!start.value &&
        Number.isInteger(days) && days >= 0 && days <= 365 &&
        (endMode.value === "never" || (!!endDate.value && endDate.value >= start.value))
      );
    }
    default:
      return !!preview.value && preview.value.plan.periods.length > 0;
  }
});

const who = computed(() => {
  const first = props.edit?.rows[0];
  if (first) {
    if (first.member) return { member: String((first.member as { id?: string }).id ?? first.member) };
    return Array.isArray(first.audience?.units) ? { units: first.audience!.units! } : ({ all: true } as const);
  }
  if (whoMode.value === "all") return { all: true } as const;
  return { units: scope.value.map((u) => u.id) };
});

const group = computed(() =>
  groupInputOf({
    title: title.value,
    who: who.value,
    method: method.value,
    coOwner: coOwner.value,
    cadence: cadence.value,
    billMonthly: billMonthly.value,
    start: start.value,
    end: endMode.value === "date" ? endDate.value : null,
    daysAhead: Number(daysAhead.value),
    lines: lines.value,
  }),
);

const errorOf = (e: any) => failureReason(e, "Something went wrong.");

function reset() {
  step.value = props.edit ? 2 : 0;
  error.value = "";
  loadError.value = "";
  preview.value = null;
  search.value = "";
  clientKey = crypto.randomUUID();
  const first = props.edit?.rows[0];
  whoMode.value = props.oneHome ? "one" : "all";
  picked.value = [];
  oneUnit.value = "";
  coOwner.value = props.edit?.coOwner ?? "primary";
  method.value = props.edit?.method ?? "equal";
  amount.value = "";
  total.value = "";
  rates.value = {};
  cadence.value = props.edit?.cadence ?? "monthly";
  billMonthly.value = props.edit?.billMonthly ?? false;
  title.value = props.edit?.title ?? "";
  start.value = first?.start_date ? String(first.start_date).slice(0, 10) : "";
  endDate.value = first?.end_date ? String(first.end_date).slice(0, 10) : "";
  endMode.value = endDate.value ? "date" : "never";
  daysAhead.value = first?.generate_days_ahead ?? 14;
  lines.value = props.edit
    ? props.edit.rows.map((r) => ({
        rowId: r.id,
        fundId: r.fund && typeof r.fund === "object" ? String((r.fund as { id?: string }).id ?? "") : String(r.fund ?? ""),
        value: props.edit!.method === "unit_rate" ? String(Number(r.fund_share_bps ?? 10_000) / 100) : dollarsOf(Math.round(Number(r.amount ?? 0) * 100)),
      }))
    : [{ fundId: "", value: "" }];
}

async function load() {
  setup.value = null;
  if (!props.orgId) return;
  try {
    const data = await $fetch<Setup>("/api/org/money/schedules/setup", { query: { orgId: props.orgId } });
    setup.value = data;
    rates.value = Object.fromEntries(data.units.map((u) => [u.id, u.duesRate == null ? "" : dollarsOf(Math.round(u.duesRate * 100))]));
    // Operating reads as "" in the fund picker, whether the row names it or not.
    const operating = data.funds.find((f) => f.kind === "operating")?.id;
    lines.value = lines.value.map((l) => (l.fundId === operating ? { ...l, fundId: "" } : l));
    if (!start.value) start.value = defaultStart(startMonths(data.today, data.booksStart), data.today);
    if (props.memberId) oneUnit.value = data.units.find((u) => u.owners.some((o) => o.memberId === props.memberId))?.id ?? "";
  } catch (e) {
    loadError.value = errorOf(e);
  }
}

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    reset();
    void load();
  },
  { immediate: true },
);

async function saveRates(): Promise<boolean> {
  const changed = scope.value
    .map((u) => ({ unit: u, cents: centsOf(rates.value[u.id]) }))
    .filter(({ unit, cents }) => cents !== (unit.duesRate == null ? null : Math.round(unit.duesRate * 100)));
  if (!changed.length) return true;
  const ok = await saving.run(async () => {
    try {
      await $fetch("/api/org/money/unit-rates", {
        method: "PATCH",
        body: { orgId: props.orgId, rates: changed.map(({ unit, cents }) => ({ unitId: unit.id, dues_rate: cents == null ? null : cents / 100 })) },
      });
      for (const { unit, cents } of changed) unit.duesRate = cents == null ? null : cents / 100;
      return true;
    } catch (e) {
      error.value = errorOf(e);
      return false;
    }
  });
  return ok === true;
}

async function loadPreview() {
  preview.value = null;
  previewing.value = true;
  try {
    preview.value = await $fetch<DuesPreview>("/api/org/money/schedules/preview", {
      method: "POST",
      body: { orgId: props.orgId, group: group.value, ...(props.edit ? { scheduleId: props.edit.rows[0]!.id } : {}) },
    });
  } catch (e) {
    error.value = errorOf(e);
  } finally {
    previewing.value = false;
  }
}

async function next() {
  if (!canNext.value || previewing.value || saving.active.value) return;
  error.value = "";
  if (step.value === 4) return void (await submit());
  if (step.value === 1 && method.value === "unit_rate" && !(await saveRates())) return;
  step.value++;
  // One fund takes the whole amount; a new name follows how often.
  if (step.value === 2 && lines.value.length === 1 && !editing.value) {
    lines.value[0]!.value = method.value === "unit_rate" ? "100" : dollarsOf(fundTotal.value ?? 0);
  }
  if (step.value === 3 && !title.value) title.value = cadenceWords(cadence.value).title;
  if (step.value === 4) await loadPreview();
}

function back() {
  error.value = "";
  step.value = Math.max(0, step.value - 1);
}

function setCadence(value: string) {
  const named = CADENCES.some((c) => c.title === title.value);
  cadence.value = value as Cadence;
  if (named) title.value = cadenceWords(cadence.value).title;
}

const addFund = () => lines.value.push({ fundId: setup.value?.funds.find((f) => f.kind !== "operating" && !lines.value.some((l) => l.fundId === f.id))?.id ?? "", value: "" });
const canAddFund = computed(() => !editing.value && lines.value.length < (setup.value?.funds.length || 1));
// A line funds-off has paused is not in the setup's list; its saved fund still names it.
const fundName = (id: string) => {
  if (!id) return "Operating";
  const saved = props.edit?.rows.map((r) => r.fund as { id?: string; name?: string } | null).find((f) => f?.id === id);
  return setup.value?.funds.find((f) => f.id === id)?.name ?? saved?.name ?? "Operating";
};

const toggleAll = () => {
  picked.value = picked.value.length === owned.value.length ? [] : owned.value.map((u) => u.id);
};

/** Save Changes: title and end for the group, then each amount or the shares that changed. */
async function saveEdit(expect?: { date_updated: string | null }) {
  const edit = props.edit!;
  const g = group.value;
  const first = edit.rows[0]!;
  // The check rides on the first write only, with that row's own stamp; the
  // group's rows change together after it.
  let check = !!expect;
  const patch = (rowId: string, body: Record<string, unknown>) => {
    const stamp = check ? { expect: { date_updated: edit.rows.find((r) => r.id === rowId)?.date_updated ?? null } } : {};
    check = false;
    return $fetch(`/api/org/money/schedules/${rowId}`, { method: "PATCH", body: { orgId: props.orgId, ...body, ...stamp } });
  };
  const end = g.end_date ?? null;
  if (g.title !== edit.title || end !== (first.end_date ? String(first.end_date).slice(0, 10) : null)) {
    await patch(first.id, { title: g.title, end_date: end });
  }
  if (method.value === "unit_rate") {
    const shares = lines.value.map((l) => ({ id: l.rowId!, bps: centsOf(l.value)! }));
    const changed = shares.some((s) => Number(edit.rows.find((r) => r.id === s.id)?.fund_share_bps ?? 10_000) !== s.bps);
    if (changed && edit.rows.length > 1) await patch(first.id, { fund_share_bps: shares });
    return;
  }
  for (const line of lines.value) {
    const cents = centsOf(line.value)!;
    const row = edit.rows.find((r) => r.id === line.rowId)!;
    if (cents !== Math.round(Number(row.amount ?? 0) * 100)) await patch(row.id, { amount: cents / 100, wholeGroup: false });
  }
}

const submit = () =>
  saving.run(async () => {
    error.value = "";
    try {
      if (props.edit) {
        // "Review theirs" reloaded the list; nothing was saved.
        const done = await guard.save(async (expect) => (await saveEdit(expect), {}));
        if (!done) return;
        toast.success("Dues updated");
      } else {
        await $fetch("/api/org/money/schedules", { method: "POST", body: { orgId: props.orgId, clientKey, group: group.value } });
        const p = preview.value!;
        toast.success(startedWords(p.firstDue ?? start.value, p.postsOn, setup.value!.today));
      }
      emit("saved");
      emit("update:open", false);
    } catch (e) {
      error.value = errorOf(e);
    }
  });

const rows = computed(() => (preview.value ? previewRows(preview.value) : []));
const covered = computed(() => rows.value.reduce((t, r) => t + r.creditCents, 0));
const columns = computed(() => [
  { key: "unit", label: "Home", sortable: true },
  { key: "who", label: "Who pays", sortable: true },
  ...((preview.value?.plan.periods.length ?? 0) > 1 ? [{ key: "due", label: "Due", sortable: true }] : []),
  { key: "funds", label: "By fund" },
  { key: "cents", label: "Amount", align: "right" as const, sortable: true, class: "tabular-nums" },
]);
const PHONE = { primary: "unit", trailing: "cents", meta: ["who", "funds"] };

function download() {
  const url = URL.createObjectURL(new Blob([previewCsv(rows.value)], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `dues-${preview.value?.firstDue ?? "preview"}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

const nextLabel = computed(() => (step.value < 4 ? "Next" : editing.value ? "Save Changes" : "Start Dues"));
const formId = `dues-wizard-${useId()}`;
const field = "w-full rounded-md border bg-background px-3 py-2";
const choice = "flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3";
</script>

<template>
  <AppBottomSheet :open="open" :title="editing ? 'Edit dues' : 'Set up dues'" size="lg" :detents="['large']" @update:open="(v: boolean) => emit('update:open', v)">
    <form :id="formId" :ref="saving.root" class="space-y-4" novalidate @submit.prevent="next">
      <p class="type-meta" data-testid="dues-step">{{ step + 1 }} of {{ STEPS.length }} · {{ STEPS[step] }}</p>
      <PaymentTestModeBand :org-id="orgId" />

      <p v-if="loadError" role="alert" class="text-sm text-destructive">{{ loadError }}</p>
      <div v-else-if="!setup" class="river-skeleton h-40 w-full" />
      <p v-else-if="setup.quickbooksLeads" role="status" class="text-sm t-text-muted">
        QuickBooks leads this community's invoices, so recurring charges are made and changed there.
      </p>

      <!-- 1 · Who pays -->
      <div v-else-if="step === 0" class="space-y-3">
        <p v-if="editing" class="text-sm t-text-muted" data-testid="dues-fixed">{{ edit!.who }}. To bill different homes, cancel these dues and set them up again.</p>
        <template v-else-if="!owned.length">
          <AppEmptyState title="No homes have an owner to bill yet">
            <NuxtLink :to="buildOrgPath('/admin/units')" class="text-sm underline">Go to Units</NuxtLink>
          </AppEmptyState>
        </template>
        <template v-else>
          <fieldset class="space-y-2">
            <legend class="sr-only">Who pays</legend>
            <label :class="choice">
              <input v-model="whoMode" type="radio" value="all" class="mt-1" />
              <span class="flex-1">Every home</span>
              <span class="t-text-muted tabular-nums">{{ owned.length }} {{ owned.length === 1 ? "home" : "homes" }}</span>
            </label>
            <label :class="choice">
              <input v-model="whoMode" type="radio" value="group" class="mt-1" />
              <span class="flex-1">A group of homes</span>
              <span v-if="whoMode === 'group'" class="t-text-muted tabular-nums">{{ picked.length }} picked</span>
            </label>
            <label :class="choice">
              <input v-model="whoMode" type="radio" value="one" class="mt-1" />
              <span class="flex-1">One home</span>
            </label>
          </fieldset>

          <div v-if="whoMode === 'group'" class="space-y-2">
            <div class="flex items-center gap-2">
              <input v-model="search" type="search" :class="field" placeholder="Search homes" aria-label="Search homes" />
              <AppButton type="button" variant="outline" size="sm" data-testid="dues-select-all" @click="toggleAll">
                {{ picked.length === owned.length ? "Clear All" : "Select All" }}
              </AppButton>
            </div>
            <ul class="max-h-56 divide-y overflow-y-auto rounded-xl border">
              <li v-for="u in owned.filter(matches)" :key="u.id">
                <label class="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
                  <input v-model="picked" type="checkbox" :value="u.id" />
                  <span>Unit {{ u.label }}</span>
                  <span class="truncate t-text-muted text-sm">{{ payerOf(u) }}</span>
                </label>
              </li>
            </ul>
          </div>

          <label v-if="whoMode === 'one'" class="block space-y-1.5 text-sm">
            <span>Home</span>
            <select v-model="oneUnit" :class="field" aria-label="Home">
              <option value="" disabled>Choose a home…</option>
              <option v-for="u in owned" :key="u.id" :value="u.id">Unit {{ u.label }}</option>
            </select>
            <span v-if="scope[0] && whoMode === 'one'" class="block t-text-muted">{{ payerOf(scope[0]) }} will pay.</span>
          </label>

          <fieldset class="space-y-2">
            <legend class="pb-1 text-sm">When a home has more than one owner</legend>
            <label :class="choice"><input v-model="coOwner" type="radio" value="primary" class="mt-1" /><span>The primary owner pays</span></label>
            <label :class="choice"><input v-model="coOwner" type="radio" value="ownership" class="mt-1" /><span>Split by ownership share</span></label>
          </fieldset>
        </template>
      </div>

      <!-- 2 · How much -->
      <div v-else-if="step === 1" class="space-y-3">
        <fieldset v-if="!editing" class="space-y-2">
          <legend class="sr-only">How much</legend>
          <label :class="choice"><input v-model="method" type="radio" value="equal" class="mt-1" /><span>Same for every home</span></label>
          <label :class="choice"><input v-model="method" type="radio" value="unit_rate" class="mt-1" /><span>Each home's own amount</span></label>
          <label :class="choice"><input v-model="method" type="radio" value="percent_interest" class="mt-1" /><span>By percentage interest</span></label>
        </fieldset>

        <label v-if="method === 'equal' && !editing" class="block space-y-1.5 text-sm">
          <span>Amount per home, {{ cadenceWords(cadence).per }}</span>
          <AppInput v-model="amount" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" data-testid="dues-amount" />
        </label>
        <p v-else-if="method === 'equal'" class="text-sm t-text-muted">The same for every home. Change the amounts by fund on the next step.</p>

        <template v-else-if="method === 'percent_interest'">
          <label v-if="!editing" class="block space-y-1.5 text-sm">
            <span>Community total, {{ cadenceWords(cadence).per }}</span>
            <AppInput v-model="total" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" data-testid="dues-total" />
          </label>
          <p class="text-sm t-text-muted">Shares come from each home's percentage interest (Units).</p>
          <div v-if="noWeight.length" role="alert" class="text-sm" data-testid="dues-no-weight">
            <p>Add a percentage interest to every home first. Missing:</p>
            <ul class="mt-1">
              <li v-for="u in noWeight" :key="u.id"><NuxtLink :to="buildOrgPath(`/admin/units/${u.id}`)" class="underline">Unit {{ u.label }}</NuxtLink></li>
            </ul>
          </div>
        </template>

        <div v-else class="space-y-2" data-testid="dues-rates">
          <p class="text-sm t-text-muted">
            Monthly dues for each home. A quarter bills three months.
            <span v-if="noRate.length">{{ noRate.length }} without an amount {{ noRate.length === 1 ? "is" : "are" }} not billed.</span>
          </p>
          <input v-model="search" type="search" :class="field" placeholder="Search homes" aria-label="Search homes" />
          <ul class="max-h-72 divide-y overflow-y-auto rounded-xl border">
            <li v-for="u in scope.filter(matches)" :key="u.id" class="flex items-center gap-3 px-3 py-2">
              <span class="min-w-0 flex-1">
                <span class="block">Unit {{ u.label }}</span>
                <span v-if="centsOf(rates[u.id]) == null" class="block text-xs text-warning">Needs an amount</span>
                <span v-else class="block truncate text-xs t-text-muted">{{ payerOf(u) }}</span>
              </span>
              <AppInput v-model="rates[u.id]" type="number" inputmode="decimal" min="0" step="0.01" class="w-28 text-right" :aria-label="`Monthly dues, unit ${u.label}`" />
            </li>
          </ul>
        </div>
      </div>

      <!-- 3 · Where it goes -->
      <div v-else-if="step === 2" class="space-y-3">
        <div v-for="(line, i) in lines" :key="line.rowId ?? i" class="flex items-center gap-2" data-testid="dues-fund-line">
          <div class="min-w-0 flex-1">
            <span v-if="editing" class="block truncate">{{ fundName(line.fundId) }}</span>
            <FundsFundSelect v-else v-model="line.fundId" :org-id="orgId" :aria-label="`Fund ${i + 1}`" />
          </div>
          <AppInput
            v-model="line.value"
            type="number"
            inputmode="decimal"
            min="0"
            step="0.01"
            class="w-28 text-right"
            :aria-label="method === 'unit_rate' ? `Percent to fund ${i + 1}` : `Amount to fund ${i + 1}`"
          />
          <span class="w-4 t-text-muted">{{ method === "unit_rate" ? "%" : "" }}</span>
          <AppButton v-if="!editing && lines.length > 1" type="button" variant="ghost" size="icon-sm" :aria-label="`Remove fund ${i + 1}`" @click="lines.splice(i, 1)">
            <Icon name="lucide:x" />
          </AppButton>
        </div>
        <AppButton v-if="canAddFund" type="button" variant="outline" size="sm" data-testid="dues-add-fund" @click="addFund">Add a Fund</AppButton>
        <p class="text-sm tabular-nums" :class="placed.ok ? 't-text-muted' : 'text-warning'" role="status" data-testid="dues-placed">{{ placed.words }}</p>
        <p class="text-sm t-text-muted">
          Owners see one bill with a line for each fund.
          <template v-if="lines.some((l) => l.fundId)">{{ lines.filter((l) => l.fundId).map((l) => fundName(l.fundId)).join(" and ") }} money is set aside in that fund.</template>
        </p>
        <p v-if="editing && method !== 'unit_rate'" class="text-sm t-text-muted">New amounts start with the next bills not yet posted.</p>
      </div>

      <!-- 4 · When -->
      <div v-else-if="step === 3" class="space-y-3">
        <label class="block space-y-1.5 text-sm"><span>Name on the bill</span><AppInput v-model="title" maxlength="255" data-testid="dues-title" /></label>
        <label class="block space-y-1.5 text-sm">
          <span>How often</span>
          <select :value="cadence" :class="field" :disabled="editing" aria-label="How often" @change="setCadence(($event.target as HTMLSelectElement).value)">
            <option v-for="c in CADENCES" :key="c.value" :value="c.value">{{ c.label }}</option>
          </select>
        </label>
        <div v-if="cadence !== 'monthly' && (setup.installments || (editing && billMonthly))" class="space-y-1 text-sm">
          <label class="flex min-h-11 cursor-pointer items-center gap-3">
            <input v-model="billMonthly" type="checkbox" :disabled="editing" data-testid="dues-bill-monthly" />
            <span>Bill it monthly</span>
          </label>
          <p v-if="billMonthly && method === 'equal' && installmentWords(Math.round(Number(amount) * 100), cadence)" class="t-text-muted tabular-nums" data-testid="dues-installments">
            {{ installmentWords(Math.round(Number(amount) * 100), cadence) }}. The months add up to the full amount exactly.
          </p>
          <p v-else-if="billMonthly" class="t-text-muted">Each month's bill is an equal part; any extra cents go on the last month.</p>
        </div>
        <label class="block space-y-1.5 text-sm">
          <span>First bills due</span>
          <span v-if="editing" class="block">{{ start ? longDay(start) : "" }}</span>
          <select v-else v-model="start" :class="field" aria-label="First bills due">
            <option v-for="m in months" :key="m" :value="m">{{ longDay(m) }}</option>
          </select>
          <span v-if="!editing && setup.booksStart" class="block t-text-muted">Your books here start {{ longDay(setup.booksStart) }}.</span>
        </label>
        <label class="block space-y-1.5 text-sm">
          <span>Ends</span>
          <select v-model="endMode" :class="field" aria-label="Ends">
            <option value="never">Never</option>
            <option value="date">On a date</option>
          </select>
        </label>
        <DateInput v-if="endMode === 'date'" v-model="endDate" aria-label="End date" />
        <label class="block space-y-1.5 text-sm">
          <span>Post bills this many days before they are due</span>
          <AppInput v-model="daysAhead" type="number" inputmode="numeric" min="0" max="365" step="1" :disabled="editing" />
        </label>
        <p class="text-sm t-text-muted">
          {{ setup.lateFee ?? "No late fee is added." }}
          <NuxtLink :to="buildOrgPath('/admin/settings/organization?tab=payments')" class="underline">Payment settings</NuxtLink>
        </p>
      </div>

      <!-- 5 · Check and start -->
      <div v-else class="space-y-3">
        <div v-if="previewing && !preview" role="status" class="space-y-2">
          <p class="text-sm t-text-muted">Working out every home's bill…</p>
          <div class="river-skeleton h-40 w-full" />
        </div>
        <template v-else-if="preview">
          <p v-if="!preview.plan.periods.length" class="text-sm t-text-muted">No bills would post: the next ones are already made, or the dues have ended.</p>
          <template v-else>
            <p class="font-medium tabular-nums" data-testid="dues-facts">{{ previewFacts(preview, cadence) }}</p>
            <p class="text-sm t-text-muted">
              Due {{ preview.plan.periods.map((p) => longDay(p.due)).join(", ") }}.
              {{ preview.postsOn > setup.today ? `Bills post ${longDay(preview.postsOn)}.` : "Bills post on the next billing run." }}
              <template v-if="preview.plan.periods[0]?.installment">Each month's bill posts on its own, {{ daysAhead }} days before it is due.</template>
              <template v-else-if="preview.plan.periods.length > 1">All {{ preview.plan.periods.length }} periods post together.</template>
            </p>
            <p v-if="covered" class="text-sm tabular-nums" data-testid="dues-credit">Credit already on account pays {{ usd(covered) }} of these bills when they post.</p>
            <ul v-if="rows.some((r) => r.waitingCents)" class="text-sm text-warning" data-testid="dues-waiting">
              <li v-for="r in rows.filter((x) => x.waitingCents)" :key="r.id">{{ r.unit }}: {{ usd(r.waitingCents) }} paid ahead is still waiting on the board.</li>
            </ul>
          </template>
          <p v-if="preview.plan.paused?.length" class="text-sm text-warning" data-testid="dues-preview-paused">
            {{ preview.plan.paused.map(fundName).join(", ") }} bills are paused while funds are off, so they are not in these bills.
          </p>
          <ul v-if="preview.plan.skipped.length" class="text-sm text-warning" data-testid="dues-skipped">
            <li v-for="s in preview.plan.skipped" :key="s.reason">{{ skippedWords(s, preview.units) }}</li>
          </ul>
          <template v-if="rows.length">
            <AppDataTable :columns="columns" :rows="rows" :phone="PHONE">
              <template #cell-cents="{ row }">
                <span class="tabular-nums">{{ usd(row.cents) }}</span>
                <span v-if="row.creditCents" class="block text-xs t-text-muted">{{ usd(row.creditCents) }} from credit</span>
                <span v-if="row.prorated" class="block text-xs t-text-muted">Part period</span>
                <span v-if="row.part" class="block text-xs t-text-muted">{{ row.part }}</span>
              </template>
              <template #cell-due="{ row }">{{ longDay(row.due) }}</template>
            </AppDataTable>
            <AppButton type="button" variant="outline" size="sm" data-testid="dues-csv" @click="download">
              <Icon name="lucide:download" class="mr-1.5 h-4 w-4" />Download CSV
            </AppButton>
          </template>
        </template>
      </div>

      <p v-if="error" class="text-sm text-destructive" role="alert" data-testid="dues-error">{{ error }}</p>
    </form>

    <template #footer>
      <AppEditingPresence :others="editors" class="mr-auto" />
      <AppButton v-if="step > 0" type="button" variant="outline" :disabled="previewing" data-testid="dues-back" @click="back">Back</AppButton>
      <AppButton v-else type="button" variant="outline" @click="emit('update:open', false)">Cancel</AppButton>
      <AppButton type="submit" :form="formId" :saving="saving.is()" :disabled="!canNext || previewing" data-testid="dues-next">{{ nextLabel }}</AppButton>
    </template>
  </AppBottomSheet>
</template>
