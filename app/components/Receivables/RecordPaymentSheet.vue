<!--
  RecordPaymentSheet — record a payment that arrived outside the app: a
  check, a transfer, cash (docs/spec-receivables.md §6, Decided 7, 8).

  Pick a household or a unit; its open charges come from GET receivables/open
  and the sheet proposes the apply-order split (allocatePayment, run here). The
  interest the payment will post first (GET receivables/interest, to the day
  received) is listed with them, so the split shown is what is booked (§19.3).
  The recorder may change it line by line; the server checks every line again
  (allocateExplicit). What the lines leave of the amount is the household's
  credit, shown as it changes. The deposit control reads the open deposits and
  hides itself, with a calm note, when the community's schema has none yet
  (the 409). `clientKey` is made when the sheet opens and kept until the server
  answers, so a double click or a retry after a timeout books once.

  `prefill` opens it on one household, and on one charge's remaining (Mark Paid
  on the charge panel). With `bankRow` (Record as Payment on the bank feed,
  spec-payments-desk §7.1) it opens on the row's unit and its billing owner,
  with the row's amount and day fixed, and posts to the row's own route, which
  makes the deposit and the match.

  Money nobody can name (§18.1): the picker's first choice is Not known yet,
  which hides the lines and records it with no household (`prefill.unidentified`
  opens a bank row that way). `prefill.assign` is the other end: the payment's
  amount, day and method are locked, and Assign Payment names who it was from.

  `prefill.noticeId` (docs/spec-payment-options.md §6.4): the household's "I've
  sent it" notice this payment answers, sent to the route and matched there;
  `noticeWords` says which. A split that crosses funds shows each fund's part.
  A bottom sheet wrapping AppBottomSheet.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { allocatePayment, applyOrderCompare, asApplyOrder, type AllocCharge } from "#core/shared/funds/allocate";
import { validateOfflinePayment } from "#core/shared/receivables/record";
import {
  OFFLINE_METHODS, METHOD_LABELS, centsMoney, depositsUnavailable, dollarsToCents, errorOf, fdate, todayKey, type DepositRow, type OfflineMethod,
  type OpenCharge, type OpenResponse,
} from "./receivables";

export interface RecordPrefill {
  memberId?: string | null;
  chargeId?: string | null;
  unitId?: string | null;
  /** Dollars. */
  amount?: number;
  receivedOn?: string;
  method?: OfflineMethod;
  reference?: string;
  bankRow?: { id: string };
  /** A bank row nobody can name: Not known yet picked. */
  unidentified?: boolean;
  /** Name who this payment is from. */
  assign?: { id: string };
  /** The "I've sent it" notice this payment answers. */
  noticeId?: string | null;
  /** "$350.00 by Zelle, sent Dec 18, on its way". */
  noticeWords?: string | null;
}

const props = defineProps<{ orgId: string; prefill?: RecordPrefill | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ recorded: [] }>();

const { households, units } = useReceivablesPeople(toRef(props, "orgId"));
/** The picker's first choice: money nobody can name yet. */
const UNKNOWN = "unknown";
const assignTo = computed(() => props.prefill?.assign ?? null);
/** The amount, day and method are already fixed: a bank row's, or the payment being assigned. */
const locked = computed(() => !!bankRow.value || !!assignTo.value);
const subjectOptions = computed(() => [
  // Assigning names somebody; a row with a confirmed home is that home's.
  ...(assignTo.value || (bankRow.value && !props.prefill?.unidentified) ? [] : [{ value: UNKNOWN, label: "Not known yet" }]),
  ...households.value.map((h) => ({ value: `member:${h.value}`, label: h.label })),
  ...units.value.map((u) => ({ value: `unit:${u.value}`, label: `${u.label} (household of the unit)` })),
]);

const subject = ref("");
const memberId = ref("");
const amount = ref("");
const method = ref<OfflineMethod>("check");
const reference = ref("");
const receivedOn = ref(todayKey());
const depositId = ref("");
const notes = ref("");
const unknown = computed(() => subject.value === UNKNOWN);
const lineText = reactive<Record<string, string>>({});
const linesTouched = ref(false);
const clientKey = ref("");
const bankRow = computed(() => props.prefill?.bankRow ?? null);
const saving = useSaving();
const error = ref("");

