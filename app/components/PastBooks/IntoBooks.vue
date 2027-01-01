<!--
  IntoBooks — what a past year carries into the books (docs/spec-past-books.md
  §9, §14.1, package PB.7), on Summary twice over. Under the year's figures
  (`part="funds"`): what each fund starts with, and Ask for an Adjustment. Under
  Homes (`part="homes"`): what each home owes on the first day, with Bring
  Forward Balances and Post Paid-Ahead Credits, each one list to the board. The
  two cards share one read (`books`). Every ask opens a sheet; nothing moves
  until the board approves, through the opening record's approvals (4.11).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsMoney, errorOf, fdate } from "~/components/Bank/bank";
import type { AdjustmentProposal } from "#core/shared/bank/into-books";
import { BROUGHT_FORWARD_WORDS, PAID_AHEAD_WORDS, askable, type IntoBooksAnswer } from "./past-years";
import type { useIntoBooks } from "./use-into-books";

const props = defineProps<{ orgId: string; year: number; part: "funds" | "homes"; /** Read once for both cards, by whoever draws them. */ books: ReturnType<typeof useIntoBooks> }>();
const emit = defineEmits<{ asked: [] }>();
const { buildOrgPath } = useOrgNavigation();
const { confirm } = useConfirm();

const load = () => props.books.load();

const a = computed(() => props.books.answer);
const waitingLists = computed(() => (a.value?.lists ?? []).filter((l) => l.status === "proposed"));
const bringing = computed(() => askable(a.value?.broughtForward ?? []));
const crediting = computed(() => askable(a.value?.paidAhead ?? []));

// ── The sheet ───────────────────────────────────────────────────────────────

type Sheet = { kind: "fund"; fund: AdjustmentProposal } | { kind: "brought_forward" } | { kind: "paid_ahead" };
const sheet = ref<Sheet | null>(null);
const sheetOpen = computed({ get: () => !!sheet.value, set: (v) => !v && (sheet.value = null) });
const amount = ref("");
const hold = ref(true);
const saving = useSaving();
/** Each waiting list's Withdraw. */
const withdrawing = useSaving({ rows: true });
const error = ref("");
const clientKey = ref("");

function openSheet(s: Sheet) {
  sheet.value = s;
  clientKey.value = crypto.randomUUID();
  amount.value = s.kind === "fund" ? (s.fund.proposedCents / 100).toFixed(2) : "";
  hold.value = true;
  error.value = "";
}

