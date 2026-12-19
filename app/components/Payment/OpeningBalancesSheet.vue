<!--
  PaymentOpeningBalancesSheet — Balances on your first day (package 5.2,
  docs/spec-payments-onboarding.md §3.8). From a form with one row per home
  (OpeningBalancesForm, the default), an import's balance columns, or a pasted
  list (home, fund, owed, fees, note): the form writes the pasted list's text, each home's lines netted
  against what is already on its account in that fund (§3.3), read by the
  server (POST …/opening/balances/preview) so the sheet shows exactly what the
  write sends. Problems first; homes already brought forward are listed and
  not asked again. Send to the Board makes one approval (and one more for
  credits). At 1280 a table; at 375 one card per home with its fund lines,
  and the send button stays in the sheet's footer.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { BalancePlan } from "#core/shared/money/opening-balances";
import { centsUsd, errorText, longDay, type OpeningFundRow } from "~/components/Opening/opening";

const props = defineProps<{ orgId: string; startDate: string | null; importId: string | null; importName: string | null; funds: OpeningFundRow[] }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ sent: [] }>();

interface Preview { startDate: string; source: { kind: "import" | "grid"; importId: string | null; fileName: string | null }; plan: BalancePlan; summary: string; fingerprint: string }

const phone = usePhoneLayout();
// form: one row per home (the default); grid: a pasted list; import: the homes import's columns.
const mode = ref<"import" | "form" | "grid">("form");
const text = ref("");
/** In the form, each text line's home: problems name the unit, not a line number. */
const lineHomes = ref<string[]>([]);
const where = (line: number) => (mode.value === "form" && lineHomes.value[line - 1] ? `Unit ${lineHomes.value[line - 1]}` : `Line ${line}`);
const preview = ref<Preview | null>(null);
const reading = ref(false);
const saving = useSaving();
const error = ref("");
const clientKey = ref("");
let timer: ReturnType<typeof setTimeout> | null = null;
let asked = 0;

const start = computed(() => (props.startDate ? longDay(props.startDate) : "your first day"));

watch(open, (v) => {
  if (!v) return;
  clientKey.value = crypto.randomUUID();
  mode.value = props.importId ? "import" : "form";
  text.value = "";
  preview.value = null;
  error.value = "";
  if (mode.value === "import") void read();
});

async function read() {
  const body = mode.value === "import" ? { orgId: props.orgId, importId: props.importId } : { orgId: props.orgId, text: text.value };
  if (mode.value !== "import" && !text.value.trim()) {
    preview.value = null;
    return;
  }
  const mine = ++asked;
  reading.value = true;
  error.value = "";
  try {
    const p = await $fetch<Preview>("/api/org/money/opening/balances/preview", { method: "POST", body });
    if (mine === asked) preview.value = p;
  } catch (e) {
    if (mine === asked) {
      preview.value = null;
      error.value = errorText(e);
    }
  } finally {
    if (mine === asked) reading.value = false;
  }
}

watch(text, () => {
  if (mode.value === "import") return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void read(), 400);
});

function switchTo(next: "form" | "grid") {
  mode.value = next;
  text.value = "";
  preview.value = null;
  error.value = "";
}
function useImport() {
  mode.value = "import";
  void read();
}

const plan = computed(() => preview.value?.plan ?? null);
const homes = computed(() => plan.value?.totals.homes ?? 0);
const canSend = computed(() => !!plan.value && (plan.value.broughtForward.length > 0 || plan.value.credits.length > 0) && !reading.value);
const sendLabel = computed(() => (homes.value ? `Send ${homes.value} ${homes.value === 1 ? "Home" : "Homes"} to the Board` : "Send to the Board"));

