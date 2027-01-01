<!--
  Compare — the old records on Past Years › Summary (docs/spec-past-books.md §8): paste or upload
  the old treasurer's totals, and see the homes that differ with why. It
  changes no label and no figure. Pasting is a desk job.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsMoney, errorOf, fdate } from "~/components/Bank/bank";
import { matchHomes, parseOldRecords, type CompareHome } from "#core/shared/bank/old-records";
import type { OpenFigure, ReportAnswer } from "./past-years";

const props = defineProps<{ orgId: string; report: ReportAnswer; units: ReadonlyArray<{ id: string; label: string }>; years: number[]; phone: boolean; /** The report read again; the editor waits for it. */ reread: () => Promise<unknown> }>();
const emit = defineEmits<{ open: [OpenFigure] }>();

const { confirm } = useConfirm();
const open = (v: OpenFigure) => emit("open", v);
const compare = computed(() => props.report.compare);
const editable = computed(() => props.report.canEditRecords && !props.report.closed && !props.phone);

const editing = ref(false);
const text = ref("");
const also = ref<number[]>([]);
const saving = useSaving();
const error = ref("");
const showAgreeing = ref(false);

const earlier = computed(() => props.years.filter((y) => y < props.report.year).sort((a, b) => b - a));
const parsed = computed(() => parseOldRecords(text.value));
const matched = computed(() => matchHomes(parsed.value.rows, props.units.map((u) => ({ id: u.id, unitNumber: u.label }))));
const shown = computed(() => (compare.value?.homes ?? []).filter((h) => showAgreeing.value || h.reason !== "agrees"));
const agreeing = computed(() => compare.value?.agree ?? 0);

async function readFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (file) text.value = await file.text();
}

async function put(year: number, oldRecords: { text: string; covers: number[] } | null) {
  error.value = "";
  try {
    await $fetch(`/api/org/past-books/years/${year}`, { method: "PUT", body: { orgId: props.orgId, oldRecords } });
    return true;
  } catch (e) {
    error.value = errorOf(e);
    return false;
  }
}

const save = () =>
  saving.run(async () => {
    if (!(await put(props.report.year, { text: text.value, covers: [...also.value, props.report.year] }))) return;
    toast.success("Old records saved");
    await props.reread();
    editing.value = false;
    text.value = "";
  });

async function remove() {
  const year = compare.value!.storedOn;
  const ok = await confirm({ title: "Remove the old records?", body: "The comparison goes. No label or figure changes.", confirmLabel: "Remove" });
  if (!ok) return;
  await saving.run("remove", async () => {
    if (await put(year, null)) await props.reread();
  });
}

const rowsOf = (h: CompareHome): OpenFigure => ({ title: `${h.label}, labelled bank rows`, figure: h.bank });
const openClue = (h: CompareHome) => emit("open", { title: "The payment in question", figure: { cents: h.clue!.cents, rows: [{ id: h.clue!.id, cents: h.clue!.cents }] } });
</script>