// ── The household's open charges ─────────────────────────────────────────────
const openData = ref<OpenResponse | null>(null);
const loadingOpen = ref(false);
const loadError = ref("");
let loadToken = 0;
/** The subject a load is running or ran for, so the picker's watcher does not load it twice. */
let loadedFor = "";
/** A charge to put the whole payment on, once its household's charges arrive (Mark Paid). */
let pendingCharge: string | null = null;

// A household with more than one home says which this payment is For; "" is all of them.
const forUnit = ref("");
const homes = computed(() => (openData.value?.homes ?? []).filter((h) => h.memberId === memberId.value));

// ── Interest to the day received, posted when the payment is recorded ────────
const interest = ref<OpenCharge[]>([]);
const interestState = ref<"ok" | "loading" | "failed">("ok");
let interestToken = 0;
async function loadInterest() {
  const token = ++interestToken;
  interest.value = [];
  const id = memberId.value;
  if (!open.value || !id || !receivedOn.value) {
    interestState.value = "ok";
    return;
  }
  interestState.value = "loading";
  try {
    const res = await $fetch<{ charges: OpenCharge[] }>("/api/org/receivables/interest", { query: { orgId: props.orgId, memberId: id, on: receivedOn.value } });
    if (token !== interestToken) return;
    interest.value = res.charges;
    interestState.value = "ok";
  } catch {
    if (token === interestToken) interestState.value = "failed";
  }
}
watch([memberId, receivedOn], loadInterest);

const order = computed(() => asApplyOrder(openData.value?.applyOrder));
/** The household's open charges and the interest they are about to earn, in the order payments apply. */
const charges = computed<OpenCharge[]>(() => {
  const compare = applyOrderCompare(order.value);
  return [...(openData.value?.charges ?? []), ...interest.value]
    .filter((c) => c.memberId === memberId.value && (!forUnit.value || !c.unitId || c.unitId === forUnit.value))
    .sort(compare);
});
const members = computed(() => openData.value?.members ?? []);
const creditHeld = computed(() => openData.value?.credit.find((c) => c.memberId === memberId.value)?.cents ?? 0);
const allocCharges = computed<AllocCharge[]>(() =>
  charges.value.map((c) => ({ id: c.id, fundId: c.fundId, remainingCents: c.remainingCents, dueDate: c.dueDate, requestType: c.requestType, part: c.part, createdAt: c.createdAt })),
);
const multipleFunds = computed(() => new Set(charges.value.map((c) => c.fundId)).size > 1);
/** Each fund's part of the split, when it crosses funds. */
const fundParts = computed(() => {
  if (!multipleFunds.value) return [];
  const parts = new Map<string, { name: string; cents: number }>();
  for (const c of charges.value) {
    const n = lineCentsOf(c.id);
    if (!n) continue;
    const key = c.fundId ?? "operating";
    const cur = parts.get(key) ?? { name: c.fundName ?? "Operating", cents: 0 };
    cur.cents += n;
    parts.set(key, cur);
  }
  return [...parts.values()];
});

async function loadOpen(kind: "member" | "unit", id: string, keepMember?: string | null) {
  const token = ++loadToken;
  loadedFor = `${kind}:${id}`;
  loadingOpen.value = true;
  loadError.value = "";
  try {
    const res = await $fetch<OpenResponse>("/api/org/receivables/open", { query: { orgId: props.orgId, [kind === "member" ? "memberId" : "unitId"]: id } });
    if (token !== loadToken) return;
    openData.value = res;
    // From a bank row the unit's billing owner is picked; elsewhere the recorder picks.
    const billed = bankRow.value ? res.members.find((m) => m.id === res.billingMemberId)?.id : undefined;
    memberId.value = kind === "member" ? id : keepMember && res.members.some((m) => m.id === keepMember) ? keepMember : (billed ?? (res.members.length === 1 ? res.members[0]!.id : ""));
    forUnit.value = kind === "unit" && homes.value.length > 1 && homes.value.some((h) => h.unitId === id) ? id : "";
    resetLines();
    const c = pendingCharge ? charges.value.find((x) => x.id === pendingCharge) : null;
    pendingCharge = null;
    // Mark Paid on one charge: its remaining, on that charge, not the usual order.
    if (c) {
      lineText[c.id] = (c.remainingCents / 100).toFixed(2);
      linesTouched.value = true;
      amount.value = lineText[c.id]!;
    }
  } catch (e) {
    if (token !== loadToken) return;
    openData.value = null;
    loadError.value = errorOf(e);
  } finally {
    if (token === loadToken) loadingOpen.value = false;
  }
}

