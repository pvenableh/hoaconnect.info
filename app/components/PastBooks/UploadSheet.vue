<!--
  UploadSheet — upload one bank statement into Past Years
  (docs/spec-past-books.md §2, §14): the account, the file, which column is
  which (remembered per account), the balances when the file has none, then
  what importing would do: the add-up proof, what is already here, and, on a
  linked account, what the feed and the statement do not share. Nothing is
  written until Import; the server checks again then.

  A PDF (PB.8) is read by the assistant on Read the Statement (it uses the
  community's AI credits, so it is never read on choosing the file). Its rows
  come back with account and reference numbers taken out; when it does not add
  up, the fix screen (PdfFix) names the rows where the balance jumps, and the
  corrected statement goes through the same proof again.

  Several PDFs at once are a batch (PB.10, PdfBatch): the same read, proof and
  import per month. Fix on a month puts that month's reading in this sheet's
  single-statement view, which checks and imports without reading it again.
-->
<script setup lang="ts">
import { onBeforeUnmount } from "vue";
import { usePdfBatch, type PdfBatchItem } from "./pdf-batch";
import { settle, whyFix } from "#core/shared/bank/statement-batch";
import { last4FromFileName } from "#core/shared/bank/bank-layouts";
import { toast } from "vue-sonner";
import { accountLabel, errorOf, fdate, money } from "~/components/Bank/bank";
import type { PdfStatement } from "#core/shared/bank/statement-pdf";
import type { ColumnMapDraft, PastAccount, PdfReadAnswer, StatementPreview } from "./past-books";

const props = defineProps<{ orgId: string; accounts: PastAccount[] }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ done: []; "account-added": [] }>();

const { buildOrgPath } = useOrgNavigation();
const phone = usePhoneLayout();

const accountId = ref("");
const file = ref<File | null>(null);
const preview = ref<StatementPreview | null>(null);
/** A file is being read or checked; nothing is written. */
const checking = ref(false);
const saving = useSaving();
const error = ref("");
const opening = ref("");
const closing = ref("");
const ticked = ref<number[]>([]);
/** The person kept the earlier year's stray days; asked to upload only the rows before the start. */
const keepEarlier = ref(false);
const onlyBeforeStart = ref(false);
/** The column map sent; null until the person chooses, so the account's last one is used. */
const sentMap = ref<ColumnMapDraft | null>(null);
const editingMap = ref(false);
const draft = reactive({ date: "", dateFormat: "MM/DD/YYYY", description: "", mode: "amount" as "amount" | "split", amount: "", debit: "", credit: "", balance: "" });
/** One per file and account, so a retried Import cannot import twice. */
let clientKey: string = crypto.randomUUID();
/** Only the latest read is shown. */
let reading = 0;
/** A PDF's rows and balances as the assistant read them, with the board's corrections. */
const pdf = ref<PdfStatement | null>(null);
/** Warnings only the assistant's reading can give (the last four digits differ). */
const pdfWarnings = ref<string[]>([]);
const readingPdf = ref(false);
const fixOpen = ref(false);
const looksPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const isPdf = computed(() => !!file.value && looksPdf(file.value));
/** The chosen PDF, shown beside its rows on the fix screen. Stays in this browser. */
const pdfUrl = ref<string | null>(null);
watch([file, isPdf], ([f, pdfFile]) => {
  if (pdfUrl.value) URL.revokeObjectURL(pdfUrl.value);
  pdfUrl.value = f && pdfFile && typeof URL.createObjectURL === "function" ? URL.createObjectURL(f) : null;
});
onBeforeUnmount(() => {
  if (pdfUrl.value) URL.revokeObjectURL(pdfUrl.value);
  batch.stop();
});

const batch = reactive(usePdfBatch({
  orgId: () => props.orgId,
  filed: (id) => props.accounts.find((a) => a.id === id)?.imports ?? [],
  explain: (e) => pdfErrorOf(e),
  imported: () => emit("done"),
}));
/** The batch month being fixed; null on the list (or with no batch). */
const fixing = ref<PdfBatchItem | null>(null);
/** The list shows instead of the single statement. */
const listing = computed(() => batch.active && !fixing.value);
watch(() => props.orgId, () => {
  batch.clear();
  fixing.value = null;
});

