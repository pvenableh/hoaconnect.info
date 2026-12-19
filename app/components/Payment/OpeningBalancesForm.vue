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
const isExtra = (i: number) => i > 0 && rows.value[i - 1]?.home === rows.value[i]?.home;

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
        <li
          v-for="(r, i) in rows"
          :key="r.key"
          class="py-3 grid gap-x-3 gap-y-2 items-end"
          :class="phone ? 'grid-cols-2' : 'grid-cols-[6.5rem_1fr_1fr_1fr]'"
          :data-testid="`opening-balances-form-row-${r.home}`"
        >
          <!-- Left: the home, and its fund action. Right: fund and kind, then the figures and a note. -->
          <div class="self-stretch flex flex-col justify-between gap-1" :class="phone ? 'col-span-2 flex-row items-center' : 'row-span-2'">
            <p class="t-text font-medium pt-5">
              <template v-if="!isExtra(i)">Unit {{ r.home }}</template>
              <span v-else class="type-meta t-text-muted">Another fund</span>
            </p>
            <AppButton v-if="isExtra(i)" type="button" size="sm" variant="ghost" class="self-start" :aria-label="`Remove this fund line for Unit ${r.home}`" @click="remove(i)">
              <Icon name="lucide:x" /> Remove
            </AppButton>
            <AppButton v-else-if="fundNames.length > 1" type="button" size="sm" variant="ghost" class="self-start" @click="anotherFund(i)">
              <Icon name="lucide:plus" /> Another fund
            </AppButton>
          </div>

          <div class="space-y-1" :class="phone ? 'col-span-2' : 'col-span-2'">
            <Label :for="`ob-fund-${r.key}`" class="type-micro t-text-muted">Fund</Label>
            <!-- A credit sits on the home's account, in no fund (the plan's credits): the picker rests. -->
            <Select v-model="r.fund" :disabled="r.kind === 'credit'">
              <AppSelectTrigger :id="`ob-fund-${r.key}`" class="w-full" size="sm"><SelectValue /></AppSelectTrigger>
              <AppSelectContent>
                <SelectItem v-for="n in fundNames" :key="n" :value="n">{{ n }}</SelectItem>
              </AppSelectContent>
            </Select>
          </div>

          <div class="space-y-1" :class="phone ? 'col-span-2' : ''">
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

          <div class="space-y-1" :class="phone ? 'col-span-2' : ''">
            <Label :for="`ob-note-${r.key}`" class="type-micro t-text-muted">Note</Label>
            <AppInput :id="`ob-note-${r.key}`" v-model="r.note" maxlength="200" placeholder="Optional" class="min-w-0" />
          </div>
        </li>
      </ul>
    </template>
  </div>
</template>