const amountCents = computed(() => {
  const n = Number(amount.value.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
});

const sheetTitle = computed(() =>
  sheet.value?.kind === "fund" ? "Ask for an Adjustment" : sheet.value?.kind === "brought_forward" ? "Bring Forward Balances" : "Post Paid-Ahead Credits",
);

async function send() {
  const s = sheet.value;
  if (!s) return;
  await saving.run(async () => {
    error.value = "";
    try {
      const base = `/api/org/past-books/years/${props.year}`;
      if (s.kind === "fund") {
        if (!amountCents.value) throw new Error("Enter the amount.");
        await $fetch(`${base}/adjustments`, { method: "POST", body: { orgId: props.orgId, clientKey: clientKey.value, fundId: s.fund.fundId, amount: amountCents.value / 100 } });
      } else if (s.kind === "brought_forward") {
        await $fetch(`${base}/brought-forward`, { method: "POST", body: { orgId: props.orgId, clientKey: clientKey.value } });
      } else {
        await $fetch(`${base}/paid-ahead`, { method: "POST", body: { orgId: props.orgId, clientKey: clientKey.value, hold: hold.value } });
      }
      toast.success("Sent to the board");
      sheet.value = null;
      emit("asked");
      await load();
    } catch (e) {
      error.value = errorOf(e);
      if (((e as { statusCode?: number })?.statusCode ?? 500) < 500) clientKey.value = crypto.randomUUID();
    }
  });
}

async function withdraw(approvalId: string, words: string) {
  if (!(await confirm({ title: `Withdraw ${words}?`, body: "The board will not be asked. You can send it again.", confirmLabel: "Withdraw" }))) return;
  await withdrawing.run(approvalId, async () => {
    try {
      await $fetch(`/api/org/money/opening/paid-ahead/${approvalId}/withdraw`, { method: "POST", body: { orgId: props.orgId } });
      toast.success("Withdrawn");
      await load();
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}

const FUND_STATE: Record<AdjustmentProposal["state"], string> = {
  ask: "",
  matches: "Opens at what the statements say it should hold.",
  capped: "",
  waiting: "An adjustment to this fund is waiting for the board.",
  closed_fund: "This fund is closed.",
};
/** Why a fund that does not match has nothing to ask for. */
const stateWords = (f: AdjustmentProposal) =>
  f.state !== "capped" ? FUND_STATE[f.state]
  : f.cappedBy === "fund" ? "These do not match. A fund cannot open below $0.00, so there is nothing to move out of it."
  : "These do not match. Nothing is left under review to move into it; the difference needs a statement correction.";
const askWords = (f: AdjustmentProposal) =>
  f.proposedCents >= 0 ? `Move ${centsMoney(f.proposedCents)} from the opening under review into ${f.name}` : `Move ${centsMoney(-f.proposedCents)} from ${f.name} back to the opening under review`;
/** "Operating $1,200.00 · Special assessment $800.00". */
const fundsWords = (funds: ReadonlyArray<{ name: string; cents: number }>) => funds.map((f) => `${f.name} ${centsMoney(f.cents)}`).join(" · ");
const listWords = (l: IntoBooksAnswer["lists"][number]) =>
  `${l.batch === "paid_ahead" ? "Paid-ahead credits" : "Balances brought forward"} for ${l.count} ${l.count === 1 ? "home" : "homes"}, ${centsMoney(l.cents)}`;
</script>

<template>
  <section class="ios-card p-4 space-y-3" :data-testid="`into-books-${part}`">
    <div>
      <h3 class="type-card t-text">Into the books</h3>
      <p class="text-sm t-text-muted" data-testid="into-books-which">{{ part === "funds" ? "What each fund starts with." : "What each home owes on the first day." }}</p>
    </div>
    <p v-if="books.failed" class="text-sm text-destructive" role="alert">{{ books.failed }} <AppButton variant="link" size="sm" class="h-auto p-0" @click="load">Try Again</AppButton></p>
    <div v-else-if="!a" class="py-4 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading" /></div>
    <template v-else>
      <p v-if="!a.isLastYear && a.lastYear" class="text-sm t-text-muted" data-testid="not-last-year">Only {{ a.lastYear }}, the year before your books start, goes into the books.</p>
      <p v-else-if="!a.booksOpen" class="text-sm t-text-muted" data-testid="books-not-open">
        Open the books first: adjustments go to the board once the start date and opening cash are set.
        <NuxtLink :to="buildOrgPath('/admin/payments/opening')" class="underline">Open the Opening Record</NuxtLink>
      </p>

      <!-- Funds (§7.4) -->
      <template v-if="part === 'funds' && a.adjustments">
        <p class="text-sm t-text-muted">Under review now: {{ centsMoney(a.adjustments.availableCents) }} can still move into a fund.</p>
        <ul class="divide-y">
          <li v-for="f in a.adjustments.funds" :key="f.fundId" class="py-2 space-y-1" data-testid="fund-proposal">
            <p class="text-sm t-text">
              <strong>{{ f.name }}</strong> opens at <span class="tabular-nums">{{ centsMoney(f.openingNowCents) }}</span>; the statements say it should hold
              <span class="tabular-nums">{{ centsMoney(f.shouldHoldCents) }}</span>.
            </p>
            <p v-if="f.state === 'ask'" class="text-sm t-text-muted">
              {{ askWords(f) }}.<template v-if="f.cappedBy === 'line'"> Only that much is under review; the rest needs a statement correction.</template
              ><template v-else-if="f.cappedBy === 'fund'"> It cannot open below $0.00.</template>
            </p>
            <p v-else class="text-sm t-text-muted" data-testid="fund-state">{{ stateWords(f) }}</p>
            <p v-for="p in f.posted" :key="p.id" class="type-meta t-text-muted">Posted {{ p.postedAt ? fdate(p.postedAt) : "" }}: {{ centsMoney(p.cents) }}</p>
            <AppButton v-if="a.canAsk && f.state === 'ask'" size="sm" variant="outline" data-testid="ask-adjustment" @click="openSheet({ kind: 'fund', fund: f })">Ask for an Adjustment</AppButton>
          </li>
        </ul>
        <p class="type-meta t-text-muted">A bank transfer to give a fund its own account is the board's to make; it is never an adjustment.</p>
      </template>

      <!-- Homes (§9) -->
      <template v-if="part === 'homes' && a.isLastYear">
        <ul v-if="waitingLists.length" class="space-y-1" data-testid="waiting-lists">
          <li v-for="l in waitingLists" :key="l.approvalId" class="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span class="t-text"><AppStatusDot tone="info" label="Waiting for the board" /> {{ listWords(l) }}</span>
            <AppButton v-if="l.mine && a.canAsk" size="sm" variant="ghost" :saving="withdrawing.is(l.approvalId)" saving-label="Withdrawing…" @click="withdraw(l.approvalId, listWords(l))">Withdraw</AppButton>
          </li>
        </ul>

        <div class="space-y-2" data-testid="brought-forward">
          <h4 class="type-body font-medium t-text">Balances owed at the start</h4>
          <p v-if="!a.broughtForward.length" class="text-sm t-text-muted">No home owed anything at the end of {{ a.year }}<template v-if="!a.adjustments"> that the past rates show</template>.</p>
          <ul v-else class="divide-y">
            <li v-for="p in a.broughtForward" :key="p.unitId" class="flex items-center justify-between gap-3 py-1 min-h-11 text-sm" data-testid="brought-forward-home">
              <span class="t-text">{{ p.label }}<span v-if="p.household" class="t-text-muted"> · {{ p.household }}</span>
                <span class="block type-meta t-text-muted">{{ BROUGHT_FORWARD_WORDS[p.state] }}<template v-if="p.alreadyCents"> · {{ centsMoney(p.alreadyCents) }} already</template></span>
                <span v-if="p.state === 'ask' && p.funds.length > 1" class="block type-meta t-text-muted" data-testid="brought-forward-funds">{{ fundsWords(p.funds) }}</span>
                <span v-if="p.state === 'ask' && p.fallbackWords" class="block type-meta t-text-muted" data-testid="brought-forward-fallback">{{ p.fallbackWords }}</span>
              </span>
              <span class="tabular-nums">{{ centsMoney(p.state === "ask" ? p.proposedCents : p.owedCents) }}</span>
            </li>
          </ul>
          <AppButton v-if="a.canAsk && bringing.list.length" size="sm" data-testid="bring-forward" @click="openSheet({ kind: 'brought_forward' })">Bring Forward Balances</AppButton>
        </div>

        <div class="space-y-2" data-testid="paid-ahead">
          <h4 class="type-body font-medium t-text">Paid ahead for after the start</h4>
          <p v-if="!a.paidAhead.length" class="text-sm t-text-muted">No payment is labelled Paid ahead.</p>
          <ul v-else class="divide-y">
            <li v-for="p in a.paidAhead" :key="p.unitId" class="flex items-center justify-between gap-3 py-1 min-h-11 text-sm" data-testid="paid-ahead-home">
              <span class="t-text">{{ p.label }}<span v-if="p.household" class="t-text-muted"> · {{ p.household }}</span>
                <span class="block type-meta t-text-muted">{{ p.state === "ask" ? PAID_AHEAD_WORDS.ask : p.creditedWords ?? PAID_AHEAD_WORDS[p.state] }}<template v-if="p.state === 'ask' && p.creditedCents"> · {{ centsMoney(p.creditedCents) }} credited already</template><template v-if="p.state === 'less_than_credited'"> · {{ PAID_AHEAD_WORDS.less_than_credited }}</template></span>
              </span>
              <span class="tabular-nums">{{ centsMoney(p.state === "ask" ? p.proposedCents : p.worksheetCents) }}</span>
            </li>
          </ul>
          <AppButton v-if="a.canAsk && crediting.list.length" size="sm" data-testid="post-paid-ahead" @click="openSheet({ kind: 'paid_ahead' })">Post Paid-Ahead Credits</AppButton>
        </div>
      </template>
    </template>

    <AppBottomSheet v-model:open="sheetOpen" :title="sheetTitle" size="md">
      <form v-if="sheet" :ref="saving.root" class="space-y-4" novalidate data-testid="into-books-sheet" @submit.prevent="send">
        <template v-if="sheet.kind === 'fund'">
          <p class="text-sm t-text">{{ askWords(sheet.fund) }}, dated your start, {{ a?.startDate ? fdate(a.startDate) : "" }}.</p>
          <div class="space-y-1.5">
            <Label for="ib-amount">Amount (negative moves money back to the line)</Label>
            <div class="flex items-center gap-1.5"><span class="t-text-muted">$</span><AppInput id="ib-amount" v-model="amount" inputmode="decimal" data-testid="ib-amount" /></div>
          </div>
          <p class="type-meta t-text-muted">Reason: "From bank statements, {{ year }}". The year summary is attached as a PDF, and the figures are kept with the adjustment as they stand now.</p>
        </template>
        <template v-else-if="sheet.kind === 'brought_forward'">
          <p class="text-sm t-text">{{ bringing.list.length }} {{ bringing.list.length === 1 ? "home" : "homes" }}, {{ centsMoney(bringing.cents) }}, as one list for the board.</p>
          <p class="type-meta t-text-muted">Each posts as "Balance brought forward", due the day it posts, and its owner is told. It never earns a back-dated late fee.</p>
        </template>
        <template v-else>
          <p class="text-sm t-text">{{ crediting.list.length }} {{ crediting.list.length === 1 ? "home" : "homes" }}, {{ centsMoney(crediting.cents) }}, as one list for the board.</p>
          <p class="type-meta t-text-muted">Only what is not credited already. Each posts as a credit, applied to the home's first bills.</p>
          <div class="flex items-center justify-between gap-3">
            <Label for="ib-hold">Hold new-bill notices for these homes until their credit posts</Label>
            <AppSwitch id="ib-hold" v-model="hold" />
          </div>
        </template>
        <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="outline" @click="sheet = null">Cancel</AppButton>
          <AppButton type="submit" :saving="saving.is()" saving-label="Sending…" data-testid="ib-send">Ask the Board</AppButton>
        </div>
      </form>
    </AppBottomSheet>
  </section>
</template>