function resetLines() {
  for (const k of Object.keys(lineText)) delete lineText[k];
  linesTouched.value = false;
  proposeLines();
}

const amountCents = computed(() => dollarsToCents(amount.value));

/** The apply-order split of the amount, until the recorder edits a line. */
function proposeLines() {
  if (linesTouched.value) return;
  for (const k of Object.keys(lineText)) delete lineText[k];
  const cents = amountCents.value;
  if (!cents || !charges.value.length) return;
  const split = allocatePayment({ amountCents: cents, charges: allocCharges.value, order: openData.value?.applyOrder, operatingFundId: "operating" });
  for (const l of split.lines) if (l.kind === "payment" && l.chargeId) lineText[l.chargeId] = (l.amountCents / 100).toFixed(2);
}
watch(amountCents, proposeLines);
watch(interest, proposeLines);

const lineCentsOf = (id: string) => (lineText[id] ? dollarsToCents(lineText[id]) ?? 0 : 0);
/** A line cleared to 0 (or 0.00) puts nothing there, as an empty one does (4.6). */
const zeroLine = (v: string | undefined) => /^\s*0*(\.0{0,2})?\s*$/.test(v ?? "");
const lineBad = (c: OpenCharge) => !zeroLine(lineText[c.id]) && (dollarsToCents(lineText[c.id]) == null || lineCentsOf(c.id) > c.remainingCents);
const pickedCents = computed(() => charges.value.reduce((t, c) => t + lineCentsOf(c.id), 0));
const creditCents = computed(() => (amountCents.value ? Math.max(0, amountCents.value - pickedCents.value) : 0));
const overpicked = computed(() => !!amountCents.value && pickedCents.value > amountCents.value);
const anyBadLine = computed(() => charges.value.some(lineBad));

function editLine(id: string, v: string | number) {
  lineText[id] = String(v ?? "");
  linesTouched.value = true;
}
function payInFull(c: OpenCharge) {
  editLine(c.id, (c.remainingCents / 100).toFixed(2));
}
function resetSplit() {
  linesTouched.value = false;
  proposeLines();
}

// ── Deposits (behind the receivables schema) ─────────────────────────────────
const openDeposits = ref<DepositRow[]>([]);
const depositsOff = ref(false);
async function loadDeposits() {
  openDeposits.value = [];
  depositsOff.value = false;
  try {
    const res = await $fetch<{ deposits: DepositRow[] }>("/api/org/receivables/deposits", { query: { orgId: props.orgId, status: "open" } });
    openDeposits.value = res.deposits;
    depositId.value = res.deposits[0]?.id ?? "";
  } catch (e) {
    depositsOff.value = depositsUnavailable(e);
    depositId.value = "";
  }
}

// ── Open and close ───────────────────────────────────────────────────────────
watch(
  () => open.value,
  (isOpen) => {
    if (!isOpen) return;
    clientKey.value = crypto.randomUUID();
    error.value = "";
    subject.value = "";
    memberId.value = "";
    forUnit.value = "";
    openData.value = null;
    reference.value = "";
    notes.value = "";
    method.value = "check";
    receivedOn.value = todayKey();
    resetLines();
    const pre = props.prefill;
    amount.value = "";
    loadedFor = "";
    pendingCharge = pre?.chargeId ?? null;
    if (pre?.bankRow || pre?.assign) {
      amount.value = (pre.amount ?? 0).toFixed(2);
      receivedOn.value = pre.receivedOn ?? todayKey();
      method.value = pre.method ?? "check";
      reference.value = pre.reference ?? "";
    } else if (pre?.noticeId) {
      // A notice's payment, not from the bank: what they said they sent, all of it editable.
      if (pre.amount != null) amount.value = pre.amount.toFixed(2);
      if (pre.method) method.value = pre.method;
      reference.value = pre.reference ?? "";
    }
    if (pre?.unidentified) {
      subject.value = UNKNOWN;
    } else if (pre?.memberId) {
      subject.value = `member:${pre.memberId}`;
      void loadOpen("member", pre.memberId);
    } else if (pre?.unitId) {
      subject.value = `unit:${pre.unitId}`;
      void loadOpen("unit", pre.unitId);
    }
    // A bank row's payment gets its own deposit, made by the route; a payment being assigned keeps its own.
    if (pre?.bankRow || pre?.assign) {
      openDeposits.value = [];
      depositsOff.value = false;
      depositId.value = "";
    } else void loadDeposits();
  },
  { immediate: true },
);

