<!--
  Summary — the year's figures on Past Years › Summary (docs/spec-past-books.md §7.1, §7.2): each
  account month by month with its proof, then money in and out by fund and
  category, what is not yet labelled, and what each fund should hold (§7.4)
  with where its money sits. Every total opens its rows.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsMoney, errorOf } from "~/components/Bank/bank";
import { monthName, type Figure } from "#core/shared/bank/past-summary";
import { inAndOut, type OpenFigure, type ReportAnswer } from "./past-years";

const props = defineProps<{ report: ReportAnswer; orgId: string; /** The report read again; the editor waits for it. */ reread: () => Promise<unknown> }>();
const emit = defineEmits<{ open: [OpenFigure] }>();

const open = (v: OpenFigure) => emit("open", v);
/** What is in and what is out, where a figure holds both. */
function bothWays(f: Figure): string {
  const sum = (way: number) => f.rows.reduce((s, r) => s + Math.max(0, r.cents * way), 0) / 100;
  return sum(1) && sum(-1) ? inAndOut(sum(1), sum(-1)) : "";
}
const PROOF = {
  adds_up: { tone: "good", label: "Adds up" },
  not_proved: { tone: "neutral", label: "Not proved" },
  does_not_add_up: { tone: "bad", label: "Does not add up" },
} as const;
// ── Fund figures (§7.4) ─────────────────────────────────────────────────────

const figures = computed(() => props.report.fundFigures);
const accountLabel = (id: string) => props.report.accounts.find((a) => a.accountId === id)?.label ?? "Another account";
const OPENING_FROM = { typed: "typed, not from statements", carried: `carried from ${props.report.year - 1}`, none: "not typed" } as const;
const where = (f: ReportAnswer["fundFigures"]["funds"][number]): string => {
  if (f.fundId === figures.value.operatingFundId) return f.heldCents == null ? "" : `Its accounts held ${centsMoney(f.heldCents)} at the year's end, other funds' money included.`;
  if (!f.elsewhereCents) return "Its own accounts hold it.";
  if (f.heldBy.length) {
    const by = f.heldBy.length === 1 ? accountLabel(f.heldBy[0]!) : "Your Operating accounts";
    return `${by} ${f.heldBy.length === 1 ? "holds" : "hold"} ${centsMoney(f.elsewhereCents)} that belongs to ${f.name}.`;
  }
  return `${centsMoney(f.elsewhereCents)} of it sits in another fund's account.`;
};
const canType = computed(() => props.report.canEditRecords && !props.report.closed);
const typing = ref<Record<string, string> | null>(null);
const typingError = ref("");
const saving = useSaving();
function startTyping() {
  typingError.value = "";
  typing.value = Object.fromEntries(figures.value.funds.map((f) => [f.fundId, props.report.openingFundsTyped?.[f.fundId] != null ? (props.report.openingFundsTyped[f.fundId]! / 100).toFixed(2) : ""]));
}
async function saveFunds() {
  const typed = typing.value;
  if (!typed) return;
  await saving.run(async () => {
    typingError.value = "";
    try {
      const openingFunds = Object.fromEntries(Object.entries(typed).map(([k, v]) => [k, Number(v.replace(/[$,\s]/g, "") || 0)]));
      await $fetch(`/api/org/past-books/years/${props.report.year}`, { method: "PUT", body: { orgId: props.orgId, openingFunds } });
      toast.success("First-day balances saved");
      await props.reread();
      typing.value = null;
    } catch (e) {
      typingError.value = errorOf(e);
    }
  });
}

const groups = (r: ReportAnswer): Array<{ title: string; lines: ReportAnswer["in"]; total: Figure }> => [
  { title: "Money in", lines: r.in, total: r.totalIn },
  { title: "Money out", lines: r.out, total: r.totalOut },
];
</script>

