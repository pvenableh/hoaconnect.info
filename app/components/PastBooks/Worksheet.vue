<!--
  Worksheet — Money › Bank › Past Years (docs/spec-past-books.md §14): the
  years with how far each is labelled, and for one year its past rows (views,
  filters, the inline editor, bulk labelling), its summary, its grid of homes
  and the comparison with the old records; the statement upload for those who
  may (§11). Nothing here goes into the books.

  Review with the Assistant (PB.8a) sends the selected rows, or the view's
  rows not yet labelled, and shows its suggestions to accept, edit or reject;
  only for those the assistant is on for (`useAiAccess`).

  Past books helpers (PB.11): admins, the President, the Treasurer and the
  Secretary see the Helpers section. A helper (an active member with a grant
  that holds) sees Rows, Summary, Homes and Compare only, leaves notes on rows,
  and at the suggest level labels rows as suggestions. Admins, the President,
  the Treasurer and the Secretary confirm those (a property manager too, once
  the board's switch is on; PB.11a). Anyone who reads may leave notes.

  Questions put to a named person (§14.5) are read beside the years list and
  never hold it up: "Waiting for you", "Open questions" and the Ask sheet. An
  asker asks from a row or from ticked rows, in a closed year too (there the
  ticks do nothing else); "See the Row" shows a question's rows.

  The header is Upload Statements and a ⋯ menu; the year bar is `YearBar`, the
  rows `RowList`, and the year's downloads and Close Year `YearTools`, in
  Summary (docs/plan-past-years-simpler.md).

  Desk keys, on a focused row: ↑/↓ rows, Enter opens, `h` home, `c` category,
  Space selects, ⌘↩ saves and opens the next, Escape closes. The phone labels
  in a sheet and confirms suggestions; selecting is a desk job.

  On a wide screen the form stays beside the rows (`side`,
  docs/plan-past-years-labelling-speed.md): the open row's, else the ticked
  rows', else who the money was with. Narrower, the bulk form docks at the
  bottom of the window and one row opens under itself.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { useMediaQuery } from "@vueuse/core";
import { accountLabel, errorOf, fdate, money, reasonOf } from "~/components/Bank/bank";
import { financeLevelOf } from "#core/shared/finance/levels";
import { isOpenHelperSuggestion } from "#core/shared/bank/past-helpers";
import { HOME_KINDS, singleHomeOf } from "#core/shared/bank/row-lines";
import { monthSharedText, monthSpan, monthSpans } from "#core/shared/bank/past-sharing";
import type { HeaderMoreItem } from "~/components/App/header-types";
import type { RateDraft } from "#core/shared/bank/past-questions";
import type { PastAccountsAnswer } from "./past-books";
import { questionRowText } from "#core/shared/bank/open-questions";
import { openByRow, questionOnlyText, type OpenQuestion } from "./open-questions";
import { useOpenQuestions } from "./use-open-questions";
import { useTransactionFiles } from "./use-transaction-files";
import {
  emptyFilters, namesOf, stateOf, suggestedRowLines, throughMark, toCents, visibleRows,
  type OpenFigure, type PastRow, type ReportAnswer, type RowNote, type ReviewAnswer, type ReviewSuggestionWire, type RowLine, type SayResult, type SplitAnswer, type ViewKey, type YearAnswer, type YearsAnswer, type wireLine,
} from "./past-years";

type Wire = ReturnType<typeof wireLine>;

const { selectedOrgId, isAdmin } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const route = useRoute();
const router = useRouter();
const { modules } = useModules();
const { confirm } = useConfirm();
const phone = usePhoneLayout();
/** Room for the form beside the rows. */
const wide = useMediaQuery("(min-width: 1200px)");
const { can: canUseAi } = useAiAccess();

const years = ref<YearsAnswer | null>(null);
const data = ref<YearAnswer | null>(null);
const past = ref<PastAccountsAnswer | null>(null);
const chosen = ref<number | null>(null);
const loading = ref(true);
const failed = ref("");
/** Why the read failed, when the server said so. */
const failedReason = ref<string | null>(null);

const view = ref<ViewKey>("all");
const filters = reactive(emptyFilters());
const limit = ref(200);
const selected = ref<string[]>([]);
const openId = ref<string | null>(null);
const bulkOpen = ref(false);
/** One write at a time here: "lines", "clear", "bulk", "split", "review", or a row's `confirm:<id>`. */
const saving = useSaving();
const serverError = ref("");
const uploadOpen = ref(false);
/** Load Earlier Records: a reference ledger from the old system (PB.7a). */
const referenceOpen = ref(false);
const statementsShown = ref(false);
/** The Helpers section (PB.11), for those who may grant. */
const helpersShown = ref(false);
/** Questions put away for this visit (Q2): "Ask Me Later" and "I don't know". */
const putAway = ref(new Set<string>());
/** A rate an answered question starts the rate form with. */
const rateDraft = shallowRef<RateDraft | null>(null);
/** The row whose notes are open (PB.11). */
const notesId = ref<string | null>(null);
/** Split by Fund's proposal for the selected rows, until confirmed or put away. */
const splitShown = ref<SplitAnswer | null>(null);
const splitting = ref(false);
/** The assistant's suggestions (PB.8a), until accepted, rejected or put away. */
const reviewShown = ref<ReviewAnswer | null>(null);
const reviewing = ref(false);
/** A suggestion being edited: the row's editor starts from it. */
const editSeed = ref<ReviewSuggestionWire | null>(null);
/** Only the latest read is shown. */
let reading = 0;

const orgQuery = () => ({ orgId: selectedOrgId.value });

// ── Questions about past finances (§14.5) ──

const questions = useOpenQuestions(selectedOrgId);
const rowFiles = useTransactionFiles(selectedOrgId);
/** The Open questions section. */
const questionsShown = ref(false);
const questionCount = computed(() => questions.answer?.questions.filter((q) => q.state !== "closed").length ?? 0);
/** Helpers opens with its Add a Helper sheet. */
watch(() => questions.helperStart, (start) => {
  if (start) helpersShown.value = true;
});
function toggleHelpers() {
  helpersShown.value = !helpersShown.value;
  if (!helpersShown.value) questions.helperStart = null;
}

/** Back to the question a form was left on, to give someone access. */
async function backToQuestion() {
  const from = questions.parked;
  questions.parked = null;
  questions.helperStart = null;
  if (!from) return;
  if ("ask" in from) return void (questions.asking = from.ask);
  if (!questions.answer?.waiting.includes(from.pass)) questionsShown.value = true;
  await nextTick();
  const card = document.querySelector<HTMLElement>(`[data-question-card="${CSS.escape(from.pass)}"]`);
  card?.scrollIntoView?.({ block: "center" });
  card?.querySelector<HTMLElement>("[data-question-words]")?.focus({ preventScroll: true });
}

/** Given access: they are the person chosen, and the question comes back. */
function accessGiven(memberId: string) {
  const from = questions.parked;
  if (!from) return;
  if ("pass" in from) questions.drafts[`${from.pass}:pass`] = memberId;
  else {
    const draft = questions.drafts[from.ask];
    if (typeof draft === "object") draft.memberId = memberId;
  }
  void backToQuestion();
}

// ── A link to one question (§14.5, the bell) ──

/** Asked for by the address, until it is shown or found not to be there. */
const wanted = ref("");
const linkMissing = ref(false);
watch(() => route.query.question, async (value) => {
  const id = typeof value === "string" ? value : "";
  if (!id) return;
  linkMissing.value = false;
  wanted.value = "";
  // Read again: the bell may be pressed while this page is open.
  await questions.load();
  wanted.value = id;
}, { immediate: true });

/** Opens the place that holds it, then scrolls to it and focuses its words. */
async function showLinked() {
  const id = wanted.value;
  wanted.value = "";
  const q = questions.byId(id);
  const helper = !!helperView.value;
  const waits = !!questions.answer?.waiting.includes(id);
  // A helper has no Open questions list: waiting, or among their earlier ones.
  const held = !!q && (!helper || waits || (q.askedFor.isMe && q.state !== "open"));
  if (held) {
    if (!helper) questionsShown.value = !waits;
    questions.linked = id;
    await nextTick();
    await nextTick();
    const card = document.querySelector<HTMLElement>(`[data-question-section] [data-question-card="${CSS.escape(id)}"]`);
    card?.scrollIntoView?.({ block: "center" });
    card?.querySelector<HTMLElement>("[data-question-words]")?.focus({ preventScroll: true });
    questions.linked = null;
  } else {
    // Pressed from far down the page, the line at the top would not be seen.
    linkMissing.value = true;
    await nextTick();
    document.querySelector('[data-testid="question-missing"]')?.scrollIntoView?.({ block: "center" });
  }
  const { question: _shown, ...rest } = route.query;
  void router.replace({ query: rest });
}

// ── Questions on rows (§14.5) ───────────────────────────────────────────────

/** An asker may put a question about these rows: never earlier records. */
const canAskRows = computed(() => !!questions.answer?.ready && questions.answer.canAsk && data.value?.source !== "reference_ledger");
/** Onto the year's own rows, never copies: labelling changes them in place. */
watchEffect(() => {
  const byRow = openByRow(questions.answer?.questions ?? []);
  for (const row of data.value?.rows ?? []) {
    const list = byRow.get(row.id);
    if (list) row.questions = list;
    else if (row.questions) delete row.questions;
  }
});
const askAbout = (list: readonly PastRow[]) => questions.askAbout(list.map((r) => ({ id: r.id, text: questionRowText(r) })));
/** Asked about the ticked rows: the ticks are done with. */
function asked(rowIds: string[]) {
  if (rowIds.length === selected.value.length && rowIds.every((id) => selected.value.includes(id))) selected.value = [];
}

/** What the `only` chip says, from what set it. */
const onlyText = ref("");
/** A question's rows and their years, to say where the rest are. */
const onlyRows = ref<Array<{ id: string; year: number }>>([]);
const otherYears = computed(() => {
  const count = new Map<number, number>();
  for (const r of onlyRows.value) if (r.year !== chosen.value) count.set(r.year, (count.get(r.year) ?? 0) + 1);
  return [...count].sort((a, b) => a[0] - b[0]).map(([year, n]) => ({ year, n }));
});
watch(() => filters.only, (only) => {
  if (only) return;
  onlyText.value = "";
  onlyRows.value = [];
});

/** Another year of the question's rows: the filter stays. */
async function showYear(year: number) {
  if (year === chosen.value) return;
  chosen.value = year;
  void router.replace({ query: { ...route.query, year: String(year) } });
  reset();
  report.value = null;
  try {
    await loadYear(year);
  } catch (e) {
    toast.error(errorOf(e));
  }
}

/** See the Row: the Rows list narrowed to the question's rows, from its first year. */
async function seeQuestion(q: OpenQuestion) {
  const here = q.rows.flatMap((r) => (r.status === "here" && r.rowId && r.year != null ? [{ id: r.rowId, year: r.year }] : []));
  if (!here.length) return;
  section.value = "rows";
  await showYear(Math.min(...here.map((r) => r.year)));
  view.value = "all";
  onlyRows.value = here;
  onlyText.value = questionOnlyText(q.question);
  Object.assign(filters, emptyFilters(), { only: here.map((r) => r.id).join(",") });
  void bringUp();
}
watch(() => questions.seeing, (q) => {
  if (!q) return;
  questions.seeing = null;
  void seeQuestion(q);
});

// ── Summary, homes and compare ──────────────────────────────────────────────

const SECTIONS = [
  { value: "rows", label: "Rows" },
  { value: "summary", label: "Summary" },
  { value: "homes", label: "Homes" },
  { value: "compare", label: "Compare" },
  { value: "rates", label: "Rates" },
  { value: "owners", label: "Owners" },
];
/** Sections that read the year's report. */
const REPORT_SECTIONS = new Set(["summary", "homes", "compare"]);
/** A helper reads rows, the summary, the homes and the compare; nothing else. */
const HELPER_SECTIONS = new Set(["rows", "summary", "homes", "compare"]);
const section = ref("rows");
const report = ref<ReportAnswer | null>(null);
const reportFailed = ref("");
const figureShown = ref<OpenFigure | null>(null);
let reportRead = 0;

/** Read on each visit, so a relabel shows at once. */
async function loadReport() {
  const mine = ++reportRead;
  reportFailed.value = "";
  if (!REPORT_SECTIONS.has(section.value) || chosen.value == null) return;
  const year = chosen.value;
  try {
    const r = await $fetch<ReportAnswer>(`/api/org/past-books/years/${year}/summary`, { query: orgQuery() });
    if (mine === reportRead) report.value = r;
  } catch (e) {
    if (mine === reportRead) reportFailed.value = errorOf(e);
  }
}
const shownReport = computed(() => (report.value?.year === chosen.value ? report.value : null));
watch(section, () => {
  report.value = null;
  void loadReport();
});

/** A row behind a total, opened on the Rows tab (of its own year). */
async function openFromFigure(id: string) {
  const year = report.value?.rows[id]?.year;
  figureShown.value = null;
  section.value = "rows";
  if (year && year !== chosen.value) {
    chosen.value = year;
    reset();
    await loadYear(year);
  }
  view.value = "all";
  Object.assign(filters, emptyFilters());
  await nextTick();
  const at = visible.value.findIndex((r) => r.id === id);
  if (at < 0) return;
  limit.value = Math.max(limit.value, at + 1);
  await nextTick();
  await open(id);
  rowEl(id)?.scrollIntoView?.({ block: "center" });
}

async function loadYear(year: number) {
  const mine = ++reading;
  const r = await $fetch<YearAnswer>(`/api/org/past-books/years/${year}`, { query: orgQuery() });
  if (mine !== reading) return;
  data.value = r;
}

/** A year closed or reopened: its rows, its years list and its report read again. */
const refreshYear = () => load(true);

async function load(keepYear = false) {
  if (!selectedOrgId.value) return;
  // Beside the years list, and never awaited by it.
  void questions.load();
  failed.value = "";
  failedReason.value = null;
  if (!keepYear) loading.value = true;
  try {
    const list = await $fetch<YearsAnswer>("/api/org/past-books/years", { query: orgQuery() });
    years.value = list;
    const had = keepYear && list.years.some((y) => y.year === chosen.value);
    const asked = Number(route.query.year);
    if (!had) chosen.value = (list.years.find((y) => y.year === asked) ?? list.years.find((y) => y.rows) ?? list.years[0])?.year ?? null;
    if (chosen.value != null) await loadYear(chosen.value);
    else data.value = null;
    await loadReport();
    past.value = list.canUpload ? await $fetch<PastAccountsAnswer>("/api/org/past-books/accounts", { query: orgQuery() }) : null;
  } catch (e) {
    failed.value = errorOf(e);
    failedReason.value = reasonOf(e);
  } finally {
    loading.value = false;
  }
}

function reset() {
  splitShown.value = null;
  reviewShown.value = null;
  editSeed.value = null;
  selected.value = [];
  openId.value = null;
  bulkOpen.value = false;
  serverError.value = "";
  limit.value = 200;
}
// After the read and the page: a failed read waits for Try Again.
watch([wanted, loading, () => questions.answer, () => questions.failed], () => {
  if (wanted.value && !loading.value && years.value && questions.answer && !questions.failed) void showLinked();
}, { flush: "post" });
watch(selectedOrgId, () => {
  linkMissing.value = false;
  reset();
  section.value = "rows";
  report.value = null;
  questionsShown.value = false;
  Object.assign(filters, emptyFilters());
  data.value = null;
  void load();
}, { immediate: true });

async function chooseYear(year: number) {
  chosen.value = year;
  // The year stays on a reload.
  void router.replace({ query: { ...route.query, year: String(chosen.value) } });
  reset();
  Object.assign(filters, emptyFilters());
  report.value = null;
  try {
    await Promise.all([loadYear(year), loadReport()]);
  } catch (e) {
    toast.error(errorOf(e));
  }
}

// ── What is shown ───────────────────────────────────────────────────────────

const rows = computed(() => data.value?.rows ?? []);
const names = computed(() => namesOf(data.value ?? { units: [], funds: [], vendors: [] }));
const closed = computed(() => data.value?.state === "closed");
const editable = computed(() => !!data.value?.canLabel && !closed.value);
/** A helper's suggestion is confirmed by fewer people than label (PB.11a). */
const confirmsHelper = computed(() => !!data.value?.canConfirmHelper && !closed.value);
/** In a month shared with owners a labelled row is read only; one with nothing confirmed takes one label (docs/spec-finance-year-parts.md §4.2). */
const lockedMonths = computed(() => new Set(data.value?.lockedMonths ?? []));
const rowShared = (r: PastRow) => lockedMonths.value.has(r.date.slice(0, 7));
const rowLocked = (r: PastRow) => rowShared(r) && r.lines.some((l) => l.confirmed);
const lockedWhy = (r: PastRow) => (rowLocked(r) ? monthSharedText([r.date.slice(0, 7)]) : null);
/** Said above the form of a row that can be labelled only once. */
const onceText = (list: readonly PastRow[]) => {
  const months = list.filter((r) => rowShared(r) && !rowLocked(r)).map((r) => r.date.slice(0, 7));
  return months.length && editable.value
    ? `Owners already see ${monthSpans(months)}. ${list.length === 1 ? "This row" : "A row there"} can be labelled once, and it is recorded. To change it later, shorten the sharing.`
    : null;
};
const rowEditable = (r: PastRow) => editable.value && !rowLocked(r);
/** The shared months from the first with rows: the ones the board is told about. */
const sharedSeen = computed(() => {
  const first = rows.value.map((r) => r.date.slice(0, 7)).sort()[0];
  return first ? [...lockedMonths.value].filter((m) => m >= first).sort() : [];
});
const sharedSpan = computed(() => (sharedSeen.value.length ? monthSpan(sharedSeen.value[0]!, sharedSeen.value.at(-1)!) : null));
const lockedEverywhere = computed(() => (years.value?.years ?? []).flatMap((y) => y.lockedMonths ?? []));
/** Here as a past books helper only (PB.11). */
const helperView = computed(() => data.value?.helper ?? years.value?.helper ?? null);
const sections = computed(() => (helperView.value ? SECTIONS.filter((s) => HELPER_SECTIONS.has(s.value)) : SECTIONS));
/** A helper may suggest on a row with nothing confirmed on it, in an open year. */
const suggestMode = computed(() => !editable.value && !!data.value?.canSuggest && !closed.value);
const suggestable = (r: PastRow) => suggestMode.value && !rowShared(r) && ["unlabelled", "suggested"].includes(stateOf(r));
const canNote = computed(() => !!data.value?.canNote);
const toggleNotes = (id: string) => (notesId.value = notesId.value === id ? null : id);
/** Closed from its own panel: back to the row's button, or the row where it has none. */
function closeNotes(id: string) {
  notesId.value = null;
  void nextTick(() => (rowEl(id)?.querySelector<HTMLElement>("[data-row-note-or-ask]") ?? rowEl(id))?.focus());
}
function noteAdded(row: PastRow, note: RowNote) {
  row.notes = [...(row.notes ?? []), note];
}
/** In a closed year an asker ticks too, only to ask. */
const askOnly = computed(() => closed.value && canAskRows.value);
const selectable = computed(() => (editable.value || askOnly.value) && !phone.value);
const tickable = (r: PastRow) => askOnly.value || !rowLocked(r);
/** The form sits beside the rows. */
const side = computed(() => wide.value && !phone.value && (editable.value || suggestMode.value));

/** Rows whose money moved through another fund's account, with the note each shows. */
const marks = computed(() => {
  const year = data.value;
  return new Map(year ? year.rows.flatMap((r) => { const mark = throughMark(r, year, accountLabel); return mark ? [[r.id, mark] as const] : []; }) : []);
});
const markOf = (r: PastRow) => marks.value.get(r.id) ?? null;
/** What each row of the list is shown as. */
const rowProps = (r: PastRow) => ({
  row: r,
  names: names.value,
  through: markOf(r),
  phone: phone.value,
  editable: rowEditable(r),
  // A closed year's rows open to read only, as a shared month's do.
  locked: closed.value || rowLocked(r),
  confirmsHelper: confirmsHelper.value && !rowLocked(r),
  suggestable: suggestable(r),
  canNote: canNote.value,
  canAsk: canAskRows.value,
  notesOpen: notesId.value === r.id,
  fileCount: rowFiles.ofRow(r.id).length,
  canAttach: rowFiles.canAttach,
  selectable: selectable.value && tickable(r),
  selected: selected.value.includes(r.id),
  open: openId.value === r.id,
  saving: saving.is(`confirm:${r.id}`),
});
const visible = computed(() => visibleRows(rows.value, view.value, filters, names.value));
const shown = computed(() => visible.value.slice(0, limit.value));
watch([view, filters], () => {
  splitShown.value = null;
  selected.value = [];
  openId.value = null;
  limit.value = 200;
});

// ── Selection ───────────────────────────────────────────────────────────────

/** Beside the rows, ticking puts the open row's form away for the ticked rows'. */
watch(selected, (now) => {
  if (!side.value || !now.length || !openId.value || saving.active.value) return;
  openId.value = null;
  serverError.value = "";
});
const selectedRows = computed(() => rows.value.filter((r) => selected.value.includes(r.id)));
const selectedText = computed(() => {
  const list = selectedRows.value;
  const total = money(list.reduce((s, r) => s + Math.abs(toCents(r.amount)), 0) / 100);
  const way = list.every((r) => r.amount > 0) ? " in" : list.every((r) => r.amount < 0) ? " out" : "";
  return `${list.length.toLocaleString("en-US")} ${list.length === 1 ? "row" : "rows"} · ${total}${way}`;
});
/** One form for rows of the same direction: ticking more keeps what was chosen. */
const bulkKey = computed(() => [...new Set(selectedRows.value.map((r) => Math.sign(r.amount)))].sort().join());
/** What the panel (beside) or the dock (below) holds. */
const docked = computed<"split" | "row" | "bulk" | null>(() => {
  if (splitShown.value) return "split";
  if (side.value && openRow.value) return "row";
  return selectable.value && selectedRows.value.length && (side.value || bulkOpen.value) ? "bulk" : null;
});
function closeBulk() {
  if (side.value) selected.value = [];
  bulkOpen.value = false;
}
const panelClass = "col-start-2 row-start-1 row-span-2 sticky top-[calc(var(--app-chrome-h,4rem)+0.5rem)] max-h-[calc(100dvh-var(--app-chrome-h,4rem)-var(--app-dock-h,5.5rem)-var(--safe-bottom,0px)-1.5rem)] self-start overflow-y-auto";
const rowList = shallowRef<{ selectEvery: () => void; bringUp: () => Promise<void> } | null>(null);
const setRowList = (el: unknown) => (rowList.value = el as never);
/** Back to the top of the list. */
const bringUp = async () => {
  await nextTick();
  await rowList.value?.bringUp();
};
function openBulk() {
  openId.value = null;
  serverError.value = "";
  splitShown.value = null;
  bulkOpen.value = true;
}

// ── Split by Fund (§6.2) ────────────────────────────────────────────────────

/** The fund lines the past rates give the selected owner payments; nothing is saved until confirmed. */
async function splitSelected() {
  if (splitting.value) return;
  splitting.value = true;
  bulkOpen.value = false;
  openId.value = null;
  serverError.value = "";
  try {
    splitShown.value = await $fetch<SplitAnswer>("/api/org/past-books/rows/split-by-fund", { method: "POST", body: { orgId: selectedOrgId.value, rowIds: [...selected.value] } });
  } catch (e) {
    splitShown.value = null;
    toast.error(errorOf(e));
  } finally {
    splitting.value = false;
  }
}

/** One request for every proposed row (`lines/bulk`). */
async function confirmSplit() {
  const answer = splitShown.value;
  if (!answer?.rows.length) return;
  const body = { orgId: selectedOrgId.value, rows: answer.rows.map((r) => ({ rowId: r.rowId, lines: r.lines })) };
  // A refusal shows in the card (and as a toast, from `send`).
  if (!(await send("split", "/api/org/past-books/lines/bulk", "POST", body))) return;
  toast.success(`${answer.rows.length} ${answer.rows.length === 1 ? "row" : "rows"} split by fund`);
  splitShown.value = null;
  selected.value = [];
}
const splitRowName = (id: string) => {
  const r = rows.value.find((x) => x.id === id);
  return r ? `${fdate(r.date)} ${r.name}` : "A row";
};

// ── Review with the Assistant (PB.8a) ───────────────────────────────────────

/** An admin, the Treasurer or the Secretary (`canUpload`), the year open, and the assistant on for them here. */
const canReview = computed(() => !!data.value?.canUpload && editable.value && canUseAi("assistant"));
/** The selection, or the view's rows not yet labelled. */
const reviewIds = computed(() =>
  // Rows in shared months are not sent to the assistant.
  rows.value.filter((r) => !rowShared(r) && (selected.value.length ? selected.value.includes(r.id) : visible.value.includes(r) && ["unlabelled", "suggested"].includes(stateOf(r)))).map((r) => r.id),
);

/** Why the assistant could not review, in words the board can act on. */
function reviewErrorOf(e: unknown): string {
  const data = (e as { data?: { data?: { why?: string; error?: string } } }).data?.data;
  if (data?.why === "feature_off" || data?.why === "locked") return "The assistant is off in this community.";
  if (data?.why) return "The assistant is not on for you here.";
  if (data?.error === "member_cap") return "You have used this month's assistant allowance. Try next month.";
  return errorOf(e);
}

// allow-ai-mark: the paid presses carry the mark where they are: Say it in a sentence in Questions.vue, Review with the Assistant in its ⋯ menu row (`spendsAi`, AppHeaderMore).
/** "Say it in a sentence" on a question (Q3): who may ask is who may review. */
async function sayIt(sentence: string, questions: Array<{ kind: string; rowIds: string[] }>): Promise<SayResult> {
  try {
    return await $fetch<SayResult>("/api/org/past-books/say", { method: "POST", body: { orgId: selectedOrgId.value, year: chosen.value, sentence, questions } });
  } catch (e) {
    return { error: reviewErrorOf(e) };
  }
}

async function review() {
  if (reviewing.value || !reviewIds.value.length || chosen.value == null) return;
  reviewing.value = true;
  bulkOpen.value = false;
  splitShown.value = null;
  openId.value = null;
  serverError.value = "";
  try {
    reviewShown.value = await $fetch<ReviewAnswer>("/api/org/past-books/review", { method: "POST", body: { orgId: selectedOrgId.value, year: chosen.value, rowIds: reviewIds.value } });
  } catch (e) {
    toast.error(reviewErrorOf(e));
  } finally {
    reviewing.value = false;
  }
}

const dropSuggestions = (ids: readonly string[]) => {
  if (!reviewShown.value) return;
  const left = reviewShown.value.suggestions.filter((s) => !ids.includes(s.rowId));
  reviewShown.value = left.length || reviewShown.value.lookAt.length ? { ...reviewShown.value, suggestions: left } : null;
};

/** One request for every accepted row (`lines/bulk`); the lines keep the assistant's mark and reason. */
async function acceptReview(rowIds: string[]) {
  const chosenOnes = (reviewShown.value?.suggestions ?? []).filter((s) => rowIds.includes(s.rowId) && !s.problem);
  if (!chosenOnes.length) return;
  const body = { orgId: selectedOrgId.value, rows: chosenOnes.map((s) => ({ rowId: s.rowId, lines: s.lines })) };
  if (!(await send("review", "/api/org/past-books/lines/bulk", "POST", body))) return;
  toast.success(`${chosenOnes.length} ${chosenOnes.length === 1 ? "row" : "rows"} labelled`);
  dropSuggestions(chosenOnes.map((s) => s.rowId));
  selected.value = [];
}

/** The row's editor, starting from the suggestion; saving it confirms the person's version. */
async function editSuggestion(rowId: string) {
  const s = reviewShown.value?.suggestions.find((x) => x.rowId === rowId);
  if (!s) return;
  editSeed.value = s;
  await showRow(rowId);
}

/** A row named by the review, opened in the list (shown past the page limit if need be). */
async function showRow(id: string) {
  const at = visible.value.findIndex((r) => r.id === id);
  if (at < 0) {
    view.value = "all";
    Object.assign(filters, emptyFilters());
    await nextTick();
  }
  const where = visible.value.findIndex((r) => r.id === id);
  if (where >= 0) limit.value = Math.max(limit.value, where + 1);
  await nextTick();
  await open(id);
  rowEl(id)?.scrollIntoView?.({ block: "center" });
}

/** The row the editor shows: with the suggestion being edited in place of its lines. */
const editorRow = (r: PastRow): PastRow => (editSeed.value?.rowId === r.id ? { ...r, lines: suggestedRowLines(editSeed.value) } : r);

// ── Rows and keys ───────────────────────────────────────────────────────────

const editor = shallowRef<{ focusField: (f: "kind" | "home" | "category") => void; form: HTMLElement | null } | null>(null);
/** The whole Rows part: its filters and other rows close an open editor too. */
const rowsPart = ref<HTMLElement | null>(null);
const setEditor = (el: unknown) => (editor.value = el as never);
const rowEl = (id: string) => rowsPart.value?.querySelector<HTMLElement>(`[data-testid="past-rows"] [data-row="${CSS.escape(id)}"]`);
const openRow = computed(() => (openId.value ? (rows.value.find((r) => r.id === openId.value) ?? null) : null));
const editorKey = (r: PastRow) => `${r.id}:${r.lines.map((l) => l.id).join()}${editSeed.value?.rowId === r.id ? ":review" : ""}`;

async function open(id: string, field: "kind" | "home" | "category" = "kind") {
  // Opening another row drops the lines being saved, and a refusal needs them.
  if (saving.active.value) return;
  bulkOpen.value = false;
  serverError.value = "";
  openId.value = id;
  await nextTick();
  editor.value?.focusField(field);
}
const toggleOpen = (id: string) => (openId.value === id ? close() : void open(id));
async function close() {
  if (saving.active.value) return;
  const id = openId.value;
  openId.value = null;
  if (editSeed.value?.rowId === id) editSeed.value = null;
  serverError.value = "";
  await nextTick();
  if (id) rowEl(id)?.focus();
}

/** `h` or `c` on a row. */
function toField(id: string, field: "home" | "category") {
  if (openId.value === id) editor.value?.focusField(field);
  else void open(id, field);
}

// ── Writes ──────────────────────────────────────────────────────────────────

type Labelled = { id: string; lines: RowLine[]; afterSharing?: PastRow["afterSharing"] };
interface LabelAnswer {
  rows?: Labelled[];
  row?: Labelled;
}

/** Takes the route's lines onto the screen, with the home it put on the row (§4.1). */
function apply(answered: Labelled[]) {
  for (const a of answered) {
    const row = rows.value.find((r) => r.id === a.id);
    if (!row) continue;
    row.lines = a.lines;
    row.afterSharing = a.afterSharing ?? null;
    const drafts = a.lines.map((l) => ({ kind: l.kind, unitId: l.unit, amountCents: 0 }));
    const home = singleHomeOf(drafts);
    if (home) row.unit = home;
    else {
      const homes = new Set(drafts.filter((d) => HOME_KINDS.has(d.kind) && d.unitId).map((d) => d.unitId)).size;
      if (homes > 1 || (row.uploaded && !homes)) row.unit = null;
    }
  }
}

/** A home on a label changes who else's rows are suggested; only the server knows (F24). */
let suggested = 0;
async function resuggest() {
  const mine = ++suggested;
  const year = chosen.value;
  try {
    const r = await $fetch<YearAnswer>(`/api/org/past-books/years/${year}`, { query: orgQuery() });
    if (mine !== suggested || year !== chosen.value) return;
    const fresh = new Map(r.rows.map((x) => [x.id, x]));
    for (const row of rows.value) {
      const now = fresh.get(row.id);
      if (now && !row.lines.length) Object.assign(row, { suggestion: now.suggestion, homeChoice: now.homeChoice });
    }
  } catch {
    // The label is saved; a reload reads the suggestions.
  }
}

/** The routes' refusal, naming the rows when several were sent. */
function refusedText(e: unknown): string {
  const named = (e as { data?: { data?: { rows?: Array<{ rowId: string }> } } }).data?.data?.rows ?? [];
  const list = named.length && docked.value === "bulk"
    ? named.slice(0, 5).map((n) => rows.value.find((r) => r.id === n.rowId)).filter(Boolean).map((r) => `${fdate(r!.date)} ${r!.name}`)
    : [];
  return list.length ? `${errorOf(e)} ${list.join(", ")}` : errorOf(e);
}

/** What a write freezes: the phone's sheet, else the Rows part. */
const hold = () => saving.root((phone.value && openId.value ? editor.value?.form : null) ?? rowsPart.value);

/**
 * One write. A row already chosen for another home asks first. Answers true,
 * or false when refused (the editor shows why) or not confirmed. `confirming`
 * is the row whose Confirm was pressed: another row's editor may be open.
 */
async function send(key: string, url: string, method: "PUT" | "POST", body: Record<string, unknown>, confirming?: string): Promise<boolean> {
  const write = (sent: Record<string, unknown>) => {
    hold();
    return saving.run(key, async () => {
      serverError.value = "";
      try {
        const r = await $fetch<LabelAnswer>(url, { method, body: sent });
        const answered = r.rows ?? (r.row ? [r.row] : []);
        apply(answered);
        if (answered.some((a) => a.lines.some((l) => l.unit))) void resuggest();
        return "saved" as const;
      } catch (e) {
        if (!sent.replaceParty && reasonOf(e) === "party_differs") return "ask" as const;
        const text = refusedText(e);
        const elsewhere = !!confirming && confirming !== openId.value;
        if (!elsewhere || !openId.value) serverError.value = text;
        // A row's Confirm button has no editor to show it in.
        if (elsewhere || (!openId.value && docked.value !== "bulk")) toast.error(text);
        return "refused" as const;
      }
    });
  };
  const first = await write(body);
  if (first !== "ask") return first === "saved";
  const ok = await confirm({ title: "Change the home on this row?", body: "It is already chosen for another home. Saving remembers the bank's wording for the new one.", confirmLabel: "Change Home" });
  return ok && (await write({ ...body, replaceParty: true })) === "saved";
}

async function save(row: PastRow, lines: Wire[], next: boolean) {
  const after = shown.value[shown.value.findIndex((r) => r.id === row.id) + 1]?.id;
  // A helper's lines go in as a suggestion (PB.11), confirmed as PB.11a says.
  const ok = suggestMode.value
    ? await send("lines", `/api/org/past-books/rows/${encodeURIComponent(row.id)}/suggest`, "POST", { orgId: selectedOrgId.value, lines })
    : await send("lines", `/api/org/past-books/rows/${encodeURIComponent(row.id)}/lines`, "PUT", { orgId: selectedOrgId.value, lines });
  if (!ok) return;
  if (suggestMode.value) toast.success("Suggested. An officer or an admin confirms it.");
  if (openId.value === row.id) openId.value = null;
  if (editSeed.value?.rowId === row.id) {
    editSeed.value = null;
    dropSuggestions([row.id]);
  }
  if (next && after) {
    if (phone.value) return;
    await open(after);
    return;
  }
  await nextTick();
  (rowEl(row.id) ?? (after ? rowEl(after) : null))?.focus();
}

/** A suggestion as it stands, confirmed by the person. */
async function confirmRow(row: PastRow) {
  const key = `confirm:${row.id}`;
  const url = `/api/org/past-books/rows/${encodeURIComponent(row.id)}`;
  // A helper's suggestion has its own route: the stored lines, not the screen's.
  const ok = row.lines.some(isOpenHelperSuggestion)
    ? await send(key, `${url}/confirm`, "POST", { orgId: selectedOrgId.value, lineIds: row.lines.map((l) => l.id) }, row.id)
    : await send(key, `${url}/lines`, "PUT", { orgId: selectedOrgId.value, lines: row.lines.map(({ id: _id, confirmed: _confirmed, ...l }) => l) }, row.id);
  if (!ok) return;
  if (openId.value === row.id) openId.value = null;
  toast.success("Confirmed");
}

async function clear(row: PastRow) {
  hold();
  await saving.run("clear", async () => {
    serverError.value = "";
    try {
      const r = await $fetch<{ rows?: Array<{ id: string }> }>(`/api/org/past-books/rows/${encodeURIComponent(row.id)}/lines`, { method: "DELETE", query: orgQuery() });
      // The other side of a transfer is cleared with it.
      for (const id of new Set([row.id, ...(r.rows ?? []).map((x) => x.id)])) {
        const one = rows.value.find((x) => x.id === id);
        if (!one) continue;
        one.lines = [];
        one.afterSharing = null;
        if (one.uploaded) {
          one.unit = null;
          one.vendor = null;
        }
      }
      if (openId.value === row.id) openId.value = null;
      void resuggest();
      toast.success("Label cleared");
    } catch (e) {
      serverError.value = errorOf(e);
    }
  });
}

/** One label on many rows, in as many requests as the route needs; the count that went in. */
async function labelMany(key: string, rowIds: readonly string[], label: Record<string, unknown>): Promise<number> {
  let done = 0;
  for (let i = 0; i < rowIds.length; i += 500) {
    const chunk = rowIds.slice(i, i + 500);
    if (!(await send(key, "/api/org/past-books/lines/bulk", "POST", { orgId: selectedOrgId.value, rowIds: chunk, label }))) break;
    done += chunk.length;
  }
  return done;
}

async function saveBulk(lines: Wire[]) {
  const { amount: _whole, forMonths: _months, ...label } = lines[0]!;
  const rowIds = [...selected.value];
  const done = await labelMany("bulk", rowIds, label);
  if (done) toast.success(`${done} ${done === 1 ? "row" : "rows"} labelled`);
  if (done < rowIds.length) {
    selected.value = rowIds.slice(done);
    return;
  }
  bulkOpen.value = false;
  selected.value = [];
}

// ── Who the money was with (F6) ──

/** Answers true when every row of the group took the label. */
async function labelPayee(parts: Array<{ rowIds: string[]; label: Record<string, unknown> } | { rows: Array<{ rowId: string; lines: Array<Record<string, unknown>> }> }>): Promise<boolean> {
  let done = 0;
  let all = true;
  for (const part of parts) {
    const of = "rows" in part ? part.rows.length : part.rowIds.length;
    let took = 0;
    if ("rows" in part) {
      for (let i = 0; i < of; i += 500) {
        const chunk = part.rows.slice(i, i + 500);
        if (!(await send("payee", "/api/org/past-books/lines/bulk", "POST", { orgId: selectedOrgId.value, rows: chunk }))) break;
        took += chunk.length;
      }
    } else took = await labelMany("payee", part.rowIds, part.label);
    done += took;
    if (took < of) {
      all = false;
      break;
    }
  }
  if (done) toast.success(`${done} ${done === 1 ? "row" : "rows"} labelled`);
  return all;
}

async function seeRows(id: string) {
  view.value = "all";
  Object.assign(filters, emptyFilters(), { payee: id });
  void bringUp();
  // Beside the rows they come ticked, so the form is ready.
  await nextTick();
  if (side.value && selectable.value) rowList.value?.selectEvery();
}

/** A month's rows, from why it cannot be shared yet. */
function seeMonth(month: string) {
  section.value = "rows";
  view.value = "all";
  Object.assign(filters, emptyFilters(), { month });
  void bringUp();
}

/** The rows the bank gives no name for: a filter with its own chip. */
function seeNameless() {
  view.value = "all";
  Object.assign(filters, emptyFilters(), { explain: "yes" });
  void bringUp();
}

// ── Questions for you (Q2) ──

function answerWithRate(draft: RateDraft) {
  rateDraft.value = draft;
  section.value = "rates";
}

/** A saved rate changes what every row is suggested as. */
function ratesSaved() {
  if (chosen.value != null) void loadYear(chosen.value).catch((e) => toast.error(errorOf(e)));
}

function seeAnswered(ids: string[]) {
  view.value = "all";
  onlyRows.value = [];
  onlyText.value = "Rows you just labelled";
  Object.assign(filters, emptyFilters(), { only: ids.join(",") });
  void bringUp();
}

function addVendor(vendor: { id: string; name: string }) {
  if (data.value && !data.value.vendors.some((v) => v.id === vendor.id)) data.value.vendors.push(vendor);
}

// ── Transfers between the community's own accounts (F10, F11) ──

/** The most pairs in one request: both sides stay within the route's 500 rows. */
const PAIRS_A_REQUEST = 200;

/** One side of each pair; the route labels the other. */
async function confirmPairs(ids: string[]) {
  let done = 0;
  for (let i = 0; i < ids.length; i += PAIRS_A_REQUEST) {
    const sent = ids.slice(i, i + PAIRS_A_REQUEST).flatMap((id) => {
      const r = rows.value.find((x) => x.id === id);
      const s = r?.suggestion;
      return r && s ? [{ rowId: id, lines: [{ amount: r.amount, kind: "transfer", otherRow: s.otherRow, suggestedFrom: s.suggestedFrom, suggestedReason: s.suggestedReason ?? null }] }] : [];
    });
    if (!(await send("transfers", "/api/org/past-books/lines/bulk", "POST", { orgId: selectedOrgId.value, rows: sent }))) break;
    done += sent.length;
  }
  if (done) toast.success(`${done.toLocaleString("en-US")} ${done === 1 ? "transfer" : "transfers"} labelled`);
}

/** A transfer with an account that is not in HOA Connect: still a transfer, with a note saying whose (C11). */
async function leaveOut(groups: Array<{ rowIds: string[]; note: string }>) {
  let done = 0;
  all: for (const { rowIds, note } of groups) {
    for (let i = 0; i < rowIds.length; i += 500) {
      const chunk = rowIds.slice(i, i + 500);
      if (!(await send("transfers", "/api/org/past-books/lines/bulk", "POST", { orgId: selectedOrgId.value, rowIds: chunk, label: { kind: "transfer", note } }))) break all;
      done += chunk.length;
    }
  }
  if (done) toast.success(`${done.toLocaleString("en-US")} ${done === 1 ? "transfer" : "transfers"} labelled`);
}

/** The last four to start the add form with. */
const addMask = ref<string | null>(null);
function addThatAccount(last4: string) {
  statementsShown.value = true;
  addMask.value = last4;
}

/** Past Years needs Payments or Funds: what turns it on, for whoever can. */
const pastOff = computed(() => {
  if (failedReason.value !== "module_off") return null;
  if (!isAdmin.value) return { text: "An admin can turn it on in Setup › Features.", button: null };
  if (financeLevelOf(modules.value) === "records") {
    return { text: "Your community is on Records, which only holds posted reports. Choose Collect or Track to bring in your bank history.", button: "Choose a Level" };
  }
  return { text: "Turn on Payments in Features to use Past Years.", button: "Open Features" };
});

// ── The header's ⋯ menu ─────────────────────────────────────────────────────

const guide = shallowRef<{ show: () => void; available: boolean } | null>(null);
const setGuide = (el: unknown) => (guide.value = el as never);
const focusMore = () => document.querySelector<HTMLElement>("[data-header-more][aria-label='More actions']")?.focus();
/** Put away from the header: each shows to those who had its button (docs/plan-past-years-simpler.md, change 4). */
const moreItems = computed<HeaderMoreItem[]>(() => {
  const y = years.value;
  if (!y) return [];
  const items: HeaderMoreItem[] = [];
  if (y.canUpload && past.value && y.years.length) {
    items.push({ label: "Statements and Accounts", icon: "lucide:landmark", testid: "statements-toggle", onSelect: () => { statementsShown.value = !statementsShown.value; } });
  }
  // Loading them is column work: its sheet says "Open on a computer" on a phone.
  if (y.canUpload && y.startDate && !phone.value) items.push({ label: "Earlier Records", icon: "lucide:archive", testid: "load-earlier-records", onSelect: () => { referenceOpen.value = true; } });
  if (y.canGrant) items.push({ label: "Helpers", icon: "lucide:users", testid: "helpers-toggle", onSelect: toggleHelpers });
  if (questions.answer?.ready && !helperView.value) {
    items.push({
      label: `Open Questions${questionCount.value ? ` · ${questionCount.value}` : ""}`,
      icon: "lucide:message-circle-question",
      testid: "questions-toggle",
      // The section focuses its heading, which the closing menu would take back.
      focusAfter: questionsShown.value ? undefined : () => document.querySelector<HTMLElement>('[data-testid="questions-list"] h2')?.focus(),
      onSelect: () => { questionsShown.value = !questionsShown.value; },
    });
  }
  if (guide.value?.available) items.push({ label: "How This Works", icon: "lucide:circle-help", testid: "guide-trigger", onSelect: () => guide.value?.show() });
  if (canReview.value && section.value === "rows" && visible.value.length) {
    items.push({ label: "Review with the Assistant", icon: "lucide:sparkles", testid: "review-open", spendsAi: true, disabled: reviewing.value || !reviewIds.value.length, onSelect: () => void review() });
  }
  return items;
});
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer wide class="space-y-4">
      <AppPageHeader title="Past Years">
        <template v-if="years" #actions>
          <AppHeaderMore :items="moreItems" all-widths />
          <AppButton v-if="years.canUpload && past && years.years.length" size="sm" :disabled="!years.startDate" data-testid="upload-statement" @click="uploadOpen = true">{{ phone ? "Upload" : "Upload Statements" }}</AppButton>
        </template>
      </AppPageHeader>
      <GuidePanel :ref="setGuide" screen="past-years" menu @closed="focusMore" />

      <div v-if="loading" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading past years" /></div>
      <div v-else-if="pastOff" class="ios-card" data-testid="past-off">
        <AppEmptyState icon="lucide:history" title="Past Years is off" :description="pastOff.text" size="sm">
          <template v-if="pastOff.button" #actions>
            <AppButton as-child variant="outline"><NuxtLink :to="buildOrgPath('/admin/settings/features')">{{ pastOff.button }}</NuxtLink></AppButton>
          </template>
        </AppEmptyState>
      </div>
      <div v-else-if="failed" class="ios-card">
        <AppEmptyState icon="lucide:history" title="Past Years isn't available" :description="failed" size="sm">
          <template #actions><AppButton variant="outline" @click="load()">Try Again</AppButton></template>
        </AppEmptyState>
      </div>
      <template v-else-if="years">
        <p v-if="helperView" class="text-sm t-text" data-testid="helper-banner">
          You are helping with past years{{ helperView.expiresAt ? ` until ${fdate(helperView.expiresAt.slice(0, 10))}` : "" }}. You can read them and leave notes{{ helperView.level === "suggest" ? ", and suggest labels an officer or an admin confirms" : "" }}.
        </p>
        <p v-if="questions.failed" class="text-sm text-destructive" role="alert" data-testid="questions-failed">Questions could not be loaded. <AppButton variant="link" size="sm" class="h-auto p-0" @click="questions.load">Try Again</AppButton></p>
        <p v-if="linkMissing" class="text-sm t-text" role="status" data-testid="question-missing">That question can't be shown. It may have been put to someone else.</p>
        <PastBooksQuestionKept v-for="k in questions.kept" :key="k.key" :store="questions" :kept="k" />
        <template v-if="questions.answer?.ready">
          <PastBooksQuestionList v-if="questionsShown && !helperView" :store="questions" :org-id="selectedOrgId!" :can-grant="years.canGrant" />
          <PastBooksQuestionsWaiting v-else :store="questions" :org-id="selectedOrgId!" :helper="!!helperView" :can-grant="years.canGrant" />
        </template>
        <PastBooksHelpers
          v-if="years.canGrant && helpersShown"
          :org-id="selectedOrgId!"
          :start="questions.helperStart ?? undefined"
          :parked="!!questions.parked"
          @changed="questions.load()"
          @granted="accessGiven"
          @back="backToQuestion"
        />
        <!-- With a year on screen the start date is read in Summary. -->
        <p v-if="years.startDate && !data" class="text-sm t-text-muted">Start of your books: {{ fdate(years.startDate) }}</p>
        <div v-else-if="!years.startDate" class="ios-card" data-testid="past-no-start">
          <AppEmptyState icon="lucide:history" title="When do your books start?" description="Past Years holds what happened before that day. Choose it once, then upload your statements." size="sm">
            <template #actions><AppButton as-child variant="outline"><NuxtLink :to="buildOrgPath('/admin/payments/opening')">Choose the Start Date</NuxtLink></AppButton></template>
          </AppEmptyState>
        </div>

        <PastBooksStatementAccounts
          v-if="years.canUpload && past && (statementsShown || !years.years.length)"
          :org-id="selectedOrgId!"
          :past="past"
          :add-mask="addMask"
          :locked-months="lockedEverywhere"
          @add-opened="addMask = null"
          @changed="load(true)"
          @upload="uploadOpen = true"
        />

        <div v-if="years.startDate && !years.years.length" class="ios-card">
          <AppEmptyState icon="lucide:history" title="No past rows yet" :description="years.canUpload ? 'Upload the statements from before your books start.' : 'Past rows show once statements are uploaded.'" size="sm" />
        </div>

        <template v-if="data">
          <PastBooksYearBar
            :years="years.years"
            :chosen="chosen"
            :data="data"
            :org-id="selectedOrgId!"
            :helper="!!helperView"
            :shared-seen="sharedSeen"
            :shared-span="sharedSpan"
            :reread="refreshYear"
            @choose="chooseYear"
          />

          <AppTabLine v-model="section" :items="sections" label="Past year" data-testid="past-sections" />

          <PastBooksRates v-if="section === 'rates'" :org-id="selectedOrgId!" :closed="closed" :draft="rateDraft" @drafted="rateDraft = null" @saved="ratesSaved" />

          <PastBooksOwners v-else-if="section === 'owners'" :key="`owners-${data.year}`" :org-id="selectedOrgId!" :year="data.year" :read-only="false" :closed="closed" @changed="refreshYear" @rows="seeMonth" />

          <template v-else-if="section !== 'rows'">
            <PastBooksYearTools
              v-if="section === 'summary'"
              :data="data"
              :org-id="selectedOrgId!"
              :start-date="years.startDate"
              :helper="!!helperView"
              :downloads="!!shownReport"
              :shared-span="sharedSpan"
              :reread="refreshYear"
            />
            <p v-if="reportFailed" class="text-sm text-destructive" role="alert">{{ reportFailed }} <AppButton variant="link" size="sm" class="h-auto p-0" @click="loadReport">Try Again</AppButton></p>
            <div v-else-if="!shownReport" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the summary" /></div>
            <template v-else>
              <template v-if="section === 'summary'">
                <PastBooksSummary :report="shownReport" :org-id="selectedOrgId!" :reread="loadReport" @open="figureShown = $event" />
                <PastBooksIntoBooks v-if="!helperView" :key="`funds-${shownReport.year}`" :org-id="selectedOrgId!" :year="shownReport.year" part="funds" />
              </template>
              <template v-else-if="section === 'homes'">
                <PastBooksHomes :report="shownReport" :phone="phone" @open="figureShown = $event" />
                <PastBooksIntoBooks v-if="!helperView" :key="`homes-${shownReport.year}`" :org-id="selectedOrgId!" :year="shownReport.year" part="homes" />
              </template>
              <PastBooksCompare
                v-else
                :key="shownReport.year"
                :org-id="selectedOrgId!"
                :report="shownReport"
                :units="data.units"
                :years="years.years.map((y) => y.year)"
                :phone="phone"
                :reread="loadReport"
                @open="figureShown = $event"
              />
              <PastBooksFigureSheet :shown="figureShown" :rows="shownReport.rows" @close="figureShown = null" @open="openFromFigure" />
            </template>
          </template>

          <div v-else ref="rowsPart" :class="side ? 'grid grid-cols-[minmax(0,1fr)_23rem] grid-rows-[auto_1fr] items-start gap-x-4' : 'space-y-4'">
            <PastBooksQuestions
              v-if="editable"
              :class="side ? 'col-start-1 row-start-1 mb-4 min-w-0' : ''"
              :key="`questions-${data.year}`"
              :year="data"
              :org-id="selectedOrgId!"
              :put-away="putAway"
              :saving="saving.is('payee')"
              :server-error="openId || docked === 'bulk' ? '' : serverError"
              :label="labelPayee"
              :say="canReview ? sayIt : undefined"
              @put-away="(id) => (putAway = new Set([...putAway, id]))"
              @rate="answerWithRate"
              @see="seeAnswered"
              @vendor-added="addVendor"
              @loan-added="load(true)"
            />

            <!-- Who the money was with: above the rows, or beside them until a row is picked. -->
            <div v-if="editable" v-show="!side || !docked" class="space-y-4" :class="side ? panelClass : ''" data-testid="past-answers">
              <PastBooksTransfers
                v-if="editable"
                :rows="rows"
                :accounts="data.accounts"
                :saving="saving.is('transfers')"
                :can-add="!!years.canUpload && !!past"
                :server-error="openId || docked === 'bulk' ? '' : serverError"
                @confirm="confirmPairs"
                @leave-out="leaveOut"
                @add-account="addThatAccount"
              />

              <PastBooksPayees
                v-if="editable"
                :key="`payees-${data.year}`"
                :year="data"
                :org-id="selectedOrgId!"
                :phone="phone"
                :narrow="side"
                :saving="saving.is('payee')"
                :server-error="openId || docked === 'bulk' ? '' : serverError"
                :label="labelPayee"
                @see="seeRows"
                @explain="seeNameless"
                @vendor-added="addVendor"
              />
            </div>

            <PastBooksRowList
              :ref="setRowList"
              v-model:view="view"
              v-model:selected="selected"
              v-model:limit="limit"
              :class="side ? 'col-start-1 row-start-2' : ''"
              :data="data"
              :names="names"
              :visible="visible"
              :shown="shown"
              :filters="filters"
              :only-text="onlyText"
              :other-years="otherYears"
              :phone="phone"
              :side="side"
              :editable="editable"
              :selectable="selectable"
              :tickable="tickable"
              :locked="rowLocked"
              :can-ask="canAskRows"
              :bulk-open="bulkOpen"
              :splitting="splitting"
              :open-id="openId"
              :row-props="rowProps"
              @open="open"
              @field="toField"
              @toggle-open="toggleOpen"
              @confirm="confirmRow"
              @notes="toggleNotes"
              @ask="askAbout"
              @year="showYear"
              @split="splitSelected"
              @bulk="openBulk"
            >
              <template #above>
                <p v-if="reviewing" class="text-sm t-text-muted flex items-center gap-2" role="status" data-testid="reviewing"><span class="spinner-ios" aria-hidden="true" />Reviewing…</p>
                <PastBooksReview
                  v-if="reviewShown"
                  :key="`review-${data.year}`"
                  :answer="reviewShown"
                  :rows="rows"
                  :names="names"
                  :saving="saving.is('review')"
                  :server-error="openId ? '' : serverError"
                  @accept="acceptReview"
                  @edit="editSuggestion"
                  @reject="(id) => dropSuggestions([id])"
                  @open="showRow"
                  @close="reviewShown = null"
                />
              </template>
              <template #under="{ row: r }">
                <li v-if="canNote && notesId === r.id" class="space-y-4 px-3 py-3 sm:px-4">
                  <PastBooksRowFiles v-if="rowFiles.ready" :org-id="selectedOrgId!" :row="r" :store="rowFiles" :shared="rowShared(r)" />
                  <PastBooksRowNotes :org-id="selectedOrgId!" :row="r" :store="questions" :can-grant="years.canGrant" @added="(n) => noteAdded(r, n)" @close="closeNotes(r.id)" />
                </li>
                <li v-if="!phone && !side && openId === r.id" class="px-3 py-3 sm:px-4">
                  <p v-if="onceText([r])" class="pb-2 text-sm text-warning" data-testid="label-once">{{ onceText([r]) }}</p>
                  <PastBooksLineEditor
                    :ref="setEditor"
                    :key="editorKey(r)"
                    :year="data"
                    :rows="[editorRow(r)]"
                    :read-only="!rowEditable(r) && !suggestable(r)"
                    :read-only-why="lockedWhy(r)"
                    :suggest="suggestable(r)"
                    :saving="saving.is('lines')"
                    :clearing="saving.is('clear')"
                    :server-error="serverError"
                    :org-id="selectedOrgId!"
                    @vendor-added="addVendor"
                    @save="(lines, o) => save(r, lines, o.next)"
                    @clear="clear(r)"
                    @close="close"
                  />
                </li>
              </template>
            </PastBooksRowList>

            <div v-if="docked" :class="side ? panelClass : 'sticky bottom-[calc(var(--app-dock-h,5.5rem)+var(--float-gap,0px)+var(--safe-bottom,0px))] z-20 max-h-[55dvh] overflow-y-auto rounded-xl shadow-lg'" data-testid="past-dock">
              <section v-if="docked === 'split' && splitShown" class="ios-card p-4 space-y-2" data-testid="split-proposal">
                <h2 class="type-card t-text">Split {{ splitShown.rows.length }} {{ splitShown.rows.length === 1 ? "row" : "rows" }} by fund</h2>
                <p class="text-sm t-text-muted">From the past rates, each payment for the months it covers. Nothing is saved until you confirm.</p>
                <ul class="text-sm tabular-nums space-y-0.5">
                  <li v-for="f in splitShown.totals.funds" :key="f.fund ?? ''">{{ f.fund ? names.fund(f.fund) : "No fund set on the rate" }}: {{ money(f.amount) }}</li>
                  <li v-if="splitShown.totals.paidAhead">Paid ahead for after your start: {{ money(splitShown.totals.paidAhead) }}</li>
                  <li v-if="splitShown.totals.unexplained" class="text-warning">Not explained yet: {{ money(splitShown.totals.unexplained) }}</li>
                </ul>
                <details v-if="splitShown.skipped.length" class="text-sm">
                  <summary class="cursor-pointer t-text">{{ splitShown.skipped.length }} not split</summary>
                  <ul class="mt-1 space-y-0.5 t-text-muted">
                    <li v-for="k in splitShown.skipped" :key="k.rowId">{{ splitRowName(k.rowId) }}: {{ k.message }}</li>
                  </ul>
                </details>
                <p v-if="serverError" class="text-sm text-destructive" role="alert">{{ serverError }}</p>
                <div class="flex flex-wrap gap-2">
                  <AppButton size="sm" :saving="saving.is('split')" :disabled="!splitShown.rows.length" data-testid="split-confirm" @click="confirmSplit">Confirm {{ splitShown.rows.length }} {{ splitShown.rows.length === 1 ? "Row" : "Rows" }}</AppButton>
                  <AppButton size="sm" variant="ghost" @click="splitShown = null">Cancel</AppButton>
                </div>
              </section>
              <div v-else-if="docked === 'bulk'" class="ios-card p-4 space-y-3" data-testid="bulk-editor">
                <h2 class="type-card t-text tabular-nums">Label {{ selectedText }}</h2>
                <p v-if="onceText(selectedRows)" class="text-sm text-warning" data-testid="label-once">{{ onceText(selectedRows) }}</p>
                <PastBooksLineEditor
                  :key="bulkKey"
                  :year="data"
                  :rows="selectedRows"
                  bulk
                  :narrow="side"
                  :docked="!side"
                  :saving="saving.is('bulk')"
                  :server-error="serverError"
                  :org-id="selectedOrgId!"
                  @vendor-added="addVendor"
                  @save="(lines) => saveBulk(lines)"
                  @close="closeBulk"
                />
              </div>
              <div v-else-if="openRow" class="ios-card p-4 space-y-3" data-testid="row-editor">
                <p class="text-sm t-text break-words tabular-nums">{{ fdate(openRow.date) }} · {{ openRow.name }} · <span class="font-medium">{{ openRow.amount < 0 ? "−" : "+" }}{{ money(Math.abs(openRow.amount)) }}</span></p>
                <p v-if="onceText([openRow])" class="text-sm text-warning" data-testid="label-once">{{ onceText([openRow]) }}</p>
                <PastBooksLineEditor
                  :ref="setEditor"
                  :key="editorKey(openRow)"
                  :year="data"
                  :rows="[editorRow(openRow)]"
                  narrow
                  :read-only="!rowEditable(openRow) && !suggestable(openRow)"
                  :read-only-why="lockedWhy(openRow)"
                  :suggest="suggestable(openRow)"
                  :saving="saving.is('lines')"
                  :clearing="saving.is('clear')"
                  :server-error="serverError"
                  :org-id="selectedOrgId!"
                  @vendor-added="addVendor"
                  @save="(lines, o) => save(openRow!, lines, o.next)"
                  @clear="clear(openRow)"
                  @close="close"
                />
              </div>
            </div>

            <PastBooksLineEditor
              v-if="phone && openRow"
              :ref="setEditor"
              :key="editorKey(openRow)"
              :year="data"
              :rows="[editorRow(openRow)]"
              sheet
              :read-only="!rowEditable(openRow) && !suggestable(openRow)"
              :read-only-why="lockedWhy(openRow)"
              :suggest="suggestable(openRow)"
              :saving="saving.is('lines')"
              :clearing="saving.is('clear')"
              :server-error="serverError"
              :org-id="selectedOrgId!"
              @vendor-added="addVendor"
              @save="(lines) => save(openRow!, lines, false)"
              @clear="clear(openRow)"
              @close="close"
            />
          </div>
        </template>
      </template>

      <PastBooksAskForm
        v-if="questions.answer?.ready && questions.answer.canAsk && years"
        :store="questions"
        :org-id="selectedOrgId!"
        :years="years.years.map((y) => y.year)"
        :past-accounts="past?.accounts"
        :year-accounts="data?.accounts"
        :can-grant="years.canGrant"
        @asked="asked"
      />
      <PastBooksReferenceSheet v-if="years?.canUpload" :open="referenceOpen" :org-id="selectedOrgId!" :phone="phone" @close="referenceOpen = false" @loaded="load(true)" />
      <PastBooksStatementWizard v-if="years?.canUpload && past" v-model:open="uploadOpen" :org-id="selectedOrgId!" :past="past" @done="load(true)" @account-added="load(true)" />
    </PageContainer>
  </div>
</template>