watch(subject, (v, old) => {
  if (!v || v === old) return;
  const [kind, ...rest] = v.split(":");
  const id = rest.join(":");
  if (v === UNKNOWN) {
    loadToken++;
    loadedFor = v;
    openData.value = null;
    memberId.value = "";
    forUnit.value = "";
    loadingOpen.value = false;
    loadError.value = "";
    resetLines();
    return;
  }
  if (v === loadedFor) return;
  void loadOpen(kind as "member" | "unit", id);
});

const check = computed(() => validateOfflinePayment({ amount: amount.value, method: method.value, receivedOn: receivedOn.value, reference: reference.value, today: todayKey() }));
const problem = computed(() => {
  if (!memberId.value) return openData.value && members.value.length > 1 ? "Pick which member of the unit this payment is from." : "";
  const c = check.value;
  if (c.ok === false) return amount.value || reference.value.length > 80 ? c.error : "";
  if (anyBadLine.value) return "A line is more than its charge still owes.";
  if (overpicked.value) return "The lines add up to more than the payment.";
  return "";
});
const canSave = computed(
  () => (unknown.value || (!!memberId.value && interestState.value === "ok")) && check.value.ok && !anyBadLine.value && !overpicked.value && !loadingOpen.value,
);

async function save() {
  if (!canSave.value) return;
  await saving.run(async () => {
    error.value = "";
    const lines = charges.value.filter((c) => lineCentsOf(c.id) > 0).map((c) => ({ chargeId: c.id, amount: lineCentsOf(c.id) / 100 }));
    try {
      const row = bankRow.value;
      const assign = assignTo.value;
      const unnamed = unknown.value;
      const url = assign
        ? `/api/org/payments/${encodeURIComponent(assign.id)}/assign`
        : row
          ? `/api/org/bank/transactions/${encodeURIComponent(row.id)}/${unnamed ? "record-unidentified" : "record-payment"}`
          : "/api/org/payments/record";
      const who = unnamed ? {} : { memberId: memberId.value, lines, ...(forUnit.value ? { unit: forUnit.value } : {}) };
      const noticeId = !assign && !unnamed ? (props.prefill?.noticeId ?? null) : null;
      const res = await $fetch<{ credit: number; replayed?: boolean; noticeMatched?: boolean }>(url, {
        method: "POST",
        body: {
          orgId: props.orgId,
          ...who,
          ...(noticeId ? { noticeId } : {}),
          // An assignment keeps the payment's own method and reference.
          ...(assign ? {} : { method: method.value, ...(reference.value.trim() ? { reference: reference.value.trim() } : {}) }),
          // The bank route takes the amount and the day from the row, and makes the deposit.
          ...(locked.value
            ? {}
            : {
                ...(unnamed ? { unidentified: true } : {}),
                amount: (amountCents.value ?? 0) / 100,
                receivedOn: receivedOn.value,
                ...(depositId.value && !depositsOff.value ? { depositId: depositId.value } : {}),
                ...(notes.value.trim() ? { notes: notes.value.trim() } : {}),
              }),
          clientKey: clientKey.value,
        },
      });
      const done = assign ? "Payment assigned" : "Payment recorded";
      toast.success(unnamed ? "Recorded. It is under Needs a name." : res.credit > 0 ? `${done}, ${centsMoney(Math.round(res.credit * 100))} held as credit` : done);
      if (noticeId && res.noticeMatched === false) toast.info("Their notice was already settled, so it was left as it was. The payment is recorded.");
      open.value = false;
      emit("recorded");
    } catch (e) {
      error.value = errorOf(e);
      if ((e as { statusCode?: number })?.statusCode === 409) {
        // Someone else named it first: the list behind the sheet is out of date.
        if (assignTo.value) emit("recorded");
        // What is owed may have moved (interest posted meanwhile): read it again.
        else void loadInterest();
      }
      // A refusal will not change on a retry: the next attempt is a new payment.
      if (((e as { statusCode?: number })?.statusCode ?? 500) < 500) clientKey.value = crypto.randomUUID();
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="assignTo ? 'Assign a payment' : 'Record a payment'" size="lg">
    <form :ref="saving.root" class="space-y-5" novalidate data-testid="record-payment-sheet" @submit.prevent="save">
      <div class="space-y-1.5">
        <Label for="rp-subject">Household or unit</Label>
        <AppCombobox
          id="rp-subject"
          v-model="subject"
          :options="subjectOptions"
          placeholder="Search by name or unit"
          class="w-full"
          data-testid="rp-subject"
        />
        <p v-if="unknown" class="text-xs t-text-muted" data-testid="rp-unknown">It will be split when you name who it is from.</p>
      </div>

      <div v-if="openData && members.length > 1" class="space-y-1.5">
        <Label for="rp-member">Paid by</Label>
        <select id="rp-member" v-model="memberId" class="w-full px-3 py-2 border rounded-md bg-background" data-testid="rp-member" @change="forUnit = ''; resetLines()">
          <option value="" disabled>Pick a member</option>
          <option v-for="m in members" :key="m.id" :value="m.id">{{ m.name }}</option>
        </select>
        <p class="text-xs t-text-muted">A payment names one household member. Charges on the unit billed to someone else need their own payment.</p>
      </div>

      <div v-if="homes.length > 1" class="space-y-1.5">
        <Label for="rp-home">For</Label>
        <select id="rp-home" v-model="forUnit" class="w-full px-3 py-2 border rounded-md bg-background" data-testid="rp-home" @change="resetLines">
          <option value="">All their homes</option>
          <option v-for="h in homes" :key="h.unitId" :value="h.unitId">{{ h.label }}</option>
        </select>
      </div>

      <p v-if="loadError" role="alert" class="text-sm text-destructive">{{ loadError }}</p>

      <div class="grid gap-4 sm:grid-cols-2">
        <div class="space-y-1.5">
          <Label for="rp-amount">Amount</Label>
          <div class="flex items-center gap-1.5">
            <span class="t-text-muted">$</span>
            <AppInput id="rp-amount" v-model="amount" :readonly="locked" inputmode="decimal" placeholder="0.00" class="flex-1" data-testid="rp-amount" />
          </div>
        </div>
        <div class="space-y-1.5">
          <Label for="rp-method">How it was paid</Label>
          <select id="rp-method" v-model="method" :disabled="!!assignTo" class="w-full px-3 py-2 border rounded-md bg-background" data-testid="rp-method">
            <option v-for="m in OFFLINE_METHODS" :key="m" :value="m">{{ METHOD_LABELS[m] }}</option>
          </select>
        </div>
        <div class="space-y-1.5">
          <Label for="rp-reference">Check or confirmation number</Label>
          <AppInput id="rp-reference" v-model="reference" :readonly="!!assignTo" maxlength="80" placeholder="Optional" data-testid="rp-reference" />
        </div>
        <div class="space-y-1.5">
          <Label for="rp-received">Date received</Label>
          <DateInput id="rp-received" v-model="receivedOn" :max="todayKey()" :disabled="locked" />
        </div>
      </div>

      <section v-if="memberId" class="space-y-2" aria-labelledby="rp-lines-title">
        <div class="flex items-center justify-between gap-2">
          <h3 id="rp-lines-title" class="type-card t-text">Where it goes</h3>
          <AppButton v-if="linesTouched" type="button" variant="ghost" size="sm" @click="resetSplit">Use the usual order</AppButton>
        </div>
        <p v-if="interestState === 'loading'" class="text-sm t-text-muted" aria-live="polite">Working out the interest…</p>
        <p v-else-if="interestState === 'failed'" role="alert" class="flex items-center justify-between gap-2 text-sm text-destructive" data-testid="rp-interest-failed">
          <span>The interest could not be worked out.</span>
          <AppButton type="button" variant="outline" size="sm" @click="loadInterest">Try Again</AppButton>
        </p>
        <p v-if="order === 'interest_first' && charges.length" class="text-xs t-text-muted" data-testid="rp-order">
          Applied to interest, then late fees, then collection costs, then assessments.
        </p>
        <p v-if="!charges.length" class="text-sm t-text-muted" data-testid="rp-no-charges">
          Nothing is owed by this household. The whole payment is held as credit toward future charges.
        </p>
        <ul v-else class="divide-y rounded-xl border" data-testid="rp-lines">
          <li v-for="c in charges" :key="c.id" class="flex items-center gap-3 p-3">
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium t-text">
                {{ c.title || "Charge" }}
                <span v-if="c.source === 'quickbooks'" class="ml-1 rounded-md px-2 py-0.5 text-xs font-medium t-bg-subtle t-text-muted" data-testid="from-quickbooks">From QuickBooks</span>
              </p>
              <p class="text-xs t-text-muted tabular-nums">
                <template v-if="homes.length > 1 && c.unitNumber">Unit {{ c.unitNumber }} · </template>Due {{ fdate(c.dueDate) }} · owes {{ centsMoney(c.remainingCents) }}<template v-if="multipleFunds"> · {{ c.fundName }}</template>
              </p>
            </div>
            <div class="w-32 shrink-0">
              <div class="flex items-center gap-1">
                <span class="t-text-muted">$</span>
                <AppInput
                  :model-value="lineText[c.id] ?? ''"
                  inputmode="decimal"
                  placeholder="0.00"
                  :aria-label="`Amount toward ${c.title || 'charge'}`"
                  :aria-invalid="lineBad(c)"
                  class="flex-1 text-right tabular-nums"
                  @update:model-value="editLine(c.id, $event)"
                />
              </div>
              <div v-if="lineCentsOf(c.id) !== c.remainingCents" class="mt-1 flex justify-end">
                <ActionButton link class="text-xs" @click="payInFull(c)">Pay in Full</ActionButton>
              </div>
            </div>
          </li>
        </ul>
        <p v-if="fundParts.length > 1" class="text-sm t-text-muted tabular-nums" data-testid="rp-fund-parts">
          <template v-for="(f, i) in fundParts" :key="f.name"><template v-if="i"> · </template>{{ f.name }} {{ centsMoney(f.cents) }}</template>
        </p>
        <GuideHint id="split-funds" v-if="fundParts.length > 1" />
        <p class="flex flex-wrap items-center justify-between gap-2 text-sm tabular-nums" data-testid="rp-credit">
          <span class="t-text-muted">
            <template v-if="creditHeld > 0">Already holds {{ centsMoney(creditHeld) }} in credit.</template>
          </span>
          <span :class="creditCents > 0 ? 't-text font-medium' : 't-text-muted'">
            {{ creditCents > 0 ? `${centsMoney(creditCents)} left over, held as credit` : "Nothing left over" }}
          </span>
        </p>
      </section>

      <p v-if="prefill?.noticeId && prefill.noticeWords && !unknown" class="text-sm t-text-muted" data-testid="rp-notice">
        Settles their notice: {{ prefill.noticeWords }}.
      </p>
      <p v-if="assignTo" class="text-xs t-text-muted" data-testid="rp-assigning">
        The amount and date are the payment's. It keeps its deposit, and its lines are dated the day it was received.
      </p>
      <p v-else-if="bankRow" class="text-xs t-text-muted" data-testid="rp-from-bank">
        The amount and date are the bank row's. It is recorded as its own deposit and matched to the row.
      </p>
      <div v-else-if="!depositsOff && openDeposits.length" class="space-y-1.5">
        <Label for="rp-deposit">Deposit</Label>
        <select id="rp-deposit" v-model="depositId" class="w-full px-3 py-2 border rounded-md bg-background" data-testid="rp-deposit">
          <option value="">Not in a deposit yet</option>
          <option v-for="d in openDeposits" :key="d.id" :value="d.id">
            {{ d.reference ? `Slip ${d.reference}` : "Open deposit" }} · {{ d.count }} {{ d.count === 1 ? "payment" : "payments" }} · {{ centsMoney(Math.round(d.total * 100)) }}
          </option>
        </select>
      </div>
      <p v-else-if="depositsOff" class="text-xs t-text-muted" data-testid="rp-deposits-off">
        Deposits are not set up in this community yet. The payment is recorded without one.
      </p>

      <div v-if="!locked" class="space-y-1.5">
        <Label for="rp-notes">Notes</Label>
        <AppTextarea id="rp-notes" v-model="notes" rows="2" maxlength="1000" placeholder="Optional. Only the board sees this." />
      </div>

      <p v-if="problem" class="text-sm text-destructive" data-testid="rp-problem">{{ problem }}</p>
      <p v-if="error" role="alert" class="text-sm text-destructive" data-testid="rp-error">{{ error }}</p>

      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" class="rounded-md" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" class="rounded-md" :saving="saving.is()" :disabled="!canSave" data-testid="rp-save">
          {{ assignTo ? "Assign Payment" : "Record Payment" }}
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