function restart() {
  preview.value = null;
  error.value = "";
  opening.value = "";
  closing.value = "";
  ticked.value = [];
  keepEarlier.value = false;
  onlyBeforeStart.value = false;
  sentMap.value = null;
  editingMap.value = false;
  clientKey = crypto.randomUUID();
  reading += 1;
  checking.value = false;
  pdf.value = null;
  pdfWarnings.value = [];
  fixOpen.value = false;
}

watch(open, (isOpen) => {
  // Closing stops a batch after the month being read; what was read is kept.
  if (!isOpen) return batch.stop();
  leaveFix();
  restart();
  file.value = null;
  if (batch.active && batch.started) accountId.value = batch.accountId;
  else {
    batch.clear();
    accountId.value = props.accounts.length === 1 ? props.accounts[0]!.id : "";
  }
}, { immediate: true });

function chooseAccount(event: Event) {
  accountId.value = (event.target as HTMLSelectElement).value;
  if (batch.active) return void batch.chooseAccount(accountId.value);
  // A PDF already read stays read: only the account's checks run again.
  const [kept, keptWarnings] = [pdf.value, pdfWarnings.value];
  restart();
  pdf.value = kept;
  pdfWarnings.value = kept ? keptWarnings : [];
  void read();
}
function chooseFile(event: Event) {
  const chosen = Array.from((event.target as HTMLInputElement).files ?? []);
  batch.clear();
  restart();
  file.value = chosen.length > 1 ? null : (chosen[0] ?? null);
  if (!accountId.value && file.value) {
    const named = withFileDigits(file.value.name);
    if (named.length === 1) accountId.value = named[0]!.id;
  }
  if (chosen.length < 2) return void read();
  if (!chosen.every(looksPdf)) error.value = "To upload several at once, choose PDF statements only. Upload a CSV or OFX on its own.";
  else void batch.add(chosen, accountId.value);
}

const withFileDigits = (name: string) => {
  const last4 = last4FromFileName(name);
  return last4 ? props.accounts.filter((a) => a.mask?.slice(-4) === last4) : [];
};
/** The file names an account that none here has: its last four. */
const missingAccount = computed(() => {
  const last4 = file.value && !accountId.value ? last4FromFileName(file.value.name) : null;
  return last4 && !withFileDigits(file.value!.name).length ? last4 : null;
});

/** The add form, open under the file that names a missing account. */
const adding = ref(false);
watch(missingAccount, (last4) => {
  if (!last4) adding.value = false;
});
/** The new account is chosen and the file already picked is read for it. */
function accountAdded(account: PastAccount | null) {
  adding.value = false;
  emit("account-added");
  if (!account) return;
  accountId.value = account.id;
  restart();
  void read();
}

/** A batch month in the single-statement view: what was read, checked again (no credits). */
function fixMonth(item: PdfBatchItem) {
  fixing.value = item;
  file.value = item.file;
  restart();
  accountId.value = batch.accountId;
  clientKey = item.clientKey;
  pdf.value = item.reading!.pdf;
  pdfWarnings.value = item.reading!.warnings;
  preview.value = item.reading;
  void read();
}
/** Back to the list, keeping the corrections made. */
function leaveFix() {
  const item = fixing.value;
  if (!item) return;
  if (item.status === "fix" && pdf.value && preview.value) {
    item.reading = { ...item.reading!, ...preview.value, pdf: pdf.value, warnings: item.reading!.warnings };
    const { periodStart, periodEnd, opening, closing } = preview.value;
    item.span = { periodStart, periodEnd, opening, closing };
    item.note = whyFix(item.reading) || "Checked. Not imported yet.";
  }
  fixing.value = null;
  file.value = null;
  restart();
}

