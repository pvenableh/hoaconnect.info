<!--
  OpeningPaidAheadSheet — Enter Paid-Ahead Credits (package PB.A,
  docs/plan-past-books-worksheet.md §2.4a). Money that arrived before the
  start date for months on or after it: paste a list from a spreadsheet or the
  bank's deposit export (home, amount, note), or type it in the grid. Each
  line is read against the community's homes; the whole list goes to the
  board as one approval. On approval each home gets a credit that the billing
  worker applies to its first bills at the live rate. The switch holds the
  new-bill notices of listed homes until their credits post.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { parsePaidAheadPaste, paidAheadTotal, readPaidAheadLines } from "#core/shared/money/paid-ahead";
import { centsUsd, errorText, longDay, uploadOpeningFile, type OpeningAnswer } from "./opening";

const props = defineProps<{ orgId: string; record: OpeningAnswer }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ asked: [] }>();

interface Row { key: number; home: string; amount: string; note: string }
let next = 1;
const blank = (): Row => ({ key: next++, home: "", amount: "", note: "" });

const rows = ref<Row[]>([blank()]);
const paste = ref("");
const hold = ref(true);
const documentId = ref<string | null>(null);
const ownDocument = ref(false);
const saving = useSaving();
const error = ref("");
const serverProblems = ref<Record<number, string>>({});
const clientKey = ref("");

const homes = computed(() => props.record.paidAhead.homes);
const waiting = computed(() => new Set(props.record.paidAhead.lists.filter((l) => l.status === "proposed").flatMap((l) => l.lines.map((x) => x.unitId).filter((x): x is string => !!x))));
const start = computed(() => (props.record.startDate ? longDay(props.record.startDate) : "the start date"));

watch(open, (v) => {
  if (!v) return;
  clientKey.value = crypto.randomUUID();
  rows.value = [blank()];
  paste.value = "";
  hold.value = true;
  documentId.value = props.record.paidAhead.defaultDocumentId;
  ownDocument.value = false;
  error.value = "";
  serverProblems.value = {};
});

const filled = computed(() => rows.value.filter((r) => r.home.trim() || r.amount.trim() || r.note.trim()));
const lines = computed(() => readPaidAheadLines(filled.value, homes.value, waiting.value));
const problemOf = (r: Row): string | null => {
  const i = filled.value.indexOf(r);
  if (i < 0) return null;
  return lines.value[i]?.problem ?? serverProblems.value[i + 1] ?? null;
};
const lineOf = (r: Row) => {
  const i = filled.value.indexOf(r);
  return i < 0 ? null : lines.value[i];
};
const bad = computed(() => lines.value.filter((l) => l.problem).length);
const total = computed(() => paidAheadTotal(lines.value.filter((l) => !l.problem)));
const problem = computed(() => {
  if (!lines.value.length) return "Add the homes that paid ahead.";
  if (bad.value) return bad.value === 1 ? "One line needs a look." : `${bad.value} lines need a look.`;
  if (!documentId.value) return "Attach the bank statement or deposit record that shows the money.";
  return "";
});

function readPaste() {
  const entries = parsePaidAheadPaste(paste.value);
  if (!entries.length) return;
  rows.value = [...filled.value, ...entries.map((e) => ({ key: next++, home: e.home, amount: e.amount, note: e.note }))];
  paste.value = "";
  serverProblems.value = {};
}
const addRow = () => rows.value.push(blank());
function removeRow(r: Row) {
  rows.value = rows.value.filter((x) => x !== r);
  if (!rows.value.length) rows.value = [blank()];
  serverProblems.value = {};
}

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = "";
  if (!f) return;
  await saving.run("file", async () => {
    error.value = "";
    try {
      documentId.value = await uploadOpeningFile(props.orgId, f);
      ownDocument.value = true;
    } catch (err) {
      error.value = errorText(err);
    }
  });
}

