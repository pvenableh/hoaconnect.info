<!--
  PaymentOpeningBalancesForm — Balances on your first day, one row per home
  (the sheet's default way in; the import and a pasted list stay beside it).
  Every active home is listed with a fund picker (Operating first), what it
  owed, or a credit if it paid ahead, fees and a note; "Another fund" adds a
  second line for the same home. Rows left blank are not sent.

  The rows are written as the paste's tab-separated text (`v-model:text`,
  readBalanceGrid's home, fund, owed, fees, note), so the server's preview,
  checks and the board's approval are the same as for a pasted list.
  `lineHomes` names each text line's home, for the sheet's problem lines.
-->
<script setup lang="ts">
import type { OpeningFundRow } from "~/components/Opening/opening";

const props = defineProps<{ orgId: string; funds: OpeningFundRow[] }>();
const text = defineModel<string>("text", { default: "" });
const lineHomes = defineModel<string[]>("lineHomes", { default: () => [] });

interface Row { key: string; home: string; fund: string; kind: "owed" | "credit"; amount: string; fees: string; note: string }

const phone = usePhoneLayout();
const { list: listUnits } = useDirectusItems<{ id: string; unit_number: string }>("hoa_units");

// Operating first, then the rest by name: the picker's order.
const fundNames = computed(() => {
  const active = props.funds.filter((f) => f.status === "active");
  const op = active.filter((f) => f.kind === "operating");
  const rest = active.filter((f) => f.kind !== "operating").sort((a, b) => a.name.localeCompare(b.name));
  const names = [...op, ...rest].map((f) => f.name);
  return names.length ? names : ["Operating"];
});

let seq = 0;
const blank = (home: string, fund = fundNames.value[0] ?? "Operating"): Row => ({ key: `r${++seq}`, home, fund, kind: "owed", amount: "", fees: "", note: "" });
const rows = ref<Row[]>([]);
const loading = ref(true);

onMounted(async () => {
  try {
    const units = (await listUnits({
      fields: ["id", "unit_number"],
      filter: { organization: { _eq: props.orgId }, status: { _eq: "active" } },
      limit: -1,
    } as any)) as Array<{ unit_number: string }>;
    const homes = units.map((u) => String(u.unit_number ?? "").trim()).filter(Boolean);
    homes.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    rows.value = homes.map((h) => blank(h));
  } finally {
    loading.value = false;
  }
});

function anotherFund(i: number) {
  const r = rows.value[i]!;
  const used = new Set(rows.value.filter((x) => x.home === r.home).map((x) => x.fund));
  rows.value.splice(i + 1, 0, blank(r.home, fundNames.value.find((n) => !used.has(n)) ?? r.fund));
}
function remove(i: number) {
  rows.value.splice(i, 1);
}
// The rows by home, in order: a home's extra fund lines sit right after its first.
const groups = computed(() => {
  const out: Array<{ home: string; lines: Array<{ row: Row; index: number }> }> = [];
  rows.value.forEach((row, index) => {
    const last = out[out.length - 1];
    if (last && last.home === row.home) last.lines.push({ row, index });
    else out.push({ home: row.home, lines: [{ row, index }] });
  });
  return out;
});
const ORDINALS = ["First", "Second", "Third", "Fourth", "Fifth"];
const ordinal = (n: number) => ORDINALS[n - 1] ?? "Another";

// A cell never carries a tab or a line break into the text.
const cell = (v: string) => v.replace(/[\t\r\n]+/g, " ").trim();
const amountOf = (v: string) => cell(v).replace(/^[−-]/, "");

watch(
  rows,
  (rs) => {
    const filled = rs.filter((r) => cell(r.amount) || (r.kind === "owed" && cell(r.fees)));
    text.value = filled
      .map((r) => {
        const amount = amountOf(r.amount);
        const owed = r.kind === "credit" ? (amount ? `-${amount}` : "") : amount;
        const fees = r.kind === "credit" ? "" : cell(r.fees);
        return [cell(r.home), cell(r.fund), owed, fees, cell(r.note)].join("\t");
      })
      .join("\n");
    lineHomes.value = filled.map((r) => r.home);
  },
  { deep: true },
);

const KIND_ITEMS = [
  { value: "owed", label: "Owed" },
  { value: "credit", label: "Credit" },
];
</script>

<template>
  <div class="space-y-2" data-testid="opening-balances-form">
    <div v-if="loading" class="space-y-2">
      <div class="river-skeleton h-10 w-full" />
      <div class="river-skeleton h-10 w-full" />
    </div>
    <AppEmptyState v-else-if="!rows.length" title="No homes yet" description="Add your units on Setup's Building page first." size="sm" />
    <template v-else>
      <p class="text-xs t-text-muted">Fill in only the homes that owed something, or had paid ahead, before the start. Leave the rest empty.</p>
      <ul class="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
        <!-- One home: its name, a line per fund, then "Another fund" under the lines. -->
        <li v-for="g in groups" :key="g.home" class="py-4 space-y-3" :data-testid="`opening-balances-form-home-${g.home}`">
          <p class="t-text font-medium">Unit {{ g.home }}</p>

          <div
            v-for="({ row: r, index: i }, n) in g.lines"
            :key="r.key"
            class="grid gap-x-3 gap-y-2.5 items-end"
            :class="[phone ? 'grid-cols-2' : 'grid-cols-4', n > 0 ? 'pt-3 border-t border-dashed border-black/[0.08] dark:border-white/[0.1]' : '']"
            :data-testid="`opening-balances-form-row-${r.home}`"
          >
            <div v-if="n > 0" class="col-span-full flex items-center justify-between gap-2">
              <span class="type-meta t-text-muted">{{ ordinal(n + 1) }} fund</span>
              <AppButton type="button" size="sm" variant="ghost" :aria-label="`Remove this fund line for Unit ${r.home}`" @click="remove(i)">
                <Icon name="lucide:x" /> Remove
              </AppButton>
            </div>

            <div class="col-span-2 space-y-1">
              <Label :for="`ob-fund-${r.key}`" class="type-micro t-text-muted">Fund</Label>
              <!-- A credit sits on the home's account, in no fund (the plan's credits): the picker rests. -->
              <Select v-model="r.fund" :disabled="r.kind === 'credit'">
                <AppSelectTrigger :id="`ob-fund-${r.key}`" class="w-full" size="sm"><SelectValue /></AppSelectTrigger>
                <AppSelectContent>
                  <SelectItem v-for="f in fundNames" :key="f" :value="f">{{ f }}</SelectItem>
                </AppSelectContent>
              </Select>
            </div>

            <div class="col-span-2 space-y-1">
              <span class="type-micro t-text-muted">Owed or credit</span>
              <AppSegmentedControl v-model="r.kind" :items="KIND_ITEMS" fill size="sm" :label="`Owed or credit, Unit ${r.home}`" />
            </div>

            <div class="space-y-1">
              <Label :for="`ob-amt-${r.key}`" class="type-micro t-text-muted">{{ r.kind === "credit" ? "Credit" : "Owed" }}</Label>
              <div class="flex items-center gap-1">
                <span class="t-text-muted">$</span>
                <AppInput :id="`ob-amt-${r.key}`" v-model="r.amount" inputmode="decimal" placeholder="0.00" class="flex-1 min-w-0" />
              </div>
            </div>

            <div class="space-y-1">
              <Label :for="`ob-fees-${r.key}`" class="type-micro t-text-muted">Fees</Label>
              <div class="flex items-center gap-1">
                <span class="t-text-muted">$</span>
                <AppInput :id="`ob-fees-${r.key}`" v-model="r.fees" inputmode="decimal" placeholder="0.00" class="flex-1 min-w-0" :disabled="r.kind === 'credit'" />
              </div>
            </div>

            <div class="col-span-2 space-y-1">
              <Label :for="`ob-note-${r.key}`" class="type-micro t-text-muted">Note</Label>
              <AppInput :id="`ob-note-${r.key}`" v-model="r.note" maxlength="200" placeholder="Optional" class="min-w-0" />
            </div>
          </div>

          <AppButton
            v-if="fundNames.length > g.lines.length"
            type="button"
            size="sm"
            variant="ghost"
            class="-ml-2"
            :aria-label="`Another fund for Unit ${g.home}`"
            @click="anotherFund(g.lines[g.lines.length - 1]!.index)"
          >
            <Icon name="lucide:plus" /> Another fund
          </AppButton>
        </li>
      </ul>
    </template>
  </div>
</template>