function form(): FormData {
  const f = new FormData();
  f.append("orgId", props.orgId);
  f.append("accountId", accountId.value);
  f.append("file", file.value!);
  if (sentMap.value) f.append("columnMap", JSON.stringify(sentMap.value));
  if (opening.value.trim()) f.append("opening", opening.value.replace(/[$,\s]/g, ""));
  if (closing.value.trim()) f.append("closing", closing.value.replace(/[$,\s]/g, ""));
  if (ticked.value.length) f.append("includeNotInFeed", JSON.stringify(ticked.value));
  if (keepEarlier.value) f.append("keepEarlier", "1");
  if (onlyBeforeStart.value) f.append("onlyBeforeStart", "1");
  if (pdf.value) f.append("pdfStatement", JSON.stringify(pdf.value));
  return f;
}

/** Why the assistant could not read it, in words the board can act on. */
function pdfErrorOf(e: unknown): string {
  const x = e as { statusCode?: number; data?: { data?: { why?: string; error?: string } } };
  const data = x.data?.data;
  if (data?.why === "feature_off" || data?.why === "locked") return "Reading PDFs uses the assistant, which is off in this community. Upload the bank's CSV or OFX instead.";
  if (data?.why) return "Reading PDFs uses the assistant, which is not on for you here. Upload the bank's CSV or OFX instead.";
  if (data?.error === "member_cap") return "You have used this month's assistant allowance. Upload the bank's CSV or OFX instead, or try next month.";
  return errorOf(e);
}

async function readPdf() {
  if (!accountId.value || !file.value || readingPdf.value) return;
  const mine = ++reading;
  readingPdf.value = true;
  checking.value = true;
  error.value = "";
  try {
    const f = new FormData();
    f.append("orgId", props.orgId);
    f.append("accountId", accountId.value);
    f.append("file", file.value);
    const r = await $fetch<PdfReadAnswer>("/api/org/past-books/imports/read-pdf", { method: "POST", body: f });
    if (mine !== reading) return;
    pdf.value = r.pdf;
    pdfWarnings.value = r.warnings;
    preview.value = r;
  } catch (e) {
    if (mine !== reading) return;
    error.value = pdfErrorOf(e);
  } finally {
    readingPdf.value = false;
    if (mine === reading) checking.value = false;
  }
}

/** The fix screen's corrections, through the same proof. */
function checkPdf(statement: PdfStatement) {
  pdf.value = statement;
  ticked.value = [];
  void read();
}

function fillDraft(p: StatementPreview) {
  const m = p.columnMap;
  const has = (c?: string | null) => (c && p.headers.includes(c) ? c : "");
  draft.date = has(m?.date);
  draft.dateFormat = m?.dateFormat ?? "MM/DD/YYYY";
  draft.description = has(m?.description);
  draft.mode = m?.debit || m?.credit ? "split" : "amount";
  draft.amount = has(m?.amount);
  draft.debit = has(m?.debit);
  draft.credit = has(m?.credit);
  draft.balance = has(m?.balance);
}

async function read() {
  if (!accountId.value || !file.value) return;
  // A PDF is read by the assistant only when asked (it costs credits).
  if (isPdf.value && !pdf.value) return;
  const mine = ++reading;
  checking.value = true;
  error.value = "";
  try {
    const r = await $fetch<StatementPreview>("/api/org/past-books/imports/preview", { method: "POST", body: form() });
    if (mine !== reading) return;
    preview.value = r;
    if (r.state === "needs_map") fillDraft(r);
  } catch (e) {
    if (mine !== reading) return;
    preview.value = null;
    error.value = errorOf(e);
  } finally {
    if (mine === reading) checking.value = false;
  }
}

function changeColumns() {
  fillDraft(preview.value!);
  editingMap.value = true;
}
function useColumns() {
  sentMap.value = {
    date: draft.date,
    dateFormat: draft.dateFormat,
    description: draft.description,
    ...(draft.mode === "amount" ? { amount: draft.amount } : { debit: draft.debit, credit: draft.credit }),
    balance: draft.balance || null,
    // Not chosen here; kept when the file had them.
    ...(preview.value?.columnMap?.check ? { check: preview.value.columnMap.check } : {}),
    ...(preview.value?.columnMap?.bankType ? { bankType: preview.value.columnMap.bankType } : {}),
  };
  editingMap.value = false;
  ticked.value = [];
  void read();
}

