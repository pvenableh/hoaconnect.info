<!--
  SummaryPart — Past Years › Summary (docs/plan-past-years-simpler.md, change
  3): the year's tools, its figures with the loan money (`Summary`), the homes
  (`Homes`) and the comparison with the old records (`Compare`), each under its
  own heading, with a jump to the last two from the top. A helper gets no "Into
  the books" card.

  The page makes one read for all three, the year's report, on each visit, and
  one for both "Into the books" cards once the report is shown.
-->
<script setup lang="ts">
import { errorOf } from "~/components/Bank/bank";
import type { OpenFigure, ReportAnswer, YearAnswer } from "./past-years";
import { useIntoBooks } from "./use-into-books";

const props = defineProps<{
  data: YearAnswer;
  orgId: string;
  /** The year picked; `data` is the last one read, so it trails while the next loads. */
  year: number;
  startDate: string | null;
  helper: boolean;
  phone: boolean;
  /** The years in Past Years, for what the old records cover. */
  years: number[];
  sharedSpan: string | null;
  /** The year read again, after a close. */
  reread: () => Promise<unknown>;
}>();
/** A row behind a total, to open on Rows (of its own year). */
const emit = defineEmits<{ row: [id: string, year: number | undefined] }>();

const report = ref<ReportAnswer | null>(null);
const failed = ref("");
const figureShown = ref<OpenFigure | null>(null);
let reading = 0;

async function load() {
  const mine = ++reading;
  failed.value = "";
  const year = props.year;
  try {
    const r = await $fetch<ReportAnswer>(`/api/org/past-books/years/${year}/summary`, { query: { orgId: props.orgId } });
    if (mine === reading) report.value = r;
  } catch (e) {
    if (mine === reading) failed.value = errorOf(e);
  }
}
watch(() => props.year, () => {
  report.value = null;
  void load();
}, { immediate: true });
const shown = computed(() => (report.value?.year === props.year ? report.value : null));
defineExpose({ reload: load });

const books = useIntoBooks(() => props.orgId, () => props.year);
watch(() => (shown.value && !props.helper ? shown.value.year : null), (year) => {
  if (year == null) return;
  books.answer = null;
  void books.load();
}, { immediate: true });

const homesHeading = ref<HTMLElement | null>(null);
const compareHeading = ref<HTMLElement | null>(null);
function jumpTo(heading: HTMLElement | null) {
  heading?.scrollIntoView?.({ block: "start" });
  heading?.focus({ preventScroll: true });
}

function openRow(id: string) {
  const year = report.value?.rows[id]?.year;
  figureShown.value = null;
  emit("row", id, year);
}
const headingClass = "type-section t-text scroll-mt-[calc(var(--app-chrome-h,4rem)+0.5rem)]";
</script>

<template>
  <div class="space-y-4" data-testid="summary-part">
    <PastBooksYearTools
      :data="data"
      :org-id="orgId"
      :start-date="startDate"
      :helper="helper"
      :downloads="!!shown"
      :shared-span="sharedSpan"
      :reread="reread"
    />
    <p v-if="failed" class="text-sm text-destructive" role="alert">{{ failed }} <AppButton variant="link" size="sm" class="h-auto p-0" @click="load">Try Again</AppButton></p>
    <div v-else-if="!shown" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the summary" /></div>
    <template v-else>
      <nav class="flex flex-wrap items-center gap-x-4 text-sm" aria-label="On this page" data-testid="summary-jumps">
        <span class="t-text-muted">Go to</span>
        <AppButton variant="link" size="sm" class="h-auto min-h-11 sm:min-h-0 p-0" data-testid="jump-homes" @click="jumpTo(homesHeading)">Homes</AppButton>
        <AppButton variant="link" size="sm" class="h-auto min-h-11 sm:min-h-0 p-0" data-testid="jump-compare" @click="jumpTo(compareHeading)">Old Records</AppButton>
      </nav>

      <section class="space-y-4" aria-labelledby="past-figures" data-testid="summary-figures">
        <h2 id="past-figures" tabindex="-1" :class="headingClass">The year's figures</h2>
        <PastBooksSummary :report="shown" :org-id="orgId" :reread="load" @open="figureShown = $event" />
        <PastBooksIntoBooks v-if="!helper" :key="`funds-${shown.year}`" :org-id="orgId" :year="shown.year" part="funds" :books="books" />
      </section>

      <section class="space-y-4 pt-2" aria-labelledby="past-homes" data-testid="summary-homes">
        <h2 id="past-homes" ref="homesHeading" tabindex="-1" :class="headingClass">Homes</h2>
        <PastBooksHomes :report="shown" :phone="phone" @open="figureShown = $event" />
        <PastBooksIntoBooks v-if="!helper" :key="`homes-${shown.year}`" :org-id="orgId" :year="shown.year" part="homes" :books="books" />
      </section>

      <section class="space-y-4 pt-2" aria-labelledby="past-compare" data-testid="summary-compare">
        <h2 id="past-compare" ref="compareHeading" tabindex="-1" :class="headingClass">Compare with your old records</h2>
        <PastBooksCompare :key="shown.year" :org-id="orgId" :report="shown" :units="data.units" :years="years" :phone="phone" :reread="load" @open="figureShown = $event" />
      </section>

      <PastBooksFigureSheet :shown="figureShown" :rows="shown.rows" @close="figureShown = null" @open="openRow" />
    </template>
  </div>
</template>
