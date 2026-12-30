<!--
  UploadSheet — upload one CSV, OFX, QFX or QBO bank statement into Past Years
  (docs/spec-past-books.md §2, §14): the account, which column is which
  (remembered per account), the balances when the file has none, then what
  importing would do (StatementCheck). Nothing is written until Import; the
  server checks again then. The file comes from the wizard (StatementWizard),
  which reads the PDFs itself.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { last4sFromFileName } from "#core/shared/bank/bank-layouts";
import { accountLabel, errorOf } from "~/components/Bank/bank";
import type { ColumnMapDraft, PastAccount, StatementPreview } from "./past-books";

const props = defineProps<{ orgId: string; accounts: PastAccount[]; file: File | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ done: []; "account-added": [] }>();

const { buildOrgPath } = useOrgNavigation();
const phone = usePhoneLayout();

const accountId = ref("");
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
}

const withFileDigits = (name: string) => {
  const { named, tail } = last4sFromFileName(name);
  const of = (digits: string | null) => (digits ? props.accounts.filter((a) => a.mask?.slice(-4) === digits) : []);
  return of(named ?? tail);
};

watch([open, () => props.file], ([isOpen]) => {
  if (!isOpen) return;
  restart();
  accountId.value = props.accounts.length === 1 ? props.accounts[0]!.id : "";
  if (!accountId.value && props.file) {
    const named = withFileDigits(props.file.name);
    if (named.length === 1) accountId.value = named[0]!.id;
  }
  void read();
}, { immediate: true });

function chooseAccount(event: Event) {
  accountId.value = (event.target as HTMLSelectElement).value;
  restart();
  void read();
}

/** The file names an account that none here has: its last four. */
const missingAccount = computed(() => {
  const named = props.file && !accountId.value ? last4sFromFileName(props.file.name).named : null;
  return named && !withFileDigits(props.file!.name).length ? named : null;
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

function form(): FormData {
  const f = new FormData();
  f.append("orgId", props.orgId);
  f.append("accountId", accountId.value);
  f.append("file", props.file!);
  if (sentMap.value) f.append("columnMap", JSON.stringify(sentMap.value));
  if (opening.value.trim()) f.append("opening", opening.value.replace(/[$,\s]/g, ""));
  if (closing.value.trim()) f.append("closing", closing.value.replace(/[$,\s]/g, ""));
  if (ticked.value.length) f.append("includeNotInFeed", JSON.stringify(ticked.value));
  if (keepEarlier.value) f.append("keepEarlier", "1");
  if (onlyBeforeStart.value) f.append("onlyBeforeStart", "1");
  return f;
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
  if (!accountId.value || !props.file) return;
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
const showMapEditor = computed(() => !phone.value && preview.value && (preview.value.state === "needs_map" || editingMap.value));
const needsBalances = computed(
  () => preview.value?.state === "needs_balances" || (!!preview.value && !preview.value.balancesFromFile && (!!opening.value || !!closing.value)),
);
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
        <p v-if="file" class="text-sm font-medium t-text truncate" data-testid="upload-file">{{ file.name }}</p>
        <div class="space-y-1">
          <Label for="pb-account">Account</Label>
          <select id="pb-account" :value="accountId" :class="selectClass" @change="chooseAccount">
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
      </template>

      <div v-if="checking" class="py-4 flex justify-center"><span class="spinner-ios" role="status" aria-label="Reading the statement" /></div>
      <p v-if="error" role="alert" class="text-sm text-destructive" data-testid="upload-error">{{ error }}</p>

      <template v-if="preview">
        <p v-if="preview.warnings.includes('mask_differs')" class="text-sm text-warning" data-testid="upload-mask">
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

        <div v-if="preview.state === 'unreadable'" class="space-y-1 text-sm" data-testid="upload-unreadable">
          <p class="text-destructive">{{ preview.problems.length ? "Some rows could not be read." : "The file has no rows." }}</p>
          <ul class="t-text-muted">
            <li v-for="p in preview.problems.slice(0, 10)" :key="p.line">Line {{ p.line }}: {{ p.text }}</li>
          </ul>
        </div>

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

        <PastBooksStatementCheck :preview="preview" :ticked="ticked" :busy="checking" :keep-earlier="keepEarlier" @tick="tick" @leave-earlier="leaveOutEarlier" @only-earlier="onlyEarlier">
          <AppButton v-if="preview.format === 'csv' && !editingMap && !phone" type="button" size="sm" variant="ghost" @click="changeColumns">Change Columns</AppButton>
        </PastBooksStatementCheck>
      </template>
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="button" :disabled="preview?.state !== 'ready' || checking || editingMap" :saving="saving.is()" saving-label="Importing…" data-testid="upload-import" @click="importIt">Import Statement</AppButton>
      </div>
    </template>
  </AppBottomSheet>
</template>