<template>
  <div class="space-y-4">
    <p class="text-sm t-text" data-testid="summary-facts">
      Opened at <strong class="tabular-nums"><template v-if="report.openingCents == null">—</template><BankBalanceAmount v-else :amount="report.openingCents / 100" /></strong>, took in <PastBooksAmount :figure="report.totalIn" title="Money in" @open="open" />, paid out
      <PastBooksAmount :figure="report.totalOut" title="Money out" unsigned @open="open" />, closed at <strong class="tabular-nums" data-testid="year-closing"><template v-if="report.closingCents == null">—</template><BankBalanceAmount v-else :amount="report.closingCents / 100" /></strong>.
      <template v-if="report.loans">Loan money received and principal repaid are listed apart, not in money in or out. The Money in and Money out lists of rows do include loan rows.</template>
    </p>

    <section v-for="a in report.accounts" :key="a.accountId" class="ios-card p-4 space-y-2" data-testid="summary-account">
      <h3 class="type-card t-text">{{ a.label }}</h3>
      <p v-if="a.openingCheck" class="text-sm" :class="a.openingCheck.matches ? 't-text-muted' : 'text-warning'" data-testid="opening-check">
        <template v-if="a.openingCheck.matches">Matches your opening statement.</template>
        <template v-else>
          Your opening says {{ centsMoney(a.openingCheck.openingSaysCents) }}; the statements end at {{ centsMoney(a.openingCheck.statementsCents) }} ({{
            centsMoney(a.openingCheck.statementsCents - a.openingCheck.openingSaysCents)
          }}).
        </template>
      </p>
      <div class="overflow-x-auto">
        <table class="w-full text-sm tabular-nums">
          <thead>
            <tr class="type-micro t-text-muted text-right">
              <th class="py-1 text-left">Month</th>
              <th class="py-1 pl-3">Opening</th>
              <th class="py-1 pl-3">In</th>
              <th class="py-1 pl-3">Out</th>
              <th class="py-1 pl-3">Closing</th>
              <th class="py-1 pl-3 text-left">Statement</th>
            </tr>
          </thead>
          <tbody class="divide-y">
            <tr v-for="m in a.months" :key="m.month" class="text-right" data-testid="month-row">
              <td class="py-1 text-left whitespace-nowrap">{{ monthName(m.month) }}</td>
              <td class="py-1 pl-3"><template v-if="m.openingCents == null">—</template><BankBalanceAmount v-else :amount="m.openingCents / 100" /></td>
              <td class="py-1 pl-3"><PastBooksAmount :figure="m.in" :title="`${a.label}, ${monthName(m.month)}, in`" @open="open" /></td>
              <td class="py-1 pl-3"><PastBooksAmount :figure="m.out" :title="`${a.label}, ${monthName(m.month)}, out`" @open="open" /></td>
              <td class="py-1 pl-3"><template v-if="m.closingCents == null">—</template><BankBalanceAmount v-else :amount="m.closingCents / 100" /></td>
              <td class="py-1 pl-3 text-left"><AppStatusDot :tone="PROOF[m.proof].tone" :label="PROOF[m.proof].label" /></td>
            </tr>
            <tr class="text-right font-medium" data-testid="year-row">
              <td class="py-1 text-left">{{ report.year }}</td>
              <td class="py-1 pl-3"><template v-if="a.openingCents == null">—</template><BankBalanceAmount v-else :amount="a.openingCents / 100" /></td>
              <td class="py-1 pl-3"><PastBooksAmount :figure="a.in" :title="`${a.label}, ${report.year}, in`" @open="open" /></td>
              <td class="py-1 pl-3"><PastBooksAmount :figure="a.out" :title="`${a.label}, ${report.year}, out`" @open="open" /></td>
              <td class="py-1 pl-3" data-testid="account-closing"><template v-if="a.closingCents == null">—</template><BankBalanceAmount v-else :amount="a.closingCents / 100" /></td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-for="g in groups(report)" :key="g.title" class="ios-card p-4 space-y-2">
      <h3 class="type-card t-text">{{ g.title }}</h3>
      <p v-if="!g.lines.length" class="text-sm t-text-muted">Nothing labelled.</p>
      <ul v-else class="divide-y">
        <li v-for="l in g.lines" :key="`${l.fundId}:${l.key}`" class="flex items-center justify-between gap-3 py-1 text-sm" data-testid="category-line">
          <span class="t-text">{{ l.label }}<span v-if="l.fund" class="t-text-muted"> · {{ l.fund }}</span></span>
          <PastBooksAmount :figure="l" :title="l.fund ? `${l.label}, ${l.fund}` : l.label" @open="open" />
        </li>
      </ul>
    </section>

    <section v-if="report.loans" class="ios-card p-4 space-y-2" data-testid="summary-loans">
      <h3 class="type-card t-text">Loans</h3>
      <ul class="divide-y">
        <li v-for="l in report.loans" :key="`${l.fundId}:${l.key}`" class="flex items-center justify-between gap-3 py-1 text-sm" data-testid="loan-line">
          <span class="t-text">{{ l.label }}<span v-if="l.fund" class="t-text-muted"> · {{ l.fund }}</span></span>
          <PastBooksAmount :figure="l" :title="l.fund ? `${l.label}, ${l.fund}` : l.label" @open="open" />
        </li>
      </ul>
    </section>

    <section v-if="figures.funds.length" class="ios-card p-4 space-y-3" data-testid="fund-figures">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="type-card t-text">What each fund should hold</h3>
        <AppButton v-if="canType && !typing" size="sm" variant="ghost" data-testid="edit-opening-funds" @click="startTyping">Type First-Day Balances</AppButton>
      </div>
      <form v-if="typing" :ref="saving.root" class="space-y-2" data-testid="opening-funds-editor" @submit.prevent="saveFunds">
        <p class="text-sm t-text-muted">What each fund held on the first day of {{ report.year }}, as the board knows it. It is marked typed, not from statements.</p>
        <div v-for="f in figures.funds" :key="f.fundId" class="flex items-center justify-between gap-3">
          <Label :for="`of-${f.fundId}`">{{ f.name }}</Label>
          <AppInput :id="`of-${f.fundId}`" v-model="typing[f.fundId]" inputmode="decimal" class="w-36" placeholder="0.00" />
        </div>
        <p v-if="typingError" class="text-sm text-destructive" role="alert">{{ typingError }}</p>
        <div class="flex gap-2">
          <AppButton type="submit" size="sm" :saving="saving.is()">Save Balances</AppButton>
          <AppButton type="button" size="sm" variant="ghost" @click="typing = null">Cancel</AppButton>
        </div>
      </form>
      <div v-for="f in figures.funds" :key="f.fundId" class="space-y-1" data-testid="fund-figure">
        <p class="text-sm t-text">
          <strong>{{ f.name }}</strong> should hold <strong class="tabular-nums" data-testid="fund-should-hold"><BankBalanceAmount :amount="f.shouldHoldCents / 100" /></strong> at the end of {{ report.year }}.
          <span class="t-text-muted">{{ where(f) }}</span>
        </p>
        <dl class="grid grid-cols-[1fr_auto] gap-x-4 text-sm tabular-nums max-w-md">
          <dt class="t-text-muted">On the first day <span class="type-meta">({{ OPENING_FROM[f.openingFrom] }})</span></dt>
          <dd class="text-right"><BankBalanceAmount :amount="f.openingCents / 100" /></dd>
          <dt class="t-text-muted">Collected for it</dt>
          <dd class="text-right"><PastBooksAmount :figure="f.collected" :title="`${f.name}, collected`" @open="open" /></dd>
          <template v-if="f.otherIncome.rows.length">
            <dt class="t-text-muted">Other income</dt>
            <dd class="text-right"><PastBooksAmount :figure="f.otherIncome" :title="`${f.name}, other income`" @open="open" /></dd>
          </template>
          <dt class="t-text-muted">Spent from it</dt>
          <dd class="text-right"><PastBooksAmount :figure="f.spent" :title="`${f.name}, spent`" @open="open" /></dd>
          <dt class="t-text-muted">Moved</dt>
          <dd class="text-right"><PastBooksAmount :figure="f.moved" :title="`${f.name}, moved`" @open="open" /></dd>
          <template v-if="f.loan">
            <dt class="t-text-muted">Loan money, less principal repaid</dt>
            <dd class="text-right"><PastBooksAmount :figure="f.loan" :title="`${f.name}, loan money less principal repaid`" @open="open" /></dd>
          </template>
        </dl>
      </div>
      <p v-if="figures.notSplit.rows.length" class="text-sm text-warning" data-testid="not-split">
        Owner payments not split by fund: <PastBooksAmount :figure="figures.notSplit" title="Owner payments not split by fund" @open="open" />. Select them on Rows and use Split by Fund.
      </p>
    </section>

    <section v-if="report.notLabelled.length" class="ios-card p-4 space-y-2" data-testid="not-labelled">
      <h3 class="type-card t-text">Not yet labelled</h3>
      <ul class="divide-y">
        <li v-for="n in report.notLabelled" :key="n.accountId ?? ''" class="flex items-center justify-between gap-3 py-1 text-sm">
          <span class="t-text">{{ n.label }}<span v-if="bothWays(n)" class="block type-meta t-text-muted tabular-nums" data-testid="not-labelled-ways">{{ bothWays(n) }}; the figure is the difference</span></span>
          <PastBooksAmount :figure="n" :title="`Not yet labelled, ${n.label}`" @open="open" />
        </li>
      </ul>
    </section>
  </div>
</template>
