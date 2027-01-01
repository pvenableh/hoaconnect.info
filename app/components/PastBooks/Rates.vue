<!--
  Rates — the past rates on Past Years › Setup (docs/spec-past-books.md §6.1, §6.3): what each
  home owed before the books start, from which month, and how it splits
  between funds. Dues and an assessment run side by side; a later dues rate
  replaces the earlier one for the homes it names. Split by Fund and the
  grid's owed column read these. Suggest From Payments proposes monthly rates
  from the confirmed payments, marked "taken from payments".
-->
<script setup lang="ts">
import { monthSharedText } from "#core/shared/bank/past-sharing";
import { toast } from "vue-sonner";
import { errorOf, money } from "~/components/Bank/bank";
import type { RateDraft } from "#core/shared/bank/past-questions";
import { addMonths, monthsBetween, RATE_FREQUENCIES, RATE_FREQUENCY_TEXT, RATE_METHODS, RATE_STREAMS, type RateFrequency, type RateMethod, type RateScope, type RateStream } from "#core/shared/bank/past-rates";
import {
  FREQUENCY_LABELS, METHOD_LABELS, STREAM_LABELS, fundLinesText, monthLabel, rateProblem, whoOf,
  type RateSuggestion, type RateWire, type RatesAnswer,
} from "./past-years";

const props = defineProps<{
  orgId: string;
  closed: boolean;
  /** A rate to start the form with: an answered question's (Q2). */
  draft?: RateDraft | null;
}>();
const emit = defineEmits<{ saved: []; drafted: [] }>();
const { confirm } = useConfirm();

const sheet = ref<RatesAnswer | null>(null);
const failed = ref("");
const saving = useSaving();
const suggestions = ref<RateSuggestion[] | null>(null);
const suggesting = ref(false);

async function load() {
  failed.value = "";
  try {
    sheet.value = await $fetch<RatesAnswer>("/api/org/past-books/rates", { query: { orgId: props.orgId } });
    if (props.draft && editable.value) startWith(props.draft);
    if (props.draft) emit("drafted");
  } catch (e) {
    failed.value = errorOf(e);
  }
}
onMounted(load);

const editable = computed(() => !!sheet.value?.canEdit && !props.closed);
const locked = (r: Pick<RateWire, "fromMonth">) => !!sheet.value?.closedThrough && r.fromMonth <= sheet.value.closedThrough;
/** Why a rate reaching a month owners see is read only. */
function sharedWhy(r: Pick<RateWire, "fromMonth">): string | null {
  const months = (sheet.value?.sharedMonths ?? []).filter((m) => m >= r.fromMonth);
  return months.length ? monthSharedText(months) : null;
}
const sorted = computed(() => [...(sheet.value?.rates ?? [])].sort((a, b) => a.stream.localeCompare(b.stream) * -1 || a.fromMonth.localeCompare(b.fromMonth)));

// ── The editor ──────────────────────────────────────────────────────────────

interface Draft {
  id: string;
  title: string;
  stream: RateStream;
  fromMonth: string;
  scope: RateScope;
  units: string[];
  method: RateMethod;
  amount: string;
  frequency: RateFrequency;
  dueDate: string;
  split: "dollars" | "percent";
  lines: Array<{ fundId: string; value: string }>;
  basis: "record" | "from_payments";
}

const editing = ref<Draft | null>(null);
const editError = ref("");

const monthChoices = computed(() => {
  const start = sheet.value?.startDate?.slice(0, 7);
  if (!start) return [];
  return monthsBetween(addMonths(start, -120), addMonths(start, -1)).reverse();
});

function draftOf(r: RateWire | null, patch: Partial<Draft> = {}): Draft {
  const funds = sheet.value?.funds ?? [];
  const operating = funds.find((f) => f.kind === "operating") ?? funds[0];
  const byBps = !!r?.fundLines.length && r.fundLines.every((l) => l.bps != null);
  return {
    id: r?.id ?? "",
    title: r?.title ?? "",
    stream: r?.stream ?? "dues",
    fromMonth: r?.fromMonth ?? monthChoices.value.at(-1) ?? "",
    scope: r?.scope ?? "all",
    units: [...(r?.units ?? [])],
    method: r?.method ?? "equal",
    amount: r ? r.amount.toFixed(2) : "",
    frequency: r?.frequency ?? "monthly",
    dueDate: r?.dueDate ?? "",
    split: byBps ? "percent" : "dollars",
    lines: r ? r.fundLines.map((l) => ({ fundId: l.fundId, value: l.bps != null ? String(l.bps / 100) : ((l.cents ?? 0) / 100).toFixed(2) })) : operating ? [{ fundId: operating.id, value: "" }] : [],
    basis: r?.basis ?? "record",
    ...patch,
  };
}

