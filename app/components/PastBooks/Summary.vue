<!--
  Summary — Past Years › Summary (docs/spec-past-books.md §7.1, §7.2): each
  account month by month with its proof, then money in and out by fund and
  category, and what is not yet labelled. Every total opens its rows.
-->
<script setup lang="ts">
import { centsMoney } from "~/components/Bank/bank";
import { monthName, type Figure } from "#core/shared/bank/past-summary";
import type { OpenFigure, ReportAnswer } from "./past-years";

defineProps<{ report: ReportAnswer }>();
const emit = defineEmits<{ open: [OpenFigure] }>();

const open = (v: OpenFigure) => emit("open", v);
const balance = (c: number | null) => (c == null ? "—" : centsMoney(c));
const PROOF = {
  adds_up: { tone: "good", label: "Adds up" },
  not_proved: { tone: "neutral", label: "Not proved" },
  does_not_add_up: { tone: "bad", label: "Does not add up" },
} as const;
const groups = (r: ReportAnswer): Array<{ title: string; lines: ReportAnswer["in"]; total: Figure }> => [
  { title: "Money in", lines: r.in, total: r.totalIn },
  { title: "Money out", lines: r.out, total: r.totalOut },
];
</script>

<template>
  <div class="space-y-4">
    <p class="text-sm t-text" data-testid="summary-facts">
      Opened at <strong class="tabular-nums">{{ balance(report.openingCents) }}</strong>, took in <PastBooksAmount :figure="report.totalIn" title="Money in" @open="open" />, paid out
      <PastBooksAmount :figure="report.totalOut" title="Money out" @open="open" />, closed at <strong class="tabular-nums" data-testid="year-closing">{{ balance(report.closingCents) }}</strong>.
    </p>

    <section v-for="a in report.accounts" :key="a.accountId" class="ios-card p-4 space-y-2" data-testid="summary-account">
      <h2 class="type-card t-text">{{ a.label }}</h2>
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
              <td class="py-1 pl-3">{{ balance(m.openingCents) }}</td>
              <td class="py-1 pl-3"><PastBooksAmount :figure="m.in" :title="`${a.label}, ${monthName(m.month)}, in`" @open="open" /></td>
              <td class="py-1 pl-3"><PastBooksAmount :figure="m.out" :title="`${a.label}, ${monthName(m.month)}, out`" @open="open" /></td>
              <td class="py-1 pl-3">{{ balance(m.closingCents) }}</td>
              <td class="py-1 pl-3 text-left"><AppStatusDot :tone="PROOF[m.proof].tone" :label="PROOF[m.proof].label" /></td>
            </tr>
            <tr class="text-right font-medium" data-testid="year-row">
              <td class="py-1 text-left">{{ report.year }}</td>
              <td class="py-1 pl-3">{{ balance(a.openingCents) }}</td>
              <td class="py-1 pl-3"><PastBooksAmount :figure="a.in" :title="`${a.label}, ${report.year}, in`" @open="open" /></td>
              <td class="py-1 pl-3"><PastBooksAmount :figure="a.out" :title="`${a.label}, ${report.year}, out`" @open="open" /></td>
              <td class="py-1 pl-3" data-testid="account-closing">{{ balance(a.closingCents) }}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-for="g in groups(report)" :key="g.title" class="ios-card p-4 space-y-2">
      <h2 class="type-card t-text">{{ g.title }}</h2>
      <p v-if="!g.lines.length" class="text-sm t-text-muted">Nothing labelled.</p>
      <ul v-else class="divide-y">
        <li v-for="l in g.lines" :key="`${l.fundId}:${l.key}`" class="flex items-center justify-between gap-3 py-1 text-sm" data-testid="category-line">
          <span class="t-text">{{ l.label }}<span v-if="l.fund" class="t-text-muted"> · {{ l.fund }}</span></span>
          <PastBooksAmount :figure="l" :title="l.fund ? `${l.label}, ${l.fund}` : l.label" @open="open" />
        </li>
      </ul>
    </section>

    <section v-if="report.notLabelled.length" class="ios-card p-4 space-y-2" data-testid="not-labelled">
      <h2 class="type-card t-text">Not yet labelled</h2>
      <ul class="divide-y">
        <li v-for="n in report.notLabelled" :key="n.accountId ?? ''" class="flex items-center justify-between gap-3 py-1 text-sm">
          <span class="t-text">{{ n.label }}</span>
          <PastBooksAmount :figure="n" :title="`Not yet labelled, ${n.label}`" @open="open" />
        </li>
      </ul>
    </section>
  </div>
</template>
