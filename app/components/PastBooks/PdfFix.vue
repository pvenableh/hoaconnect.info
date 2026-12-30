<!--
  PdfFix — the fix screen for a PDF statement (docs/spec-past-books.md §2.4,
  §14, PB.8). The assistant read the rows; the board checks them against the
  PDF. Rows where the running balance jumps, and rows that could not be read,
  are shown first with what is wrong; every row can be opened. On a computer
  the PDF itself shows above the rows, at the page of the row being checked;
  on a phone it opens in a new tab. Check Again
  sends the corrected statement back through the same add-up proof: nothing
  imports until it adds up. Lives inside the upload wizard (no card of its own).
-->
<script setup lang="ts">
import type { PdfStatement } from "#core/shared/bank/statement-pdf";
import { fdate, money } from "~/components/Bank/bank";

const props = defineProps<{
  statement: PdfStatement;
  /** Rows where the running balance jumps: `line` is the row's place in `statement.rows`, 1-based. */
  doubt: Array<{ line: number; date: string; amount: number }>;
  /** Days whose printed ending balance the rows do not explain, when no row can be named. */
  days?: Array<{ after: string | null; date: string; amount: number }>;
  problems: Array<{ line: number; text: string }>;
  addsUp: boolean;
  busy: boolean;
  /** The chosen PDF (an object URL in this browser; never sent anywhere). */
  fileUrl?: string | null;
}>();
const phone = usePhoneLayout();
/** `dirty`: typed and not yet checked. */
const emit = defineEmits<{ check: [statement: PdfStatement]; dirty: [dirty: boolean] }>();

interface Draft {
  key: number;
  date: string;
  description: string;
  amount: string;
  balance: string;
  page: number | null;
}

let nextKey = 0;
const text = (v: number | null) => (v == null ? "" : v.toFixed(2));
const drafts = ref<Draft[]>([]);
const opening = ref("");
const closing = ref("");
const showAll = ref(false);
/** The drafts as last taken from the statement, to tell unsaved typing. */
let taken = "";
/** The drafts' keys in the order of the statement last checked: an answer's lines are places in it, whatever is added since. */
const order = ref<number[]>([]);
/** Rows the person added: shown until the next check. */
const added = ref<number[]>([]);
const snapshot = () => JSON.stringify([opening.value, closing.value, drafts.value.map((d) => [d.date, d.description, d.amount, d.balance])]);

watch(
  () => props.statement,
  (s) => {
    drafts.value = s.rows.map((r) => ({ key: nextKey++, date: r.date, description: r.description, amount: text(r.amount), balance: text(r.balance), page: r.page ?? null }));
    opening.value = text(s.opening);
    closing.value = text(s.closing);
    order.value = drafts.value.map((d) => d.key);
    added.value = [];
    taken = snapshot();
  },
  { immediate: true },
);
watch(snapshot, (now) => emit("dirty", now !== taken));

const flagged = computed(() => {
  const out = new Map<number, string>();
  const at = (line: number) => drafts.value.find((d) => d.key === order.value[line - 1]);
  for (const p of props.problems) {
    const d = at(p.line);
    if (d) out.set(d.key, "The date or amount doesn't look right. Type it from the PDF.");
  }
  for (const j of props.doubt) {
    const d = at(j.line);
    if (d && !out.has(d.key)) {
      out.set(d.key, `The balance jumps by ${money(Math.abs(j.amount))} here. Check this row's amount and balance, or add a row the assistant missed before it.`);
    }
  }
  return out;
});
/** The rows of the days in doubt, by the dates last checked: typing a date must not hide the row. */
const ofDays = computed(() => {
  const days = props.days ?? [];
  return new Set(props.statement.rows.flatMap((r, i) => (days.some((x) => r.date <= x.date && (!x.after || r.date > x.after)) ? [order.value[i]!] : [])));
});
const toShow = (d: Draft) => flagged.value.has(d.key) || ofDays.value.has(d.key) || added.value.includes(d.key);
/** The page shown beside the rows: the first row to check's, until another is chosen. */
const chosenPage = ref<number | null>(null);
const page = computed(() => chosenPage.value ?? drafts.value.find((d) => flagged.value.has(d.key) || ofDays.value.has(d.key))?.page ?? 1);
const shown = computed(() => (showAll.value ? drafts.value : drafts.value.filter(toShow)));