async function ask() {
  if (problem.value) return;
  await saving.run(async () => {
    error.value = "";
    try {
      const r = await $fetch<{ count: number; totalCents: number }>("/api/org/money/opening/paid-ahead", {
        method: "POST",
        body: {
          orgId: props.orgId,
          clientKey: clientKey.value,
          lines: lines.value.map((l) => ({ home: l.home, unitId: l.unitId, amount: (l.cents ?? 0) / 100, note: l.note })),
          documentId: documentId.value,
          hold: hold.value,
        },
      });
      toast.success(`Sent to the board: ${r.count} ${r.count === 1 ? "home" : "homes"}, ${centsUsd(r.totalCents)}`);
      open.value = false;
      emit("asked");
    } catch (e) {
      const data = (e as { data?: { data?: { lines?: Array<{ row: number; problem: string | null }> } } })?.data?.data;
      serverProblems.value = Object.fromEntries((data?.lines ?? []).filter((l) => l.problem).map((l) => [l.row, l.problem!]));
      error.value = errorText(e);
      if (((e as { statusCode?: number })?.statusCode ?? 500) < 500) clientKey.value = crypto.randomUUID();
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Enter Paid-Ahead Credits" size="lg">
    <form :ref="saving.root" class="space-y-5" novalidate data-testid="paid-ahead-sheet" @submit.prevent="ask">
      <p class="text-sm t-text-muted">
        Homes that paid before {{ start }} for dues from {{ start }} on. The money is already in the opening bank balance, so each home gets a credit that pays its first bills at the live rate.
      </p>

      <div class="space-y-1.5">
        <Label for="pa-paste">Paste a list</Label>
        <AppTextarea
          id="pa-paste"
          v-model="paste"
          rows="3"
          class="font-mono text-sm"
          placeholder="12, 420.00, paid Dec 3&#10;14	400.00	check 1182"
          data-testid="paid-ahead-paste"
        />
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-xs t-text-muted">One home a line: home, amount, note. Columns copied from a spreadsheet work too.</p>
          <AppButton type="button" size="sm" variant="outline" :disabled="!paste.trim()" data-testid="paid-ahead-read" @click="readPaste">Add to the List</AppButton>
        </div>
      </div>

      <div class="space-y-2">
        <div class="hidden sm:grid grid-cols-[7rem_8rem_1fr_2rem] gap-2 text-xs uppercase tracking-wide t-text-muted px-1">
          <span>Home</span><span>Amount</span><span>Note</span><span class="sr-only">Remove</span>
        </div>
        <ul class="space-y-2" data-testid="paid-ahead-grid">
          <li v-for="r in rows" :key="r.key" class="space-y-1">
            <div class="grid grid-cols-[1fr_1fr_2rem] sm:grid-cols-[7rem_8rem_1fr_2rem] gap-2 items-center">
              <AppInput v-model="r.home" :aria-label="'Home'" placeholder="12" list="paid-ahead-homes" autocomplete="off" />
              <div class="flex items-center gap-1"><span class="t-text-muted text-sm">$</span><AppInput v-model="r.amount" aria-label="Amount" inputmode="decimal" placeholder="420.00" /></div>
              <AppInput v-model="r.note" aria-label="Note" placeholder="Paid Dec 3" class="col-span-2 sm:col-span-1 order-last sm:order-none" />
              <AppButton type="button" variant="ghost" size="icon-sm" class="t-text-muted" aria-label="Remove this line" @click="removeRow(r)">
                <Icon name="lucide:x" class="w-4 h-4" />
              </AppButton>
            </div>
            <p v-if="problemOf(r)" class="text-xs text-destructive px-1">{{ problemOf(r) }}</p>
            <p v-else-if="lineOf(r)?.household" class="text-xs t-text-muted px-1">{{ lineOf(r)?.label }} · {{ lineOf(r)?.household }}</p>
          </li>
        </ul>
        <datalist id="paid-ahead-homes">
          <option v-for="h in homes" :key="h.unitId" :value="h.unitNumber">{{ h.household }}</option>
        </datalist>
        <AppButton type="button" size="sm" variant="ghost" data-testid="paid-ahead-add" @click="addRow"><Icon name="lucide:plus" class="w-4 h-4 mr-1" />Add a Home</AppButton>
      </div>

      <div class="flex flex-wrap items-baseline justify-between gap-2 border-t border-black/[0.06] dark:border-white/[0.08] pt-3">
        <span class="text-sm t-text">{{ lines.length - bad }} {{ lines.length - bad === 1 ? "home" : "homes" }}<template v-if="bad">, {{ bad }} to fix</template></span>
        <span class="text-lg font-semibold tabular-nums t-text" data-testid="paid-ahead-total">{{ centsUsd(total) }}</span>
      </div>

      <div class="flex items-start justify-between gap-3">
        <div class="space-y-0.5">
          <Label for="pa-hold">Hold January notices until paid-ahead credits are posted</Label>
          <p class="text-xs t-text-muted">No new-bill notice goes to these homes until the board approves their credits. Then each home hears once, with its credit applied.</p>
        </div>
        <AppSwitch id="pa-hold" v-model="hold" data-testid="paid-ahead-hold" />
      </div>

      <div class="space-y-1.5">
        <Label for="pa-doc">What shows the money</Label>
        <p v-if="documentId && !ownDocument" class="text-sm t-text flex items-center gap-1.5"><Icon name="lucide:file-check" class="w-4 h-4" />The opening bank statement</p>
        <p v-else-if="documentId" class="text-sm t-text flex items-center gap-1.5"><Icon name="lucide:file-check" class="w-4 h-4" />Attached</p>
        <p v-if="saving.is('file')" class="text-sm t-text-muted" role="status">Uploading…</p>
        <input id="pa-doc" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" class="text-sm" @change="onFile" />
      </div>

      <p v-if="problem && lines.length" class="text-sm t-text-muted">{{ problem }}</p>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" :saving="saving.is()" saving-label="Sending…" :disabled="!!problem" data-testid="paid-ahead-ask">
          Ask the Board
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
