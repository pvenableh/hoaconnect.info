<script setup lang="ts">
/**
 * Import Homes and Owners (package 5.1, docs/spec-payments-onboarding.md §2.8):
 * File → Columns (only when needed) → Check. The preview is the server's
 * answer; the import runs the same plan on the same file. Nobody is invited or
 * emailed.
 */
import { toast } from "vue-sonner";
import { FIELDS, defaultApply, hasWork, type ColumnMap, type ImportPlan, type PlannedHome } from "#core/shared/units/home-import";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ open: boolean; organizationId: string }>();
const emit = defineEmits<{ "update:open": [value: boolean]; imported: [] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

interface Preview {
  state: "needs_map" | "planned" | "unreadable";
  message?: string;
  fileName: string;
  rows: number;
  headers: string[];
  samples: Record<string, string[]>;
  map: ColumnMap;
  plan: ImportPlan | null;
  funds: Array<{ id: string; name: string }>;
  problemsCsv: string | null;
  unfinished: { id: string; fileName: string } | null;
}

const step = ref<"file" | "columns" | "check" | "done">("file");
/** After an import whose file had balances (5.2): where to check them. */
const done = ref<{ id: string; homes: number; cents: number; words: string } | null>(null);
const { buildOrgPath } = useOrgNavigation();
function checkBalances() {
  const id = done.value?.id;
  isOpen.value = false;
  if (id) void navigateTo(buildOrgPath(`/admin/payments/opening?balances=${encodeURIComponent(id)}`));
}
const file = shallowRef<File | null>(null);
const preview = ref<Preview | null>(null);
const map = ref<ColumnMap>({});
const ticked = ref(new Set<string>());
/** The file is being read and checked; nothing is written. */
const checking = ref(false);
const saving = useSaving();
const picker = ref<HTMLInputElement | null>(null);
const problem = ref("");
const view = ref("all");
const expanded = ref<number | null>(null);
// One key per chosen file: pressing Import again after a failure finishes the same import.
const clientKey = ref("");

const reset = () => {
  step.value = "file";
  done.value = null;
  file.value = null;
  preview.value = null;
  problem.value = "";
  view.value = "all";
  expanded.value = null;
};
watch(isOpen, (v) => v && reset());

const templateUrl = computed(() => `/api/org/setup/import/template.csv?orgId=${props.organizationId}`);

function form(extra: Record<string, string> = {}, withMap = false) {
  const data = new FormData();
  data.append("orgId", props.organizationId);
  data.append("file", file.value!);
  if (withMap) data.append("columnMap", JSON.stringify(map.value));
  for (const [k, v] of Object.entries(extra)) data.append(k, v);
  return data;
}

async function check(withMap: boolean) {
  if (!file.value || checking.value) return;
  checking.value = true;
  problem.value = "";
  try {
    const res = await $fetch<Preview>("/api/org/setup/import/preview", { method: "POST", body: form({}, withMap) });
    if (res.state === "unreadable") {
      problem.value = res.message ?? "That file could not be read.";
      step.value = "file";
      return;
    }
    preview.value = res;
    map.value = { ...res.map };
    ticked.value = new Set(res.plan ? defaultApply(res.plan) : []);
    view.value = "all";
    step.value = res.plan ? "check" : "columns";
  } catch (e: any) {
    problem.value = failureReason(e, "That file could not be checked.");
  } finally {
    checking.value = false;
  }
}

function choose(event: Event) {
  const chosen = (event.target as HTMLInputElement).files?.[0];
  if (!chosen) return;
  file.value = chosen;
  clientKey.value = crypto.randomUUID();
  void check(false);
}

// ── Columns ──
const fieldOptions = computed(() => {
  const funds = (preview.value?.funds ?? []).map((f) => ({ field: `balance:${f.name}`, label: `Balance (${f.name})` }));
  const known = new Set<string>([...FIELDS.map((f) => f.field), ...funds.map((f) => f.field)]);
  // A balance column naming no fund still shows as what it was read as.
  const named = Object.values(map.value)
    .filter((f): f is `balance:${string}` => !!f && !known.has(f))
    .map((f) => ({ field: f, label: `Balance (${f.slice("balance:".length)})` }));
  return [...FIELDS.map((f) => ({ field: f.field as string, label: f.label })), ...funds, ...named];
});
const setColumn = (header: string, value: string) => (map.value = { ...map.value, [header]: (value || null) as ColumnMap[string] });
const mapReady = computed(() => ["unit", "owner1"].every((f) => Object.values(map.value).includes(f as never)));
const columns = computed(() => (preview.value?.headers ?? []).filter((h) => h && h.length <= 80));

// ── Check ──
const plan = computed(() => preview.value?.plan ?? null);
const changesOf = (h: PlannedHome) => [...h.unit.changes, ...h.owners.flatMap((o) => o.changes)];
type Kind = "problem" | "new" | "change" | "same";
const kindOf = (h: PlannedHome): Kind =>
  h.problems.length ? "problem" : h.unit.action === "create" ? "new" : changesOf(h).length || h.owners.some((o) => o.action !== "same") ? "change" : "same";
const STATUS = {
  problem: { tone: "bad" as const, label: "Problem" },
  new: { tone: "good" as const, label: "New" },
  change: { tone: "warn" as const, label: "Changes" },
  same: { tone: "neutral" as const, label: "Same" },
};
const count = (k: Kind) => (plan.value?.homes ?? []).filter((h) => kindOf(h) === k).length;
const tabs = computed(() => [
  { value: "all", label: "All" },
  { value: "new", label: "New", count: count("new") },
  { value: "change", label: "Changes", count: count("change") },
  { value: "problem", label: "Problems", count: count("problem") },
]);
const rows = computed(() => (plan.value?.homes ?? []).filter((h) => view.value === "all" || kindOf(h) === view.value));
const facts = computed(() => {
  const c = plan.value?.counts;
  if (!c) return "";
  const n = (v: number, one: string, many: string) => (v ? `${v} ${v === 1 ? one : many}` : null);
  return [
    n(c.homesNew, "new home", "new homes"),
    n(c.homesSame + c.homesChanged, "home already here", "homes already here"),
    n(c.ownersNew, "new owner", "new owners"),
    n(c.rowsWithProblems, "row with a problem", "rows with a problem"),
  ].filter(Boolean).join(" · ");
});
const writes = (h: PlannedHome) =>
  !h.problems.length &&
  (h.unit.action === "create" || h.owners.some((o) => o.action === "create" || o.action === "match_other_home") || changesOf(h).some((c) => ticked.value.has(c.id)));
const writeCount = computed(() => (plan.value?.homes ?? []).filter(writes).length);
const canImport = computed(() => !!plan.value && !preview.value?.unfinished && hasWork(plan.value, ticked.value));
const nothingNew = computed(() => {
  const p = plan.value;
  if (!p || canImport.value || preview.value?.unfinished || p.counts.rowsWithProblems) return "";
  const owners = p.counts.ownersSame + p.counts.ownersChanged;
  return `Nothing new in this file: ${p.homes.length} homes and ${owners} owners are already here.`;
});
const importLabel = computed(() =>
  writeCount.value ? `Import ${writeCount.value} Home${writeCount.value === 1 ? "" : "s"}` : "Import",
);

const toggle = (id: string, on: boolean) => {
  const next = new Set(ticked.value);
  if (on) next.add(id);
  else next.delete(id);
  ticked.value = next;
};

const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const balanceText = (h: PlannedHome) =>
  h.balances.map((b) => [b.cents ? `${dollars(b.cents)} ${b.fundName}` : null, b.feesCents ? `${dollars(b.feesCents)} fees` : null].filter(Boolean).join(", ")).join(" · ");
const balanceHomes = computed(() => (plan.value?.homes ?? []).filter((h) => !h.problems.length && h.balances.length));
const balanceTotal = computed(() => balanceHomes.value.flatMap((h) => h.balances).reduce((s, b) => s + b.cents + b.feesCents, 0));
const since = (h: PlannedHome) => h.owners.find((o) => o.startDate)?.startDate ?? "";
const ownerLine = (o: PlannedHome["owners"][number]) => `${o.action === "create" ? "New" : o.action === "match_other_home" ? "Has another home" : o.action === "same" ? "Same" : "Changes"} · ${o.name}`;
const expandable = (h: PlannedHome) => h.problems.length + h.warnings.length + changesOf(h).length > 0;

function downloadProblems() {
  const url = URL.createObjectURL(new Blob([preview.value!.problemsCsv!], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "problems.csv";
  a.click();
  URL.revokeObjectURL(url);
}

async function run() {
  const planned = plan.value;
  if (!planned || !canImport.value || checking.value) return;
  await saving.run(async () => {
    problem.value = "";
    try {
      const res = await $fetch<{ id: string; counts: { homes: number; owners: number }; balances?: Array<{ unitNumber: string; cents: number; feesCents: number }> }>("/api/org/setup/import", {
        method: "POST",
        body: form({ clientKey: clientKey.value, fingerprint: planned.fingerprint, apply: JSON.stringify([...ticked.value]) }, true),
      });
      const { homes, owners } = res.counts;
      const words = `${homes} home${homes === 1 ? "" : "s"} and ${owners} owner${owners === 1 ? "" : "s"} imported. Nobody was invited.`;
      emit("imported");
      const lines = res.balances ?? [];
      if (lines.length && res.id) {
        // The file had balances: they wait with the import until someone checks them and sends them to the board (5.2).
        done.value = { id: res.id, homes: new Set(lines.map((b) => b.unitNumber)).size, cents: lines.reduce((s, b) => s + b.cents + b.feesCents, 0), words };
        step.value = "done";
      } else {
        toast.success(words);
        isOpen.value = false;
      }
    } catch (e: any) {
      const message = failureReason(e, "The import stopped. Press Import again to finish it.");
      if (e?.data?.data?.reason === "plan_changed") await check(true);
      problem.value = message;
      emit("imported");
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" title="Import homes and owners" size="lg" max-height="92dvh" :detents="['large']">
    <div :ref="saving.root" class="space-y-4 py-2" data-testid="home-import">
      <p v-if="problem" class="text-sm text-destructive" role="alert">{{ problem }}</p>

      <!-- Imported, with balances to check (5.2) -->
      <template v-if="step === 'done' && done">
        <p class="type-body t-text" data-testid="home-import-done">{{ done.words }}</p>
        <p class="type-meta">
          The file has balances for {{ done.homes }} home{{ done.homes === 1 ? "" : "s" }} ({{ dollars(done.cents) }}). Nothing is charged yet: check them, then send them to the
          board.
        </p>
      </template>

      <!-- 1. The file -->
      <template v-else-if="step === 'file'">
        <p class="type-meta">
          PayHOA's unit upload template as it is, or any .csv with one home per row. Nobody is invited and nobody is emailed. You invite owners when you are
          ready.
        </p>
        <div class="grid gap-1.5">
          <Label for="home-import-file">File (.xlsx or .csv)</Label>
          <input id="home-import-file" ref="picker" type="file" accept=".xlsx,.csv" class="sr-only" :disabled="checking" @change="choose" />
          <div class="flex items-center gap-3 min-w-0">
            <AppButton type="button" variant="outline" class="rounded-md shrink-0" :disabled="checking" data-testid="home-import-choose" @click="picker?.click()">
              <Icon name="lucide:paperclip" class="w-4 h-4 mr-1.5" />
              {{ file ? "Choose Another" : "Choose a File" }}
            </AppButton>
            <span v-if="file" class="text-sm t-text-muted truncate">{{ file.name }}</span>
          </div>
        </div>
        <p v-if="checking" class="type-meta" role="status">Reading the file…</p>
        <a :href="templateUrl" class="type-meta underline" download data-testid="home-import-template">Download our template</a>
      </template>

      <!-- 2. Columns -->
      <template v-else-if="step === 'columns' && preview">
        <p class="type-meta">Say which column is which. Unit number and owner name are needed.</p>
        <ul class="divide-y t-border">
          <li v-for="(h, i) in columns" :key="`${h}-${i}`" class="grid gap-1.5 py-2 sm:grid-cols-2 sm:items-center">
            <div class="min-w-0">
              <label :for="`home-import-col-${i}`" class="block text-sm t-text break-words">{{ h }}</label>
              <p class="type-meta truncate">{{ preview.samples[h]?.join(", ") || "Empty" }}</p>
            </div>
            <select
              :id="`home-import-col-${i}`"
              class="w-full p-2 border rounded"
              :value="map[h] ?? ''"
              @change="setColumn(h, ($event.target as HTMLSelectElement).value)"
            >
              <option value="">Don't import</option>
              <option v-for="f in fieldOptions" :key="f.field" :value="f.field">{{ f.label }}</option>
            </select>
          </li>
        </ul>
      </template>

      <!-- 3. Check -->
      <template v-else-if="step === 'check' && preview && plan">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="type-meta">{{ preview.fileName }} · {{ preview.rows }} row{{ preview.rows === 1 ? "" : "s" }}</p>
            <p class="text-sm t-text" data-testid="home-import-facts">{{ facts }}</p>
            <p class="type-meta">Nobody is invited and nobody is emailed.</p>
          </div>
          <AppButton type="button" variant="ghost" size="sm" @click="step = 'columns'">Change Columns</AppButton>
        </div>
        <p v-if="preview.unfinished" class="text-sm text-warning" role="status">
          The import of {{ preview.unfinished.fileName }} stopped part way. Finish it or undo it under Past imports first.
        </p>
        <p v-if="nothingNew" class="text-sm t-text" role="status" data-testid="home-import-nothing">{{ nothingNew }}</p>

        <AppTabLine v-model="view" :items="tabs" label="Which homes" />

        <!-- Phone: a card per home. Desk: a table. -->
        <ul class="divide-y t-border">
          <li class="hidden gap-3 pb-1 type-meta sm:grid sm:grid-cols-[4rem_1fr_6rem_8rem_6rem]" aria-hidden="true">
            <span>Unit</span><span>Owners</span><span>Since</span><span>Balance</span><span>Status</span>
          </li>
          <li v-for="h in rows" :key="h.line" class="py-2" data-testid="home-import-row">
            <div class="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 sm:grid-cols-[4rem_1fr_6rem_8rem_6rem]">
              <span class="font-medium t-text break-words">{{ h.unitNumber || `Row ${h.line}` }}</span>
              <span class="justify-self-end sm:order-last sm:justify-self-start"><AppStatusDot v-bind="STATUS[kindOf(h)]" /></span>
              <span class="col-span-2 min-w-0 text-sm sm:col-span-1">
                <span v-if="h.problems.length" class="text-destructive">{{ h.problems[0]!.words }}</span>
                <template v-else>
                  <span v-for="o in h.owners" :key="o.slot" class="block break-words">
                    {{ ownerLine(o) }}<span v-if="o.email" class="t-text-muted"> · {{ o.email }}</span>
                  </span>
                  <span v-if="!h.owners.length" class="t-text-muted">Vacant</span>
                </template>
              </span>
              <span class="type-meta tabular-nums" :class="since(h) ? '' : 'hidden sm:inline'">{{ since(h) || "—" }}</span>
              <span class="type-meta tabular-nums" :class="h.balances.length ? '' : 'hidden sm:inline'">{{ balanceText(h) || "—" }}</span>
            </div>
            <template v-if="expandable(h)">
              <AppButton type="button" variant="ghost" size="sm" :aria-expanded="expanded === h.line" @click="expanded = expanded === h.line ? null : h.line">
                {{ changesOf(h).length ? `${changesOf(h).length} change${changesOf(h).length === 1 ? "" : "s"}` : "Details" }}
                <Icon :name="expanded === h.line ? 'lucide:chevron-up' : 'lucide:chevron-down'" />
              </AppButton>
              <div v-if="expanded === h.line" class="space-y-1 pl-2 text-sm">
                <p v-for="(p, i) in h.problems" :key="`p${i}`" class="text-destructive">{{ p.words }}</p>
                <p v-for="(w, i) in h.warnings" :key="`w${i}`" class="t-text-secondary">{{ w.words }}</p>
                <label v-for="c in h.problems.length ? [] : changesOf(h)" :key="c.id" class="flex items-start gap-2">
                  <input type="checkbox" class="mt-1" :checked="ticked.has(c.id)" @change="toggle(c.id, ($event.target as HTMLInputElement).checked)" />
                  <span class="min-w-0 break-words">{{ c.label }}: <span class="t-text-muted">{{ c.from ?? "blank" }}</span> → {{ c.to }}</span>
                </label>
              </div>
            </template>
          </li>
        </ul>

        <p v-if="plan.homesNotInFile.length" class="type-meta">
          Not in this file:
          {{ plan.homesNotInFile.map((h) => `Unit ${h.unitNumber}${h.owners.length ? ` (${h.owners.join(", ")})` : ""}`).join(", ") }}. Left as is.
        </p>
        <p v-if="plan.ignoredColumns.length" class="type-meta">
          {{ plan.ignoredColumns.length }} column{{ plan.ignoredColumns.length === 1 ? " is" : "s are" }} not imported:
          {{ plan.ignoredColumns.map((c) => (c.sample.length ? `${c.header} (${c.sample.join(", ")})` : c.header)).join(", ") }}
        </p>
        <p v-if="balanceHomes.length" class="type-meta">
          Balances ({{ balanceHomes.length }} home{{ balanceHomes.length === 1 ? "" : "s" }}, {{ dollars(balanceTotal) }}) are kept with this import. Nothing is
          charged or credited now.
        </p>
      </template>
    </div>

    <template #footer>
      <template v-if="step === 'done'">
        <AppButton type="button" variant="outline" @click="isOpen = false">Close</AppButton>
        <AppButton type="button" data-testid="home-import-check-balances" @click="checkBalances">Check Balances</AppButton>
      </template>
      <template v-else-if="step === 'file'">
        <AppButton type="button" variant="outline" @click="isOpen = false">Cancel</AppButton>
      </template>
      <template v-else-if="step === 'columns'">
        <AppButton type="button" variant="outline" :disabled="checking" @click="reset">Back</AppButton>
        <AppButton type="button" :disabled="!mapReady || checking" @click="check(true)">Next</AppButton>
      </template>
      <template v-else>
        <AppButton type="button" variant="outline" :disabled="checking" @click="reset">Back</AppButton>
        <AppButton v-if="preview?.problemsCsv" type="button" variant="outline" @click="downloadProblems">Download Problems</AppButton>
        <AppButton type="button" :saving="saving.is()" saving-label="Importing…" :disabled="!canImport || checking" data-testid="home-import-run" @click="run">{{ importLabel }}</AppButton>
      </template>
    </template>
  </AppBottomSheet>
</template>