function leaveOutEarlier(on: boolean) {
  keepEarlier.value = !on;
  ticked.value = [];
  void read();
}
function onlyEarlier() {
  onlyBeforeStart.value = true;
  void read();
}

function tick(line: number, on: boolean) {
  ticked.value = on ? [...ticked.value, line] : ticked.value.filter((n) => n !== line);
  void read();
}

async function importIt() {
  if (checking.value || preview.value?.state !== "ready") return;
  await saving.run(async () => {
    error.value = "";
    try {
      const body = form();
      body.append("clientKey", clientKey);
      const r = await $fetch<{ written: number; already: boolean }>("/api/org/past-books/imports", { method: "POST", body });
      if (fixing.value) {
        settle(fixing.value, r);
        leaveFix();
        return emit("done");
      }
      toast.success(r.already ? "That statement is already uploaded" : r.written ? `${count(r.written, "row")} imported` : "Statement kept as proof. No new rows.");
      open.value = false;
      emit("done");
    } catch (e) {
      // A refusal names the preview it found; show that.
      const data = (e as { data?: { data?: { preview?: StatementPreview }; preview?: StatementPreview } }).data;
      const refused = data?.data?.preview ?? data?.preview;
      if (refused) preview.value = refused;
      error.value = errorOf(e);
    }
  });
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const everyRowLate = computed(() => !!preview.value && preview.value.afterStart.length >= preview.value.rowCount);
const signed = (v: number) => `${v < 0 ? "−" : ""}${money(Math.abs(v))}`;
/** What the rows add, from the proof: closing − opening − gap. */
const rowsSum = computed(() => {
  const p = preview.value;
  if (!p?.proof || p.opening == null || p.closing == null) return 0;
  return Math.round((p.closing - p.opening - p.proof.gap) * 100) / 100;
});
const showMapEditor = computed(() => !phone.value && preview.value && (preview.value.state === "needs_map" || editingMap.value));
const needsBalances = computed(
  () => preview.value?.format !== "pdf" && (preview.value?.state === "needs_balances" || (!!preview.value && !preview.value.balancesFromFile && (!!opening.value || !!closing.value))),
);
const warnings = computed(() => [...(preview.value?.warnings ?? []), ...pdfWarnings.value]);
/** The fix screen: open by itself whenever a PDF cannot import as read. */
const showFix = computed(() => {
  const p = preview.value;
  if (!pdf.value || p?.format !== "pdf") return false;
  return fixOpen.value || p.state === "does_not_add_up" || p.state === "unreadable" || p.state === "needs_balances";
});
const COLUMNS = [
  { key: "date", label: "Date" },
  { key: "description", label: "Description" },
] as const;
const selectClass = "w-full px-3 py-2 border rounded-md bg-background";
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Upload a statement" description="Only the months before your books start. Nothing here goes into your books.">
    <div :ref="saving.root" class="space-y-4" data-testid="upload-sheet">
      <p v-if="!accounts.length" class="text-sm t-text" data-testid="upload-no-account">Add the account first, then upload its statements.</p>
      <template v-else>
        <p v-if="fixing" class="text-sm font-medium t-text truncate" data-testid="batch-fixing">{{ fixing.name }}</p>
        <div v-if="!fixing" class="space-y-1">
          <Label for="pb-account">Account</Label>
          <select id="pb-account" :value="accountId" :class="selectClass" :disabled="batch.started" @change="chooseAccount">
            <option value="">Choose the account</option>
            <option v-for="a in accounts" :key="a.id" :value="a.id">{{ accountLabel(a) }}</option>
          </select>
          <p v-if="missingAccount" class="text-xs t-text" data-testid="upload-no-such-account">
            This file is for an account ending {{ missingAccount }}. Add that account first, or choose the one it belongs to.
          </p>
          <template v-if="missingAccount && !phone">
            <PastBooksAddAccountForm v-if="adding" :org-id="orgId" :initial-mask="missingAccount" class="pt-2" @added="accountAdded" @cancel="adding = false" />
            <AppButton v-else type="button" size="sm" variant="outline" data-testid="upload-add-account" @click="adding = true">Add This Account</AppButton>
          </template>
        </div>
        <div v-if="!batch.active" class="space-y-1">
          <Label for="pb-file">Statement file (CSV, OFX, QFX, QBO or PDF)</Label>
          <input id="pb-file" type="file" multiple accept=".csv,.ofx,.qfx,.qbo,.txt,.pdf,application/pdf" :class="selectClass" @change="chooseFile">
          <p class="text-xs t-text-muted">Several monthly PDFs of one account can go in at once.</p>
        </div>
        <p v-if="listing && !accountId" class="text-sm t-text" data-testid="batch-account">Choose the account these statements are of.</p>
        <PastBooksPdfBatch
          v-if="listing && accountId"
          :items="batch.list"
          :gaps="batch.gaps"
          :unread="batch.unread"
          :left="batch.left"
          :running="batch.running"
          :stopping="batch.stopping"
          :stopped="batch.stopped"
          :started="batch.started"
          :spent="batch.spent"
          @run="batch.run()"
          @stop="batch.stop()"
          @fix="fixMonth"
          @clear="batch.clear()"
        />
        <div v-if="isPdf && !pdf" class="space-y-2 text-sm t-text" data-testid="upload-pdf">
          <p>The assistant reads the PDF's rows and balances, leaving out account and reference numbers. You check them before anything imports. Reading uses the community's AI credits.</p>
          <div class="flex items-center gap-2">
            <AppButton type="button" size="sm" variant="outline" :disabled="!accountId || checking" data-testid="upload-read-pdf" @click="readPdf">Read the Statement</AppButton>
            <AiSpendMark />
          </div>
        </div>
      </template>

      <div v-if="checking" class="py-4 flex justify-center"><span class="spinner-ios" role="status" :aria-label="readingPdf ? 'The assistant is reading the statement' : 'Reading the statement'" /></div>
      <p v-if="error" role="alert" class="text-sm text-destructive" data-testid="upload-error">{{ error }}</p>

      <template v-if="preview && !listing">
        <p v-if="warnings.includes('mask_differs')" class="text-sm text-warning" data-testid="upload-mask">
          The file's account number ends in different digits than this account. Check you chose the right one.
        </p>

        <p v-if="preview.bank" class="text-sm t-text" data-testid="upload-bank">This is a {{ preview.bank }} file. Its columns are already matched.</p>

        <p v-if="preview.state === 'needs_map' && phone" class="text-sm t-text" data-testid="upload-map-desk">Open on a computer to map columns.</p>
        <form v-else-if="showMapEditor" class="space-y-3" data-testid="upload-map" @submit.prevent="useColumns">
          <p class="text-sm t-text">{{ preview.mapProblem ?? "Which column is which?" }}</p>
          <div class="grid gap-3 sm:grid-cols-2">
            <div v-for="c in COLUMNS" :key="c.key" class="space-y-1">
              <Label :for="`pb-col-${c.key}`">{{ c.label }}</Label>
              <select :id="`pb-col-${c.key}`" v-model="draft[c.key]" :class="selectClass">
                <option value="">Choose a column</option>
                <option v-for="h in preview.headers" :key="h" :value="h">{{ h }}</option>
              </select>
            </div>
            <div class="space-y-1">
              <Label for="pb-format">Dates are written</Label>
              <select id="pb-format" v-model="draft.dateFormat" :class="selectClass">
                <option value="MM/DD/YYYY">03/14/2026</option>
                <option value="M/D/YY">3/14/26</option>
                <option value="YYYY-MM-DD">2026-03-14</option>
              </select>
            </div>
            <div class="space-y-1">
              <Label for="pb-mode">Amounts are in</Label>
              <select id="pb-mode" v-model="draft.mode" :class="selectClass">
                <option value="amount">One column</option>
                <option value="split">A debit and a credit column</option>
              </select>
            </div>
            <div v-for="key in draft.mode === 'amount' ? (['amount'] as const) : (['debit', 'credit'] as const)" :key="key" class="space-y-1">
              <Label :for="`pb-col-${key}`" class="capitalize">{{ key }}</Label>
              <select :id="`pb-col-${key}`" v-model="draft[key]" :class="selectClass">
                <option value="">Choose a column</option>
                <option v-for="h in preview.headers" :key="h" :value="h">{{ h }}</option>
              </select>
            </div>
            <div class="space-y-1">
              <Label for="pb-col-balance">Balance (optional)</Label>
              <select id="pb-col-balance" v-model="draft.balance" :class="selectClass">
                <option value="">No balance column</option>
                <option v-for="h in preview.headers" :key="h" :value="h">{{ h }}</option>
              </select>
            </div>
          </div>
          <AppButton type="submit" size="sm" variant="outline" :disabled="checking">Show What It Holds</AppButton>
        </form>

        <div v-if="preview.state === 'no_start'" class="space-y-1 text-sm t-text" data-testid="upload-no-start">
          <p>When do your books start? Past Years holds what happened before that day. Choose it once, then upload your statements.</p>
          <NuxtLink :to="buildOrgPath('/admin/payments/opening')" class="t-text-accent hover:underline">Choose the Start Date</NuxtLink>
        </div>

        <div v-if="preview.state === 'unreadable' && preview.format !== 'pdf'" class="space-y-1 text-sm" data-testid="upload-unreadable">
          <p class="text-destructive">{{ preview.problems.length ? "Some rows could not be read." : "The file has no rows." }}</p>
          <ul class="t-text-muted">
            <li v-for="p in preview.problems.slice(0, 10)" :key="p.line">Line {{ p.line }}: {{ p.text }}</li>
          </ul>
        </div>

        <div v-if="preview.state === 'after_start'" class="space-y-2 text-sm" data-testid="upload-after-start">
          <p v-if="everyRowLate" class="text-destructive">Every row in this file is dated on or after {{ fdate(preview.startDate) }}, when your books start, so there is nothing to upload here.</p>
          <template v-else>
            <p class="text-destructive">{{ count(preview.afterStart.length, "row") }} {{ preview.afterStart.length === 1 ? "is" : "are" }} dated on or after {{ fdate(preview.startDate) }}, when your books start. Those belong in your books, not here.</p>
            <AppButton type="button" size="sm" variant="outline" :disabled="checking" data-testid="upload-only-earlier" @click="onlyEarlier">Upload Only the Earlier Rows</AppButton>
          </template>
        </div>

        <div v-if="preview.state === 'year_refused'" role="alert" class="space-y-1 text-sm text-destructive" data-testid="upload-year-refused">
          <p v-for="y in preview.years ?? []" :key="y.year">{{ y.message }}</p>
        </div>

        <label v-if="preview.stray && preview.earlierFrom" class="flex items-start gap-2 text-sm t-text" data-testid="upload-stray">
          <input type="checkbox" class="mt-1" :checked="!keepEarlier" :disabled="checking" @change="leaveOutEarlier(($event.target as HTMLInputElement).checked)">
          <span>Leave out {{ count(preview.stray, "row") }} from before {{ fdate(preview.earlierFrom) }}, so your history starts on the first day of the year.</span>
        </label>

        <form v-if="needsBalances" class="space-y-3" data-testid="upload-balances" @submit.prevent="read">
          <p class="text-sm t-text">The file has no balances. Type the statement's opening and closing balance.</p>
          <div class="grid gap-3 sm:grid-cols-2">
            <div class="space-y-1">
              <Label for="pb-opening">Opening balance</Label>
              <AppInput id="pb-opening" v-model="opening" inputmode="decimal" />
            </div>
            <div class="space-y-1">
              <Label for="pb-closing">Closing balance</Label>
              <AppInput id="pb-closing" v-model="closing" inputmode="decimal" />
            </div>
          </div>
          <AppButton type="submit" size="sm" variant="outline" :disabled="checking || !opening.trim() || !closing.trim()">Check It Adds Up</AppButton>
        </form>

        <p v-if="preview.state === 'does_not_add_up' && preview.proof" role="alert" class="text-sm text-destructive tabular-nums" data-testid="upload-gap">
          This statement does not add up: it starts at {{ signed(preview.opening ?? 0) }}, its rows add {{ signed(rowsSum) }}, and it ends at {{ signed(preview.closing ?? 0) }} ({{ signed(preview.proof.gap) }}).
          <template v-if="preview.proof.jump"> {{ preview.proof.jump.text }}</template>
        </p>

        <div v-if="preview.state === 'ready' || preview.state === 'does_not_add_up'" class="space-y-3 text-sm t-text">
          <p v-if="preview.state === 'ready'" class="tabular-nums" data-testid="upload-adds-up">
            <AppStatusDot tone="good" label="Adds up" />
            {{ fdate(preview.periodStart) }} to {{ fdate(preview.periodEnd) }}: {{ signed(preview.opening ?? 0) }} to {{ signed(preview.closing ?? 0) }}.
          </p>
          <p data-testid="upload-counts">
            {{ count(preview.toWrite, "new row") }} to import.
            <template v-if="preview.alreadyHere">{{ count(preview.alreadyHere, "row") }} {{ preview.alreadyHere === 1 ? "is" : "are" }} already here.</template>
          </p>
          <p v-if="preview.leftOut?.pending" data-testid="upload-pending">
            {{ preview.leftOut.pending === 1
              ? "1 row is still pending at the bank and was left out. It will come in with your next download."
              : `${preview.leftOut.pending} rows are still pending at the bank and were left out. They will come in with your next download.` }}
          </p>
          <p v-if="preview.leftOut?.later" data-testid="upload-later">
            {{ count(preview.leftOut.later, "row") }} dated {{ fdate(preview.laterFrom ?? null) }} or later {{ preview.leftOut.later === 1 ? "was" : "were" }} left out.
          </p>

          <div v-if="preview.notInFeed.length" class="space-y-1" data-testid="upload-not-in-feed">
            <p class="font-medium">Not in the bank feed</p>
            <p class="text-xs t-text-muted">The feed starts {{ fdate(preview.feedFrom) }}. Tick only rows the feed is missing.</p>
            <label v-for="r in preview.notInFeed" :key="r.line" class="flex items-start gap-2">
              <input type="checkbox" class="mt-1" :checked="ticked.includes(r.line)" :data-line="r.line" @change="tick(r.line, ($event.target as HTMLInputElement).checked)">
              <span class="min-w-0 flex-1 truncate">{{ fdate(r.date) }} · {{ r.name }}</span>
              <span class="tabular-nums">{{ signed(r.amount) }}</span>
            </label>
          </div>

          <div v-if="preview.notOnStatement.length" class="space-y-1" data-testid="upload-not-on-statement">
            <p class="font-medium">In the feed, not on this statement</p>
            <ul class="t-text-muted tabular-nums">
              <li v-for="r in preview.notOnStatement" :key="r.id">{{ fdate(r.date) }} · {{ r.name }} · {{ signed(r.amount) }}</li>
            </ul>
          </div>

          <AppButton v-if="preview.format === 'csv' && !editingMap && !phone" type="button" size="sm" variant="ghost" @click="changeColumns">Change Columns</AppButton>
          <AppButton v-if="preview.format === 'pdf' && preview.state === 'ready' && !fixOpen" type="button" size="sm" variant="ghost" data-testid="upload-check-rows" @click="fixOpen = true">Check the Rows</AppButton>
        </div>

        <PastBooksPdfFix
          v-if="showFix && pdf"
          :key="fixing?.id ?? 'one'"
          :statement="pdf"
          :doubt="preview.doubt ?? []"
          :problems="preview.problems"
          :adds-up="preview.state === 'ready'"
          :busy="checking"
          :file-url="pdfUrl"
          @check="checkPdf"
        />
      </template>
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <AppButton v-if="fixing" type="button" variant="outline" data-testid="batch-back" @click="leaveFix">Back to the List</AppButton>
        <AppButton v-else type="button" variant="outline" @click="open = false">{{ batch.active ? "Close" : "Cancel" }}</AppButton>
        <AppButton v-if="!listing" type="button" :disabled="preview?.state !== 'ready' || checking || editingMap" :saving="saving.is()" saving-label="Importing…" data-testid="upload-import" @click="importIt">Import Statement</AppButton>
      </div>
    </template>
  </AppBottomSheet>
</template>
