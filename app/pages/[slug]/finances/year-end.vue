<script setup lang="ts">
/**
 * Year end (docs/spec-month-close.md §5, §5.1, §6.1; package C.3): the bills not yet paid at the end of the year,
 * year-end adjustments (typed or loaded from a file), the ones waiting for a second person, and closing the year.
 * Plain words for the board: no journal, no debit. The server (GET /api/org/ledger/year) says what the viewer may do;
 * this page offers only that. Answers 404 unless FUND_LEDGER=1.
 */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import { formatDay } from "#core/shared/ledger/entries";
import { EXPENSE_CATEGORIES } from "#core/shared/finance/categories";
import { ADJUSTING_ACCOUNT_CODES } from "#core/shared/ledger/close/adjusting";
import { accountOf } from "#core/shared/ledger/chart";
import { monthName } from "#core/shared/ledger/close/months";
import type { YearView } from "#core/server/utils/year-close";
import { holdsRightButRefusedWords, waitingForApprovalWords } from "#core/shared/ledger/close/oversight-settings";
import { money } from "~/components/Finances/money";

definePageMeta({ middleware: ["nav-gate", "subscription"], layout: "auth" });

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const saving = useSaving();

const today = new Date().toISOString().slice(0, 10);
const thisYear = Number(today.slice(0, 4));
const date = ref(today);