const num = (v: string): number | null => {
  const s = v.replace(/[$,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

function addBefore(d: Draft) {
  insert(drafts.value.indexOf(d), d.date, d.page);
}
function insert(at: number, date: string, page: number | null) {
  const key = nextKey++;
  drafts.value.splice(at, 0, { key, date, description: "", amount: "", balance: "", page });
  added.value.push(key);
}
/** A row the assistant missed on a day: after that day's last one. */
function addOn(date: string) {
  const next = drafts.value.findIndex((d) => d.date > date);
  const at = next < 0 ? drafts.value.length : next;
  insert(at, date, drafts.value[at - 1]?.page ?? null);
}
/** A statement read with no rows has nothing to add before. */
function addFirst() {
  insert(0, props.statement.periodStart ?? "", 1);
}
function remove(d: Draft) {
  drafts.value = drafts.value.filter((x) => x !== d);
}

function check() {
  emit("check", {
    periodStart: props.statement.periodStart,
    periodEnd: props.statement.periodEnd,
    opening: num(opening.value),
    closing: num(closing.value),
    ...(props.statement.daily ? { daily: props.statement.daily } : {}),
    rows: drafts.value.map((d) => ({ date: d.date, description: d.description.trim(), amount: num(d.amount), balance: num(d.balance), page: d.page })),
  });
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
</script>

<template>
  <div class="space-y-3 text-sm" data-testid="pdf-fix">
    <p v-if="!addsUp" class="t-text">
      <template v-if="flagged.size">Check {{ count(flagged.size, "row") }} against the PDF and correct {{ flagged.size === 1 ? "it" : "them" }}, then check again.</template>
      <template v-else-if="days?.length">The bank's own balance doesn't match these rows on {{ count(days.length, "day") }}. Correct a row, or add one that was missed, then check again.</template>
      <template v-else>Check the opening and closing balance and the rows against the PDF, then check again.</template>
    </p>

    <template v-if="fileUrl">
      <iframe v-if="!phone" :key="page" :src="`${fileUrl}#page=${page}&navpanes=0`" :title="`The statement, page ${page}`" class="w-full h-80 rounded-md" data-testid="pdf-page" />
      <a v-else :href="fileUrl" target="_blank" rel="noopener" class="inline-block t-text-accent hover:underline">Open the PDF</a>
    </template>

    <div class="grid gap-3 sm:grid-cols-2">
      <div class="space-y-1">
        <Label for="pdf-opening">Opening balance</Label>
        <AppInput id="pdf-opening" v-model="opening" inputmode="decimal" />
      </div>
      <div class="space-y-1">
        <Label for="pdf-closing">Closing balance</Label>
        <AppInput id="pdf-closing" v-model="closing" inputmode="decimal" />
      </div>
    </div>

    <ul v-if="days?.length" class="space-y-2" data-testid="pdf-days">
      <li v-for="x in days" :key="x.date" class="flex flex-wrap items-center gap-2">
        <span class="text-warning">{{ x.after ? `After ${fdate(x.after)}, up to` : "Up to" }} {{ fdate(x.date) }}: these rows come to {{ money(Math.abs(x.amount)) }} {{ x.amount < 0 ? "more" : "less" }} than the bank says.</span>
        <AppButton type="button" size="sm" variant="ghost" data-testid="pdf-add-on" @click="addOn(x.date)">Add a Row</AppButton>
      </li>
    </ul>

    <ul class="divide-y t-border">
      <li v-for="d in shown" :key="d.key" class="py-3 space-y-2" :data-testid="flagged.has(d.key) ? 'pdf-doubt' : 'pdf-row'">
        <p v-if="flagged.has(d.key)" class="text-warning" role="note">{{ flagged.get(d.key) }}</p>
        <div class="grid gap-2 sm:grid-cols-[10rem_1fr_7rem_7rem]">
          <div class="space-y-1">
            <Label :for="`pdf-date-${d.key}`" class="type-micro">Date</Label>
            <DateInput :id="`pdf-date-${d.key}`" v-model="d.date" />
          </div>
          <div class="space-y-1">
            <Label :for="`pdf-desc-${d.key}`" class="type-micro">Description</Label>
            <AppInput :id="`pdf-desc-${d.key}`" v-model="d.description" />
          </div>
          <div class="space-y-1">
            <Label :for="`pdf-amount-${d.key}`" class="type-micro">Amount</Label>
            <AppInput :id="`pdf-amount-${d.key}`" v-model="d.amount" inputmode="decimal" class="tabular-nums" data-field="amount" />
          </div>
          <div class="space-y-1">
            <Label :for="`pdf-balance-${d.key}`" class="type-micro">Balance after</Label>
            <AppInput :id="`pdf-balance-${d.key}`" v-model="d.balance" inputmode="decimal" class="tabular-nums" />
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <AppButton v-if="fileUrl && !phone && d.page" type="button" size="sm" variant="ghost" @click="chosenPage = d.page">Show Page {{ d.page }}</AppButton>
          <AppButton type="button" size="sm" variant="ghost" data-testid="pdf-add-before" @click="addBefore(d)">Add a Row Before</AppButton>
          <AppButton type="button" size="sm" variant="ghost" @click="remove(d)">Remove Row</AppButton>
        </div>
      </li>
    </ul>

    <div class="flex flex-wrap items-center gap-2">
      <AppButton type="button" size="sm" variant="outline" :disabled="busy" data-testid="pdf-check" @click="check">Check Again</AppButton>
      <AppButton v-if="!drafts.length" type="button" size="sm" variant="ghost" data-testid="pdf-add-first" @click="addFirst">Add a Row</AppButton>
      <AppButton type="button" size="sm" variant="ghost" data-testid="pdf-show-all" @click="showAll = !showAll">
        {{ showAll ? "Show Only Rows to Check" : drafts.length === 1 ? "Show the Row" : `Show All ${drafts.length} Rows` }}
      </AppButton>
      <span v-if="statement.periodStart && statement.periodEnd" class="t-text-muted">{{ fdate(statement.periodStart) }} to {{ fdate(statement.periodEnd) }}</span>
    </div>
  </div>
</template>