/** One row per line the board is asked, and one per line listed, sorted by home: the table and the phone's cards. */
interface Row { key: string; line: number; home: string; owner: string; fund: string; owed: number | null; fees: number | null; note: string | null; tone: "ask" | "credit" | "listed" }
const rows = computed<Row[]>(() => {
  const p = plan.value;
  if (!p) return [];
  const out: Row[] = [
    ...p.broughtForward.map((l) => ({ key: `b${l.line}${l.fundId}`, line: l.line, home: l.unitNumber, owner: l.owner, fund: l.fundName, owed: l.cents, fees: l.feesCents || null, note: [l.note, l.words].filter(Boolean).join(". ") || null, tone: "ask" as const })),
    ...p.credits.map((l) => ({ key: `c${l.line}`, line: l.line, home: l.unitNumber, owner: l.owner, fund: "Credit", owed: -l.cents, fees: null, note: [l.note, l.words].filter(Boolean).join(". ") || "They paid ahead", tone: "credit" as const })),
    ...p.listed.map((l) => ({ key: `l${l.line}${l.words}`, line: l.line, home: l.home.replace(/^Unit /, ""), owner: "", fund: "", owed: null, fees: null, note: l.words, tone: "listed" as const })),
  ];
  return out.sort((a, b) => a.home.localeCompare(b.home, undefined, { numeric: true }) || a.line - b.line);
});
const byHome = computed(() => {
  const m = new Map<string, Row[]>();
  for (const r of rows.value) m.set(r.home, [...(m.get(r.home) ?? []), r]);
  return [...m.entries()];
});
const warningOf = (line: number) => plan.value?.warnings.find((w) => w.line === line)?.words ?? null;