<template>
  <div class="space-y-4">
    <div v-if="!compare && !editing" class="ios-card">
      <AppEmptyState
        icon="lucide:scale"
        title="No old records yet"
        :description="phone ? 'Open on a computer to paste the old treasurer\'s spreadsheet.' : 'Set the old treasurer\'s totals beside the labelled bank rows. It changes nothing.'"
        size="sm"
      >
        <template v-if="editable" #actions><AppButton data-testid="compare-start" @click="editing = true">Paste Old Records</AppButton></template>
      </AppEmptyState>
    </div>

    <div v-if="editing" :ref="saving.root" class="ios-card p-4 space-y-3" data-testid="compare-editor">
      <div class="space-y-1">
        <Label for="py-old">One line per home: home, total paid, then dues and assessment if the sheet splits them</Label>
        <AppTextarea id="py-old" v-model="text" rows="10" class="font-mono" placeholder="4B, 9600.00" />
      </div>
      <div class="space-y-1">
        <Label for="py-old-file">Or choose a CSV file</Label>
        <input id="py-old-file" type="file" accept=".csv,.tsv,.txt" class="text-sm" @change="readFile">
      </div>
      <fieldset v-if="earlier.length" class="flex flex-wrap items-center gap-3 text-sm">
        <legend class="t-text-muted">These totals are for {{ report.year }} and also:</legend>
        <label v-for="y in earlier" :key="y" class="flex items-center gap-1">
          <input v-model="also" type="checkbox" :value="y">
          {{ y }}
        </label>
      </fieldset>
      <p v-if="text.trim()" class="text-sm t-text-muted" aria-live="polite" data-testid="compare-preview">
        {{ parsed.rows.length }} {{ parsed.rows.length === 1 ? "home" : "homes" }} read<template v-if="matched.unmatched.length">; no home matches {{ matched.unmatched.join(", ") }}</template>.
        <template v-if="parsed.problems.length"> Line {{ parsed.problems[0]!.line }}: {{ parsed.problems[0]!.problem }}</template>
      </p>
      <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton variant="ghost" @click="editing = false">Cancel</AppButton>
        <AppButton :saving="saving.is()" :disabled="!parsed.rows.length || !!parsed.problems.length" data-testid="compare-save" @click="save">Compare</AppButton>
      </div>
    </div>

    <template v-if="compare">
      <p class="text-sm t-text" data-testid="compare-facts">
        {{ agreeing }} {{ agreeing === 1 ? "home agrees" : "homes agree" }}, <strong>{{ compare.differ }} {{ compare.differ === 1 ? "differs" : "differ" }}</strong>.
        Old records total {{ centsMoney(compare.oldTotalCents) }}; labelled owner money <PastBooksAmount :figure="compare.labelled" title="Labelled owner money" @open="open" />; not yet labelled
        <PastBooksAmount :figure="compare.notLabelled" title="Not yet labelled" @open="open" />.
      </p>
      <p class="type-meta t-text-muted">
        Covers {{ compare.covers.join(" and ") }}<template v-if="compare.enteredAt">, pasted {{ fdate(compare.enteredAt.slice(0, 10)) }}</template><template v-if="compare.enteredByName"> by {{ compare.enteredByName }}</template>. It changes no label or figure.
      </p>
      <div class="ios-card p-4 space-y-2">
        <p v-if="!shown.length" class="text-sm t-text-muted">Every home agrees.</p>
        <ul v-else class="divide-y">
          <li v-for="h in shown" :key="h.unitId ?? h.label" class="py-2 space-y-1" data-testid="compare-home">
            <div class="flex flex-wrap items-baseline justify-between gap-x-4">
              <span class="t-text font-medium">{{ h.label }}</span>
              <span class="text-sm tabular-nums t-text-muted">
                Old {{ h.oldCents == null ? "—" : centsMoney(h.oldCents) }} · Bank <PastBooksAmount :figure="h.bank" :title="rowsOf(h).title" @open="open" />
                <template v-if="h.differenceCents"> · {{ h.differenceCents > 0 ? "+" : "" }}{{ centsMoney(h.differenceCents) }}</template>
              </span>
            </div>
            <p class="text-sm t-text" data-testid="compare-reason">
              {{ h.words }}
              <AppButton v-if="h.clue" variant="link" size="sm" class="h-auto p-0" @click="openClue(h)">Show It</AppButton>
            </p>
            <p v-if="h.split" class="type-meta t-text-muted">
              Dues: old {{ h.split.oldDuesCents == null ? "—" : centsMoney(h.split.oldDuesCents) }}, bank {{ h.split.bankDuesCents == null ? "not split yet" : centsMoney(h.split.bankDuesCents) }}.
              Assessment: old {{ h.split.oldAssessmentCents == null ? "—" : centsMoney(h.split.oldAssessmentCents) }}, bank {{ h.split.bankAssessmentCents == null ? "not split yet" : centsMoney(h.split.bankAssessmentCents) }}.
              <span v-if="h.split.forAccountant" class="text-info">For the accountant.</span>
            </p>
          </li>
        </ul>
        <AppButton v-if="agreeing" variant="ghost" size="sm" :aria-expanded="showAgreeing" data-testid="show-agreeing" @click="showAgreeing = !showAgreeing">
          {{ showAgreeing ? "Hide" : "Show" }} {{ agreeing }} That {{ agreeing === 1 ? "Agrees" : "Agree" }}
        </AppButton>
      </div>
      <p v-if="error && !editing" class="text-sm text-destructive" role="alert">{{ error }}</p>
      <div class="flex flex-wrap gap-2">
        <AppButton as-child variant="outline" size="sm"><a :href="`/api/org/past-books/years/${report.year}/summary.csv?orgId=${encodeURIComponent(orgId)}&part=compared`" download>Download Comparison CSV</a></AppButton>
        <template v-if="editable">
          <AppButton v-if="!editing" variant="ghost" size="sm" data-testid="compare-again" :disabled="saving.is('remove')" @click="editing = true">Paste Again</AppButton>
          <AppButton variant="ghost" size="sm" :saving="saving.is('remove')" saving-label="Removing…" data-testid="compare-remove" @click="remove">Remove Old Records</AppButton>
        </template>
      </div>
    </template>
  </div>
</template>