const { data, error, refresh, status } = await useAsyncData(
  () => `ledger-year-${selectedOrgId.value}-${date.value}`,
  () => (selectedOrgId.value ? $fetch<YearView>("/api/org/ledger/year", { query: { orgId: selectedOrgId.value, date: date.value } }) : Promise.resolve(null)),
  { server: false, watch: [selectedOrgId, date] },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const dollars = (cents: number) => money(cents / 100);
const failure = ref("");
const selectClass = "px-3 py-2 border rounded-md bg-background text-sm";
/** Every year the books cover, newest first, always with this year and last year; each is the same day of that year. */
const yearChoices = computed(() => {
  const years = new Set([thisYear, thisYear - 1, ...(data.value?.years ?? [])]);
  return [...years].sort((a, b) => b - a).map((y) => ({ year: y, value: y === thisYear ? today : `${y}${today.slice(4)}`, label: y === thisYear ? `${y} (this year)` : String(y) }));
});
const isClosed = computed(() => data.value?.year.state === "closed");
const yearEnds = computed(() => data.value?.year.ends_on ?? date.value);

/** Sends one change; true when it saved, so a form can clear itself only then. */
async function send(key: string, path: string, body: Record<string, unknown>, done: string): Promise<boolean> {
  failure.value = "";
  let ok = false;
  await saving.run(key, async () => {
    try {
      await $fetch(`/api/org/ledger/year/${path}`, { method: "POST", body: { orgId: selectedOrgId.value, ...body } });
      ok = true;
      toast.success(done);
      await refresh();
    } catch (e) {
      failure.value = failureReason(e, "That didn't save. Try again.");
    }
  });
  return ok;
}

// --- Bills not yet paid ---------------------------------------------------------------------------
const answerWords = computed(() => {
  const u = data.value?.unpaidBills;
  if (u === "none") return "The board said no bills were unpaid at the end of the year.";
  if (u === "entered") return "The bills are entered.";
  if (u === "left_to_accountant") return "Left for an accountant to enter.";
  return "Not answered yet. The year can't be closed until it is.";
});
const picked = ref<Record<number, boolean>>({});
const bill = reactive({ category: "other", fund: "", amount: "", billDate: "", vendor: "", memo: "" });
const typedBills = ref<{ category: string; fund: string | null; dollars: number; vendor: string | null; bill_date: string; memo: string | null }[]>([]);
const oneBillOk = computed(() => Number(bill.amount.replace(/[$,\s]/g, "")) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(bill.billDate));
function addBill() {
  const n = Number(bill.amount.replace(/[$,\s]/g, ""));
  if (!(n > 0)) return void (failure.value = "Type the amount of the bill, like 450.00.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bill.billDate)) return void (failure.value = "Pick the date on the bill.");
  failure.value = "";
  typedBills.value.push({ category: bill.category, fund: bill.fund || null, dollars: n, vendor: bill.vendor.trim() || null, bill_date: bill.billDate, memo: bill.memo.trim() || null });
  Object.assign(bill, { amount: "", vendor: "", memo: "", billDate: "" });
}
const chosen = computed(() => [
  ...(data.value?.suggestions ?? []).filter((_, i) => picked.value[i]).map((s) => ({ category: s.category, fund: s.fund, dollars: s.amount_cents / 100, vendor: s.vendor ?? null, vendor_id: s.vendor_id ?? null, bill_date: s.bill_date, memo: null })),
  ...typedBills.value,
]);
const categoryLabel = (k: string) => EXPENSE_CATEGORIES.find((c) => c.key === k)?.label ?? k;
const fundName = (id: string | null) => data.value?.funds.find((f) => (id ? f.id === id : f.operating))?.name ?? "Operating";
async function sendBills() {
  await send("bills", "unpaid-bills", { date: yearEnds.value, bills: chosen.value }, "Sent for a second person to approve");
  typedBills.value = [];
  picked.value = {};
}

// --- Year-end adjustments -------------------------------------------------------------------------
const adj = reactive({ date: "", memo: "", reverse: false });
const lines = ref([{ fund: "", account: "", debit: "", credit: "" }, { fund: "", account: "", debit: "", credit: "" }]);
const accountChoices = ADJUSTING_ACCOUNT_CODES.map((c) => ({ code: c, name: `${c} ${accountOf(c).name}` }));
const asNumber = (v: string) => Number(String(v).replace(/[$,\s]/g, "")) || 0;
const debitTotal = computed(() => lines.value.reduce((s, l) => s + asNumber(l.debit), 0));
const creditTotal = computed(() => lines.value.reduce((s, l) => s + asNumber(l.credit), 0));
async function sendAdjustment() {
  const fallbackFund = data.value?.funds.find((f) => f.operating)?.id ?? "";
  const sent = await send(
    "adjust",
    "adjustments",
    {
      adjustment: {
        date: adj.date || yearEnds.value,
        memo: adj.memo.trim() || null,
        reverse_next_year: adj.reverse,
        lines: lines.value.filter((l) => l.account && (asNumber(l.debit) || asNumber(l.credit))).map((l) => ({ fund: l.fund || fallbackFund, account: l.account, debit: asNumber(l.debit) || undefined, credit: asNumber(l.credit) || undefined })),
      },
    },
    "Sent for a second person to approve",
  );
  // Sent: the form starts over. A failed send keeps what was typed.
  if (sent) {
    adj.date = "";
    adj.memo = "";
    adj.reverse = false;
    lines.value = [{ fund: "", account: "", debit: "", credit: "" }, { fund: "", account: "", debit: "", credit: "" }];
  }
}
const fileText = ref("");
async function readFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  fileText.value = f ? await f.text() : "";
}
const decide = (id: string, decision: "approve" | "reject") => send(`decide-${id}`, "adjustments-decide", { approval: id, decision }, decision === "approve" ? "Approved" : "Turned down");
const mayDecide = (p: YearView["pending"][number]) => (p.type === "unpaid_bills" ? data.value?.can.approveBills : data.value?.can.adjust);

// --- Close ----------------------------------------------------------------------------------------
const closing = ref(false);
const takeBack = () => send("withdraw", "close", { date: yearEnds.value, step: "withdraw" }, "Taken back");
const markReady = () => send("ready", "close", { date: yearEnds.value, step: "ready" }, "Marked ready. A second person closes it");
async function closeIt() {
  await send("close", "close", { date: yearEnds.value }, "The year is closed");
  closing.value = false;
}
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-4">
      <AppPageHeader title="Year End" description="Bills not yet paid, year-end changes, and closing the year." />

      <div v-if="pending && !data" class="py-16 flex justify-center">
        <span class="spinner-ios" role="status" aria-label="Loading Year End" />
      </div>
      <FinancesUnavailable v-else-if="!data" icon="lucide:calendar-check" title="Year End isn't available" :error="error" @retry="refresh()" />

      <template v-else>
        <div class="flex flex-wrap items-center gap-3">
          <label class="flex items-center gap-2 text-sm t-text-muted">
            Year
            <select v-model="date" :class="selectClass" data-testid="year-pick">
              <option v-for="y in yearChoices" :key="y.year" :value="y.value">{{ y.label }}</option>
            </select>
          </label>
          <p class="type-meta" data-testid="year-range">{{ formatDay(data.year.starts_on) }} to {{ formatDay(data.year.ends_on) }}{{ data.year.state === "closed" ? " · closed" : "" }}</p>
          <NuxtLink :to="buildOrgPath('/finances/statements')" class="underline text-sm">Statements and the year-end pack</NuxtLink>
        </div>

        <p v-if="failure" role="alert" class="text-sm text-destructive" data-testid="year-failure">{{ failure }}</p>

        <section v-if="isClosed" class="ios-card p-4 space-y-1" aria-label="This year is closed" data-testid="year-closed">
          <h2 class="type-card">{{ data.year.fiscal_year }} is closed</h2>
          <p class="type-body">Every month of {{ data.year.fiscal_year }} is locked. A correction goes in the year that is open. Nothing here can be changed.</p>
          <p class="type-meta">{{ answerWords }}<template v-if="data.accrued.length"> Entered and approved: {{ data.accrued.map((a) => dollars(a.total_cents)).join(", ") }}.</template></p>
        </section>

        <section v-if="!isClosed" class="ios-card p-4 space-y-2" aria-label="Where the year stands" data-testid="year-stands">
          <p class="type-micro">Where the year stands</p>
          <p v-if="data.ready.ok" class="type-body">Everything is in place to close the year.</p>
          <ul v-else class="list-disc pl-5 space-y-1">
            <li v-for="(p, i) in data.ready.problems" :key="i" class="type-body">{{ p }}</li>
          </ul>
          <p class="type-meta">
            {{ data.months.filter((m) => m.state === "signed_off").length }} of {{ data.months.length }} months signed off<template v-if="data.months.some((m) => m.state !== 'signed_off')">; still open: {{ data.months.filter((m) => m.state !== "signed_off").map((m) => monthName(m.period)).join(", ") }}</template>.
          </p>
        </section>

        <section v-if="data.can.close && !isClosed" class="ios-card p-4 space-y-2" aria-label="Close the year" data-testid="year-close">
          <h2 class="type-card">Close {{ data.year.fiscal_year }}</h2>
          <p class="type-body">Closing locks every month of the year. It can't be undone, so it takes two people: one marks the year ready for review, a different one closes it. One of the two is a board member.</p>
          <template v-if="!data.closeRequest || data.closeRequest.stale">
            <p v-if="data.closeRequest?.stale" class="type-meta" data-testid="year-ready-stale">Something changed after this was marked ready. Mark it ready again.</p>
            <AppButton :disabled="!data.ready.ok" :saving="saving.is('ready')" saving-label="Saving…" data-testid="year-ready" @click="markReady">Mark ready for review</AppButton>
            <p v-if="!data.ready.ok" class="type-meta">Not ready yet; see "Where the year stands".</p>
          </template>
          <template v-else>
            <p class="type-body" data-testid="year-ready-by">{{ data.closeRequest.mine ? "You marked this year ready. A second person closes it." : "This year is marked ready for review." }}</p>
            <AppButton variant="outline" :saving="saving.is('withdraw')" saving-label="Saving…" data-testid="year-ready-withdraw" @click="takeBack">Take back</AppButton>
            <p v-if="data.closeWhy" class="type-meta" data-testid="year-close-why">{{ data.closeWhy }}</p>
            <template v-else>
              <AppButton v-if="!closing" :disabled="!data.ready.ok" data-testid="year-close-open" @click="closing = true">Close this year</AppButton>
              <div v-else class="flex flex-wrap items-center gap-2">
                <AppButton variant="destructive" :saving="saving.is('close')" saving-label="Closing…" data-testid="year-close-confirm" @click="closeIt">Yes, close the year</AppButton>
                <AppButton variant="outline" @click="closing = false">Not yet</AppButton>
              </div>
            </template>
          </template>
        </section>

        <section v-if="!isClosed" class="ios-card p-4 space-y-3" aria-label="Bills not yet paid" data-testid="year-unpaid">
          <h2 class="type-card">Bills not yet paid</h2>
          <p class="type-body">Bills the association has received but not paid by the last day of the year still belong to this year. Say what they are, or say there are none.</p>
          <p class="type-meta" data-testid="year-unpaid-state">{{ answerWords }}</p>
          <p v-if="data.accrued.length" class="type-body">Entered and approved: {{ data.accrued.map((a) => dollars(a.total_cents)).join(", ") }}.</p>

          <template v-if="data.can.answer">
            <div v-if="data.suggestions.length" class="space-y-1">
              <p class="type-micro">Bills the app found</p>
              <label v-for="(s, i) in data.suggestions" :key="i" class="flex items-start gap-2 text-sm">
                <input v-model="picked[i]" type="checkbox" class="mt-1" :data-testid="`suggest-${i}`" />
                <span>{{ s.vendor || categoryLabel(s.category) }}, {{ dollars(s.amount_cents) }}, dated {{ formatDay(s.bill_date) }}. <span class="t-text-muted">{{ s.why }}</span></span>
              </label>
            </div>

            <div class="space-y-2">
              <p class="type-micro">Add a bill</p>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div class="space-y-1">
                  <Label for="bill-category">What it is for</Label>
                  <select id="bill-category" v-model="bill.category" :class="[selectClass, 'w-full']">
                    <option v-for="c in EXPENSE_CATEGORIES" :key="c.key" :value="c.key">{{ c.label }}</option>
                  </select>
                </div>
                <div v-if="data.funds.length > 1" class="space-y-1">
                  <Label for="bill-fund">Paid from</Label>
                  <select id="bill-fund" v-model="bill.fund" :class="[selectClass, 'w-full']">
                    <option value="">{{ fundName(null) }}</option>
                    <option v-for="f in data.funds.filter((x) => !x.operating)" :key="f.id" :value="f.id">{{ f.name }}</option>
                  </select>
                </div>
                <div class="space-y-1">
                  <Label for="bill-amount">Amount</Label>
                  <AppInput id="bill-amount" v-model="bill.amount" inputmode="decimal" placeholder="0.00" />
                </div>
                <div class="space-y-1">
                  <Label for="bill-date">Date on the bill</Label>
                  <DateInput id="bill-date" v-model="bill.billDate" />
                </div>
                <div class="space-y-1 sm:col-span-2">
                  <Label for="bill-vendor">Who sent it</Label>
                  <AppInput id="bill-vendor" v-model="bill.vendor" placeholder="Optional" />
                </div>
              </div>
              <AppButton variant="outline" :disabled="!oneBillOk" data-testid="bill-add" @click="addBill">Add this bill</AppButton>
            </div>

            <ul v-if="typedBills.length" class="divide-y" aria-label="Bills you added">
              <li v-for="(b, i) in typedBills" :key="i" class="py-2 flex justify-between gap-2 text-sm">
                <span>{{ b.vendor || categoryLabel(b.category) }} · {{ formatDay(b.bill_date) }}</span>
                <span class="tabular-nums">{{ money(b.dollars) }}</span>
              </li>
            </ul>

            <div class="flex flex-wrap gap-2">
              <AppButton :disabled="!chosen.length" :saving="saving.is('bills')" saving-label="Sending…" data-testid="bills-send" @click="sendBills">Send {{ chosen.length || "" }} for a second person to approve</AppButton>
              <AppButton variant="outline" :saving="saving.is('none')" saving-label="Saving…" data-testid="bills-none" @click="send('none', 'unpaid-bills', { date: yearEnds, none: true }, 'Recorded: no unpaid bills')">There are no unpaid bills</AppButton>
            </div>
            <p class="type-meta">A second person must approve these bills. Nothing is recorded until they do. {{ data.accountantMayDoThis ? "An accountant on your team may enter them instead." : "No accountant reviews these books unless you invite one." }}</p>
          </template>
          <p v-else class="type-meta">The board member who checks months answers this. Ask the board to give you "Check a month" in Who Can See the Books.</p>
        </section>

        <section v-if="!isClosed" class="ios-card p-4 space-y-3" aria-label="Waiting for approval" data-testid="year-pending">
          <h2 class="type-card">Waiting for a second person</h2>
          <p v-if="!data.pending.length" class="type-body">Nothing is waiting.</p>
          <ul v-else class="divide-y">
            <li v-for="p in data.pending" :key="p.id" class="py-3 space-y-1" :data-testid="`pending-${p.id}`">
              <p class="type-body">{{ p.type === "unpaid_bills" ? "Unpaid bills" : "Year-end change" }} · {{ dollars(p.total_cents) }} · dated {{ formatDay(p.date) }}</p>
              <p v-if="p.memo" class="type-meta">{{ p.memo }}</p>
              <div v-if="p.mine" class="type-meta t-text-muted">You entered this, so someone else has to approve it.</div>
              <div v-else-if="p.decide.ok" class="flex gap-2">
                <AppButton size="sm" :saving="saving.is(`decide-${p.id}`)" saving-label="Saving…" :data-testid="`approve-${p.id}`" @click="decide(p.id, 'approve')">Approve</AppButton>
                <AppButton size="sm" variant="outline" :disabled="saving.is(`decide-${p.id}`)" @click="decide(p.id, 'reject')">Turn down</AppButton>
              </div>
              <p v-else-if="mayDecide(p)" class="type-meta t-text-muted" data-testid="pending-refused">{{ holdsRightButRefusedWords(p.decide.why) }}</p>
              <p v-else class="type-meta t-text-muted">{{ waitingForApprovalWords(p.type) }}</p>
            </li>
          </ul>
        </section>

        <section v-if="data.can.adjust && !isClosed" class="ios-card p-4 space-y-3" aria-label="Year-end changes" data-testid="year-adjust">
          <h2 class="type-card">Year-end changes</h2>
          <p class="type-body">A correction an accountant or the treasurer makes at the end of the year. It waits for a second person to approve it.</p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1">
              <Label for="adj-date">Date</Label>
              <DateInput id="adj-date" v-model="adj.date" />
            </div>
            <div class="space-y-1">
              <Label for="adj-memo">What it is for</Label>
              <AppInput id="adj-memo" v-model="adj.memo" placeholder="For example: insurance paid ahead" />
            </div>
          </div>
          <div v-for="(l, i) in lines" :key="i" class="grid grid-cols-2 sm:grid-cols-4 gap-2" :data-testid="`adj-line-${i}`">
            <select v-model="l.fund" :class="selectClass" :aria-label="`Line ${i + 1} fund`">
              <option value="">{{ fundName(null) }}</option>
              <option v-for="f in data.funds.filter((x) => !x.operating)" :key="f.id" :value="f.id">{{ f.name }}</option>
            </select>
            <select v-model="l.account" :class="selectClass" :aria-label="`Line ${i + 1} account`">
              <option value="" disabled>Choose an account</option>
              <option v-for="a in accountChoices" :key="a.code" :value="a.code">{{ a.name }}</option>
            </select>
            <AppInput v-model="l.debit" inputmode="decimal" placeholder="Adds (0.00)" :aria-label="`Line ${i + 1} amount added`" />
            <AppInput v-model="l.credit" inputmode="decimal" placeholder="Takes away (0.00)" :aria-label="`Line ${i + 1} amount taken away`" />
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <ActionButton @click="lines.push({ fund: '', account: '', debit: '', credit: '' })">Add a line</ActionButton>
            <label class="flex items-center gap-2 text-sm"><input v-model="adj.reverse" type="checkbox" /> Undo it on the first day of next year</label>
          </div>
          <p class="type-meta" :class="debitTotal === creditTotal ? '' : 'text-amber-700 dark:text-amber-400'" data-testid="adj-balance">{{ debitTotal === creditTotal ? "The two sides match." : `The two sides differ by ${money(Math.abs(debitTotal - creditTotal))}.` }}</p>
          <AppButton :disabled="!debitTotal || debitTotal !== creditTotal" :saving="saving.is('adjust')" saving-label="Sending…" data-testid="adj-send" @click="sendAdjustment">Send for a second person to approve</AppButton>

          <div class="space-y-2 border-t pt-3">
            <p class="type-micro">Or load several from a file</p>
            <p class="type-meta">A spreadsheet saved as CSV. A file with any problem loads nothing and lists every problem.</p>
            <input type="file" accept=".csv,text/csv" aria-label="Choose a file" data-testid="adj-file" @change="readFile" />
            <AppButton variant="outline" :disabled="!fileText" :saving="saving.is('adjust-file')" saving-label="Loading…" @click="send('adjust-file', 'adjustments', { csv: fileText }, 'Loaded, waiting for a second person')">Load the file</AppButton>
          </div>
        </section>

      </template>
    </PageContainer>
  </div>
</template>