async function send() {
  const shown = preview.value;
  if (!canSend.value || !shown) return;
  // Made on open; a sheet kept open across a reload has none yet.
  if (!clientKey.value) clientKey.value = crypto.randomUUID();
  await saving.run(async () => {
    error.value = "";
    try {
      const body = { orgId: props.orgId, clientKey: clientKey.value, fingerprint: shown.fingerprint, ...(mode.value === "import" ? { importId: props.importId } : { text: text.value }) };
      const r = await $fetch<{ broughtForward: { homes: number; totalCents: number } | null; paidAhead: { homes: number; totalCents: number } | null }>("/api/org/money/opening/balances", { method: "POST", body });
      const parts = [r.broughtForward ? `${centsUsd(r.broughtForward.totalCents)} owed by ${r.broughtForward.homes} ${r.broughtForward.homes === 1 ? "home" : "homes"}` : null, r.paidAhead ? `${centsUsd(r.paidAhead.totalCents)} in credits` : null].filter(Boolean);
      toast.success(`Sent to the board: ${parts.join(" and ")}`);
      open.value = false;
      emit("sent");
    } catch (e) {
      const data = (e as { data?: { data?: { reason?: string; preview?: Preview } } })?.data?.data;
      if (data?.reason === "plan_changed" && data.preview) preview.value = data.preview;
      error.value = errorText(e);
      if (((e as { statusCode?: number })?.statusCode ?? 500) < 500) clientKey.value = crypto.randomUUID();
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="`Balances on ${start}`" size="lg" max-height="92dvh" :detents="['large']">
    <div :ref="saving.root" class="space-y-4 py-2" data-testid="opening-balances-sheet">
      <p class="text-sm t-text-muted">
        <template v-if="mode === 'import'">
          From {{ importName || "the import" }}<template v-if="!phone"> · </template>
          <AppButton type="button" size="sm" variant="ghost" data-testid="opening-balances-by-home" @click="switchTo('form')">or Enter Home by Home</AppButton>
        </template>
        <template v-else>
          What each home owed before {{ start }}, from the old treasurer's records.
          <AppButton v-if="importId" type="button" size="sm" variant="ghost" @click="useImport">Use {{ importName || "the import" }}</AppButton>
          <AppButton v-if="mode === 'form'" type="button" size="sm" variant="ghost" data-testid="opening-balances-paste" @click="switchTo('grid')">Paste from a Spreadsheet</AppButton>
          <AppButton v-else type="button" size="sm" variant="ghost" data-testid="opening-balances-by-home" @click="switchTo('form')">Enter Home by Home</AppButton>
        </template>
      </p>

      <PaymentOpeningBalancesForm v-if="mode === 'form'" v-model:text="text" v-model:line-homes="lineHomes" :org-id="orgId" :funds="funds" />

      <div v-if="mode === 'grid'" class="space-y-1.5">
        <Label for="ob-paste">Paste a list</Label>
        <AppTextarea
          id="ob-paste"
          v-model="text"
          rows="4"
          class="font-mono text-sm"
          placeholder="101	Operating	533.33	25.00	missed Q4&#10;101	Roof assessment	1,073.34&#10;307		-400.00	paid ahead"
          data-testid="opening-balances-text"
        />
        <p class="text-xs t-text-muted">Home, fund, owed, fees, note — one home per line. Leave the fund blank for Operating. A negative amount is a credit.</p>
      </div>

      <div v-if="reading && !plan" class="space-y-2">
        <div class="river-skeleton h-6 w-2/3" />
        <div class="river-skeleton h-24 w-full" />
      </div>

      <template v-if="plan">
        <div class="space-y-1">
          <p class="text-sm font-medium t-text" data-testid="opening-balances-summary">{{ preview?.summary }}</p>
          <p v-if="plan.totals.byFund.length" class="text-sm t-text-muted tabular-nums">
            <template v-for="(f, i) in plan.totals.byFund" :key="f.fundId ?? 'op'">{{ i ? " · " : "" }}{{ f.name }} {{ centsUsd(f.cents) }}</template>
          </p>
        </div>

        <ul v-if="plan.problems.length" class="space-y-1 rounded-lg bg-destructive/10 p-3 text-sm" data-testid="opening-balances-problems">
          <li v-for="p in plan.problems" :key="`p${p.line}${p.words}`" class="text-destructive">{{ where(p.line) }}: {{ p.words }} Not sent.</li>
        </ul>
        <ul v-if="plan.warnings.length" class="space-y-1 rounded-lg bg-warning/10 p-3 text-sm">
          <li v-for="w in plan.warnings" :key="`w${w.line}`" class="text-warning">{{ where(w.line) }}: {{ w.words }}</li>
        </ul>

        <AppEmptyState v-if="!rows.length" title="Nothing to bring forward" description="No line names a home that owes or has a credit." size="sm" />

        <!-- 375: one card per home with its fund lines -->
        <ul v-else-if="phone" class="space-y-2" data-testid="opening-balances-cards">
          <li v-for="[home, lines] in byHome" :key="home" class="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-3 space-y-1.5">
            <p class="t-text font-medium">Unit {{ home }}<span v-if="lines[0]?.owner" class="t-text-muted font-normal"> · {{ lines[0]?.owner }}</span></p>
            <div v-for="r in lines" :key="r.key" class="text-sm">
              <div v-if="r.tone !== 'listed'" class="flex items-baseline justify-between gap-3">
                <span class="t-text">{{ r.fund }}<span v-if="r.fees" class="t-text-muted"> + {{ centsUsd(r.fees) }} fees</span></span>
                <span class="tabular-nums t-text">{{ centsUsd(r.owed ?? 0) }}</span>
              </div>
              <p v-if="r.note" class="text-xs t-text-muted">{{ r.note }}</p>
              <p v-if="warningOf(r.line) && r.tone === 'ask'" class="text-xs text-warning">{{ warningOf(r.line) }}</p>
            </div>
          </li>
        </ul>

        <!-- 1280: the table -->
        <div v-else class="overflow-x-auto">
          <table class="w-full text-sm" data-testid="opening-balances-table">
            <thead>
              <tr class="type-micro t-text-muted text-left">
                <th class="py-1.5 pr-3">Home</th>
                <th class="py-1.5 pr-3">Owner</th>
                <th class="py-1.5 pr-3">Fund</th>
                <th class="py-1.5 pr-3 text-right">Owed</th>
                <th class="py-1.5 pr-3 text-right">Fees</th>
                <th class="py-1.5"><span class="sr-only">Note</span></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
              <tr v-for="r in rows" :key="r.key" :class="r.tone === 'listed' ? 't-text-muted' : 't-text'" :data-testid="`opening-balances-row-${r.tone}`">
                <td class="py-2 pr-3 align-top">{{ r.home }}</td>
                <td class="py-2 pr-3 align-top">{{ r.owner }}</td>
                <td class="py-2 pr-3 align-top">{{ r.fund }}</td>
                <td class="py-2 pr-3 align-top text-right tabular-nums">{{ r.owed == null ? "" : centsUsd(r.owed) }}</td>
                <td class="py-2 pr-3 align-top text-right tabular-nums">{{ r.tone === "ask" ? (r.fees ? centsUsd(r.fees) : "—") : "" }}</td>
                <td class="py-2 align-top text-xs t-text-muted max-w-[16rem]">
                  {{ r.note }}
                  <span v-if="warningOf(r.line) && r.tone === 'ask'" class="block text-warning">{{ warningOf(r.line) }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p class="text-xs t-text-muted">Owners are not told until the board approves, and not while HOA Connect is private.</p>
      </template>

      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
    </div>

    <template #footer>
      <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
      <AppButton type="button" :saving="saving.is()" saving-label="Sending…" :disabled="!canSend" data-testid="opening-balances-send" @click="send">
        {{ sendLabel }}
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