const open = (r: RateWire | null, patch: Partial<Draft> = {}) => {
  editError.value = "";
  editing.value = draftOf(r, patch);
};

function wireOf(d: Draft): RateWire {
  const amount = Number(d.amount.replace(/[$,\s]/g, "") || 0);
  // One fund with no value takes the whole amount.
  const lines = d.lines.filter((l) => l.fundId);
  const whole = lines.length === 1 && !lines[0]!.value.trim();
  return {
    id: d.id,
    title: d.title.trim(),
    stream: d.stream,
    fromMonth: d.fromMonth,
    scope: d.scope,
    units: d.scope === "all" ? [] : d.units,
    method: d.method,
    amount: Number.isFinite(amount) ? amount : NaN,
    unitAmounts: null,
    frequency: d.frequency,
    dueDate: d.frequency === "once" && d.dueDate ? d.dueDate : null,
    fundLines: lines.map((l) =>
      whole
        ? { fundId: l.fundId, bps: 10_000 }
        : d.split === "percent"
          ? { fundId: l.fundId, bps: Math.round(Number(l.value || 0) * 100) }
          : { fundId: l.fundId, cents: Math.round(Number(l.value.replace(/[$,\s]/g, "") || 0) * 100) },
    ),
    basis: d.basis,
  };
}

const problem = computed(() => (editing.value && sheet.value ? rateProblem(wireOf(editing.value), sheet.value) : null));
const assumesToday = computed(() => editing.value?.method === "unit_rate" || editing.value?.method === "percent_interest");

async function put(rates: RateWire[]): Promise<boolean> {
  editError.value = "";
  try {
    sheet.value = await $fetch<RatesAnswer>("/api/org/past-books/rates", { method: "PUT", body: { orgId: props.orgId, rates } });
    emit("saved");
    return true;
  } catch (e) {
    editError.value = errorOf(e);
    if (!editing.value) toast.error(editError.value);
    return false;
  }
}

async function save() {
  if (!editing.value || !sheet.value || problem.value) return;
  const rate = wireOf(editing.value);
  const others = sheet.value.rates.filter((r) => r.id !== rate.id || !rate.id);
  await saving.run(async () => {
    if (!(await put([...others, rate]))) return;
    toast.success("Rate saved");
    editing.value = null;
  });
}

async function remove() {
  if (!editing.value || !sheet.value) return;
  const id = editing.value.id;
  const ok = await confirm({ title: "Remove this rate?", body: "What each home owed is worked out again without it. No label changes.", confirmLabel: "Remove Rate" });
  if (!ok) return;
  const others = sheet.value.rates.filter((r) => r.id !== id);
  await saving.run("remove", async () => {
    if (await put(others)) editing.value = null;
  });
}

async function suggest() {
  suggesting.value = true;
  try {
    suggestions.value = (await $fetch<{ suggestions: RateSuggestion[] }>("/api/org/past-books/rates/suggest", { method: "POST", body: { orgId: props.orgId } })).suggestions;
  } catch (e) {
    toast.error(errorOf(e));
  } finally {
    suggesting.value = false;
  }
}

/** An assessment goes to the special assessment fund when there is one. */
function startWith(d: RateDraft) {
  const special = d.stream === "assessment" ? sheet.value?.funds.find((f) => f.kind === "special_assessment") : null;
  open(null, { ...d, ...(special ? { lines: [{ fundId: special.id, value: "" }] } : {}) });
}

const useSuggestion = (s: RateSuggestion) =>
  open(null, {
    title: "Dues",
    fromMonth: s.fromMonth,
    amount: s.amount.toFixed(2),
    scope: s.units.length === s.of ? "all" : "group",
    units: s.units.length === s.of ? [] : [...s.units],
    lines: [],
    basis: "from_payments",
  });

const toggleUnit = (id: string) => {
  const d = editing.value!;
  d.units = d.units.includes(id) ? d.units.filter((u) => u !== id) : [...d.units, id];
};
const selectClass = "w-full px-3 py-2 border rounded-md bg-background";
const Sheet = resolveComponent("AppBottomSheet");
</script>

<template>
  <div class="space-y-4" data-testid="past-rates">
    <p v-if="failed" class="text-sm text-destructive" role="alert">{{ failed }} <AppButton variant="link" size="sm" class="h-auto p-0" @click="load">Try Again</AppButton></p>
    <div v-else-if="!sheet" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the rates" /></div>
    <template v-else>
      <div v-if="editable" class="flex flex-wrap gap-2">
        <AppButton size="sm" data-testid="rate-add" @click="open(null)">Add Rate</AppButton>
        <AppButton size="sm" variant="ghost" :disabled="suggesting" data-testid="rate-suggest" @click="suggest">Suggest From Payments</AppButton>
      </div>

      <section v-if="suggestions" class="ios-card p-4 space-y-2" data-testid="rate-suggestions">
        <h3 class="type-card t-text">From the payments</h3>
        <p v-if="!suggestions.length" class="text-sm t-text-muted">No confirmed payments say a monthly amount yet.</p>
        <ul v-else class="divide-y">
          <li v-for="s in suggestions" :key="`${s.fromMonth}:${s.amount}`" class="flex items-center justify-between gap-3 py-2 text-sm min-h-11">
            <span class="t-text">{{ s.text }}</span>
            <AppButton size="sm" variant="outline" @click="useSuggestion(s)">Use This</AppButton>
          </li>
        </ul>
        <p class="type-meta t-text-muted">Check each against the budget or minutes. A rate saved from here is marked "taken from payments".</p>
      </section>

      <div v-if="!sheet.rates.length" class="ios-card">
        <AppEmptyState
          icon="lucide:calendar-range"
          title="No past rates yet"
          description="Add what each home owed (dues, and any assessment) so payments can be split by fund and the grid shows who is behind."
          size="sm"
        />
      </div>
      <ul v-else class="ios-card divide-y" data-testid="rate-list">
        <li v-for="r in sorted" :key="r.id" class="flex items-start justify-between gap-3 px-4 py-3 text-sm" data-testid="rate-row">
          <div class="min-w-0 space-y-0.5">
            <p class="t-text font-medium">{{ r.title }} <span class="t-text-muted font-normal">· {{ STREAM_LABELS[r.stream] }}</span></p>
            <p class="t-text tabular-nums">
              {{ r.method === "unit_rate" ? "Each home's dues rate" : money(r.amount) }} {{ FREQUENCY_LABELS[r.frequency] }} from {{ monthLabel(r.fromMonth) }} · {{ whoOf(r, sheet.units) }}
            </p>
            <p class="type-meta t-text-muted">{{ fundLinesText(r, sheet.funds) }}<template v-if="r.basis === 'from_payments'"> · Taken from payments, not from a record</template></p>
            <p v-if="sharedWhy(r)" class="type-meta t-text-muted" data-testid="rate-shared">{{ sharedWhy(r) }}</p>
          </div>
          <AppButton v-if="editable && !locked(r) && !sharedWhy(r)" size="sm" variant="ghost" :aria-label="`Edit ${r.title}`" @click="open(r)">Edit</AppButton>
        </li>
      </ul>
    </template>

    <component
      :is="Sheet"
      :open="!!editing"
      :title="editing?.id ? 'Edit Rate' : 'Add Rate'"
      description="A rate runs until a later one of its kind replaces it for the same homes."
      @update:open="(v: boolean) => !v && (editing = null)"
    >
      <form v-if="editing && sheet" :ref="saving.root" class="space-y-3" data-testid="rate-editor" @submit.prevent="save">
        <div class="space-y-1">
          <Label for="pr-title">Name</Label>
          <AppInput id="pr-title" v-model="editing.title" placeholder="Monthly dues" />
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <div class="space-y-1">
            <Label for="pr-stream">Kind</Label>
            <select id="pr-stream" v-model="editing.stream" :class="selectClass">
              <option v-for="s in RATE_STREAMS" :key="s" :value="s">{{ STREAM_LABELS[s] }}</option>
            </select>
          </div>
          <div class="space-y-1">
            <Label for="pr-from">From</Label>
            <select id="pr-from" v-model="editing.fromMonth" :class="selectClass">
              <option v-for="m in monthChoices" :key="m" :value="m">{{ monthLabel(m) }}</option>
            </select>
          </div>
          <div class="space-y-1">
            <Label for="pr-frequency">How often</Label>
            <select id="pr-frequency" v-model="editing.frequency" :class="selectClass">
              <option v-for="f in RATE_FREQUENCIES" :key="f" :value="f">{{ RATE_FREQUENCY_TEXT[f] }}</option>
            </select>
          </div>
          <div v-if="editing.frequency === 'once'" class="space-y-1">
            <Label for="pr-due">Due (optional)</Label>
            <DateInput id="pr-due" v-model="editing.dueDate" />
          </div>
        </div>

        <div class="space-y-1">
          <Label for="pr-scope">Who owes it</Label>
          <select id="pr-scope" v-model="editing.scope" :class="selectClass">
            <option value="all">Every home</option>
            <option value="group">Some homes</option>
            <option value="unit">One home</option>
          </select>
        </div>
        <fieldset v-if="editing.scope !== 'all'" class="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <legend class="sr-only">Homes</legend>
          <label v-for="u in sheet.units" :key="u.id" class="flex items-center gap-2 min-h-11 sm:min-h-0">
            <input type="checkbox" :checked="editing.units.includes(u.id)" @change="toggleUnit(u.id)">
            {{ u.label }}
          </label>
        </fieldset>

        <div class="grid gap-3 sm:grid-cols-2">
          <div class="space-y-1">
            <Label for="pr-method">How it is shared</Label>
            <select id="pr-method" v-model="editing.method" :class="selectClass">
              <option v-for="m in RATE_METHODS" :key="m" :value="m">{{ METHOD_LABELS[m] }}</option>
            </select>
          </div>
          <div v-if="editing.method !== 'unit_rate'" class="space-y-1">
            <Label for="pr-amount">{{ editing.method === "percent_interest" ? "Total for all homes" : "Amount per home" }}</Label>
            <AppInput id="pr-amount" v-model="editing.amount" inputmode="decimal" placeholder="380.00" />
          </div>
        </div>
        <p v-if="assumesToday" class="type-meta t-text-muted">Uses each home's rate or share as it is today. A home whose share changed: open its payments from Summary, under Homes, and type the months.</p>

        <fieldset class="space-y-2">
          <legend class="text-sm t-text">Where it goes</legend>
          <select v-model="editing.split" :class="selectClass" aria-label="Fund split by">
            <option value="dollars">Dollars per home</option>
            <option value="percent">Percent of the amount</option>
          </select>
          <div v-for="(l, i) in editing.lines" :key="i" class="flex items-center gap-2">
            <select v-model="l.fundId" :class="selectClass" :aria-label="`Fund ${i + 1}`">
              <option v-for="f in sheet.funds" :key="f.id" :value="f.id">{{ f.name }}</option>
            </select>
            <AppInput v-model="l.value" inputmode="decimal" class="w-32" :aria-label="editing.split === 'percent' ? 'Percent' : 'Dollars'" :placeholder="editing.lines.length === 1 ? 'All' : ''" />
            <AppButton type="button" size="sm" variant="ghost" :aria-label="`Remove fund ${i + 1}`" @click="editing.lines.splice(i, 1)">Remove</AppButton>
          </div>
          <AppButton type="button" size="sm" variant="ghost" :disabled="!sheet.funds.length" @click="editing.lines.push({ fundId: sheet.funds[0]?.id ?? '', value: '' })">Add Fund</AppButton>
        </fieldset>

        <p v-if="problem || editError" class="text-sm text-destructive" role="alert">{{ editError || problem }}</p>
      </form>
      <template #footer>
        <div class="flex w-full flex-wrap items-center justify-between gap-2">
          <AppButton v-if="editing?.id" type="button" variant="ghost" :saving="saving.is('remove')" saving-label="Removing…" @click="remove">Remove Rate</AppButton>
          <span v-else />
          <div class="flex gap-2">
            <AppButton type="button" variant="outline" @click="editing = null">Cancel</AppButton>
            <AppButton type="button" :saving="saving.is()" :disabled="!!problem" data-testid="rate-save" @click="save">Save Rate</AppButton>
          </div>
        </div>
      </template>
    </component>
  </div>
</template>
