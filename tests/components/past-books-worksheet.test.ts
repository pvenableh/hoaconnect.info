/**
 * The Past Years labelling screen (docs/spec-past-books.md §14, PB.5): views
 * and filters, the inline editor's states (adds up or not, wrong sign, a
 * closed year), bulk labelling in one request, Split by Fund (PB.6a), the desk
 * keys, the phone sheet, who sees the statement upload (§11), and Review with
 * the Assistant (PB.8a): no button where the assistant is off, nothing written
 * until accepted, one `lines/bulk` request for accept-all.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { layoutFor } from "#core/shared/bank/bank-layouts";
import { payeeKey } from "#core/shared/bank/payee-key";
import { isStillToExplain } from "#core/shared/bank/past-payees";
import { csvHeaders, readCsvStatement } from "#core/shared/bank/statement-import";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, markRaw, onBeforeUnmount, onMounted, ref, resolveComponent, shallowRef, Suspense, useId } from "vue";
import { EmptyStandIn } from "../helpers/stand-ins";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("vue-sonner", () => ({ toast }));
// A row's "Note or Ask" menu, drawn open: a press on a choice selects it.
vi.mock("@/components/ui/dropdown-menu", async () => {
  const { defineComponent: make, h: draw } = await import("vue");
  const through = make({ setup: (_, { slots }) => () => slots.default?.() });
  return {
    DropdownMenu: through,
    DropdownMenuTrigger: through,
    DropdownMenuItem: make({ inheritAttrs: false, emits: ["select"], setup: (_, { slots, attrs, emit }) => () => draw("button", { type: "button", ...attrs, onClick: () => emit("select") }, slots.default?.()) }),
  };
});
// The loan form is its own screen: a press here says it saved.
vi.mock("../../app/components/Finances/Loan/LoanSheet.vue", async () => {
  const { defineComponent: make, h: draw } = await import("vue");
  return { default: make({ props: ["open"], emits: ["saved", "update:open"], setup: (p, { emit }) => () => (p.open ? draw("button", { type: "button", "data-testid": "loan-sheet-save", onClick: () => { loanSaved(); emit("saved", "loan-1"); } }) : null) }) };
});
vi.stubGlobal("formatCalendarDay", (d: string | null) => d ?? "");

/** What saving the loan form leaves behind, and whether the viewer may add one. */
const loanWorld = vi.hoisted(() => ({ manage: true }));
const loanSaved = () => (world.loans = [{ id: "loan-1", name: "Roof loan", fund: null, lender: null }]);
const phone = ref(false);
/** A wide screen: the form beside the rows. */
const wide = vi.hoisted(() => ({ value: false }));
vi.mock("@vueuse/core", async (original) => {
  const { ref: make } = await import("vue");
  return { ...(await original<object>()), useMediaQuery: () => make(wide.value) };
});
const confirm = vi.fn(async (_o: unknown) => true);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("shallowRef", shallowRef);
vi.stubGlobal("useId", useId);
vi.stubGlobal("markRaw", markRaw);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useConfirm", () => ({ confirm }));
const admin = ref(true);
const orgModules = ref<Record<string, unknown>>({});
let yearsFail: unknown = null;
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org-1"), isAdmin: admin }));
vi.stubGlobal("useModules", () => ({ modules: orgModules }));
const replaced: any[] = [];
const query: Record<string, string> = {};
vi.stubGlobal("useRoute", () => ({ query }));
vi.stubGlobal("useRouter", () => ({ replace: async (to: any) => void replaced.push(to) }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/acme${p}` }));
const aiOn = ref(true);
vi.stubGlobal("useAiAccess", () => ({ can: (surface: string) => surface === "assistant" && aiOn.value }));

const line = (patch: Record<string, unknown>) => ({
  id: `l-${Math.random()}`, amount: 0, kind: "expense", unit: null, member: null, fund: null, category: null, forMonths: null, monthsBy: null,
  vendor: null, otherRow: null, note: null, suggestedFrom: null, confirmed: true, ...patch,
});
const row = (id: string, date: string, amount: number, name: string, extra: Record<string, unknown> = {}) => ({
  id, date, amount, name, account: "chk", unit: null as string | null, vendor: null, lines: [] as any[], afterSharing: null as { at: string; by: string } | null, ...extra,
});

/** A question as `GET questions` sends it: put to Sam, open, seen by an asker. */
const question = (id: string, patch: Record<string, any> = {}) => ({
  id, version: `open|m-sam|${id}`, question: `Question ${id}?`, state: "open", askedFor: { memberId: "m-sam", name: "Sam Ortiz", isMe: false }, askedBy: "Pat Lee",
  askedAt: "2026-03-01T12:00:00Z", year: null, account: null, statement: null, rows: [], answer: null, answeredBy: null, writtenDown: false, answeredAt: null,
  closedBy: null, closedAt: null, closedNote: null, follows: null, access: { open: true, endedAt: null },
  can: { answer: false, writeDown: true, pass: true, close: true }, ...patch,
});
/** One put to the viewer. */
const mine = (id: string, patch: Record<string, any> = {}) => question(id, { askedFor: { memberId: "m-me", name: "Dana Cole", isMe: true }, can: { answer: true, writeDown: false, pass: false, close: false }, ...patch });
const asked = { ready: false, canAsk: true, questions: [] as any[], waiting: [] as string[], helper: false, fail: null as null | "error" | "hang", helpers: false };
const helperMembers = [{ id: "m-sam", name: "Sam Ortiz" }];

const freshRows = () => [
  row("r1", "2026-03-03", 500, "ZELLE FROM JANE DOE"),
  row("r2", "2026-03-04", -120, "GREEN LAWNS"),
  row("r3", "2026-03-05", -80, "FPL", { lines: [line({ amount: -80, category: "utilities", fund: "f-op" })] }),
  row("r4", "2026-04-02", 380, "ZELLE FROM SAM LEE", { lines: [line({ amount: 380, kind: "owner_payment", unit: "u4b" })] }),
  row("r5", "2026-04-09", -40, "WRONG BANK", { lines: [line({ amount: -40, kind: "not_ours", note: "Not us" })] }),
  row("r6", "2026-04-10", 200, "ZELLE FROM PAT", { lines: [line({ amount: 200, kind: "owner_payment", unit: "u5a", confirmed: false, suggestedFrom: "same_payee" })] }),
  row("r7", "2026-05-01", -60, "PLUMBER", { lines: [line({ amount: -20, category: "maintenance", fund: "f-op" })] }),
];

let refuse: Array<{ status: number; reason: string; message: string; now?: any }> = [];
const world = { granted: false, canUpload: true, canLabel: true, canConfirmHelper: true, state: "working" as string, canAddVendors: false, canNote: false, rows: freshRows(), loans: [] as Array<{ id: string; name: string; fund: string | null; lender: string | null }>, moreAccounts: [] as Array<{ id: string; name: string; mask: string; fund: string }>, lockedMonths: [] as string[], ownerNotes: 0, source: "statements" };
let calls: Array<{ url: string; method: string; body?: any; query?: any }> = [];
/** Thrown by the next write. */
let failWrite: Array<{ reason: string; message: string; rows?: unknown[] }> = [];

vi.stubGlobal("$fetch", async (url: string, o: { method?: string; body?: any; query?: any } = {}) => {
  const method = o.method ?? "GET";
  calls.push({ url, method, body: o.body, query: o.query });
  if (url === "/api/org/past-books/years") {
    if (yearsFail) throw yearsFail;
    return { startDate: "2027-01-01", canLabel: world.canLabel, canUpload: world.canUpload, canGrant: asked.helpers, helper: asked.helper ? { level: "read_note", expiresAt: null } : null, years: [{ year: 2026, state: world.state, rows: world.rows.length, labelled: 3, partly: 1, unlabelled: 3, notLabelled: 0, ownerNotes: asked.helper ? 0 : world.ownerNotes, source: world.source }] };
  }
  if (url === "/api/org/past-books/years/2026") {
    return {
      year: 2026, state: world.state, source: world.source, closedAt: world.state === "closed" ? "2027-02-02" : null, closedBy: world.state === "closed" ? "Pat Lee" : null,
      startDate: "2027-01-01", fundsOn: true, lockedMonths: world.lockedMonths, canLabel: world.canLabel, canConfirmHelper: world.canConfirmHelper, canUpload: world.canUpload, canAddVendors: world.canAddVendors, canNote: world.canNote, rows: world.rows, ...(world.loans.length ? { loans: world.loans } : {}),
      units: [{ id: "u4b", label: "Unit 4B" }, { id: "u5a", label: "Unit 5A" }],
      funds: [{ id: "f-op", name: "Operating" }, { id: "f-sa", name: "Special assessment" }],
      vendors: [{ id: "v1", name: "Green Lawns" }],
      accounts: [{ id: "chk", name: "Operating checking", mask: "6789", fund: "f-op" }, ...world.moreAccounts],
    };
  }
  if (url === "/api/org/past-books/years/2025") {
    return { year: 2025, state: "working", closedAt: null, closedBy: null, startDate: "2027-01-01", fundsOn: true, lockedMonths: [], canLabel: true, canConfirmHelper: true, canUpload: true, canAddVendors: false, rows: [row("o1", "2025-06-01", -45, "OLD WIRE FEE")], units: [], funds: [], vendors: [], accounts: [{ id: "chk", name: "Operating checking", mask: "6789", fund: "f-op" }] };
  }
  if (url === "/api/org/past-books/years/2026/summary") return { year: 2026, rows: {}, grid: [], months: [], accounts: [] };
  if (url === "/api/org/past-books/years/2026/books") return { year: 2026 };
  if (url === "/api/org/past-books/accounts") return { canUpload: true, startDate: "2027-01-01", accounts: [{ id: "chk", name: "Operating checking", mask: "6789", linked: true, statements: false, imports: [] }] };

  if (url === "/api/org/past-books/questions" && method === "GET") {
    if (asked.fail === "hang") return new Promise(() => {});
    if (asked.fail === "error") throw new Error("down");
    return structuredClone({ ready: asked.ready, canAsk: asked.canAsk, questions: asked.questions, waiting: asked.waiting });
  }
  if (url === "/api/org/past-books/questions/people") return { ready: true, groups: [{ key: "board", label: "Board and admins", people: [{ memberId: "m-pat", name: "Pat Lee" }, ...(world.granted ? helperMembers.map((m) => ({ memberId: m.id, name: m.name })) : [])] }] };
  if (url === "/api/org/past-books/helpers" && method === "GET") return { ready: true, warning: "They see payments.", defaultDays: 60, managersMayGrant: false, canSetManagers: false, grants: [], members: helperMembers };
  if (url === "/api/org/past-books/helpers") {
    world.granted = true;
    return {};
  }
  if (url.startsWith("/api/org/past-books/questions")) {
    const refusal = refuse.shift();
    if (refusal) {
      // What the route would now list.
      if (refusal.now !== undefined) asked.questions = asked.questions.flatMap((q) => (q.id !== url.split("/").at(-2) ? [q] : refusal.now ? [refusal.now] : []));
      throw Object.assign(new Error(refusal.message), { statusCode: refusal.status, data: { message: refusal.message, data: { reason: refusal.reason, question: refusal.now ?? undefined } } });
    }
    return { question: null };
  }

  if (url === "/api/org/vendors") {
    if (method === "GET") return { vendors: [], near: [] };
    return { vendor: { id: "v-new", label: o.body.name, default_category: o.body.default_category } };
  }

  const failure = failWrite.shift();
  if (failure) {
    throw Object.assign(new Error(failure.message), { data: { message: failure.message, data: { reason: failure.reason, rows: failure.rows } } });
  }
  if (url === "/api/org/loans") return { canManage: loanWorld.manage, options: {} };
  if (url.endsWith("/split")) {
    const asked = (o.body.rowIds as string[]).map((id) => world.rows.find((r) => r.id === id)!).filter((r) => !r.lines.length);
    return {
      rows: asked.map((r) => ({ rowId: r.id, date: r.date, name: r.name, amount: r.amount, draw: r.amount > 0, interest: 10, principal: 90, source: "From the rate", owedAfter: null, lines: [{ amount: r.amount, kind: r.amount > 0 ? "loan_draw" : "loan_principal", loan: "loan-1" }] })),
      closedYears: [], sharedMonths: [],
    };
  }
  const made = (rowId: string, lines: any[]) => ({ id: rowId, state: "labelled", lines: lines.map((l) => line({ ...l, confirmed: true })) });
  if (url === "/api/org/past-books/review") {
    return {
      suggestions: [
        { rowId: "r1", reason: "Jane Doe owns Unit 4B.", why: [], problem: null, lines: [{ amount: 500, kind: "owner_payment", unit: "u4b", fund: null, category: null, forMonths: null, monthsBy: null, note: null, suggestedFrom: "assistant", suggestedReason: "Jane Doe owns Unit 4B." }] },
        { rowId: "r2", reason: "Green Lawns is a landscaper.", why: [], problem: null, lines: [{ amount: -120, kind: "expense", unit: null, fund: "f-op", category: "landscaping", forMonths: null, monthsBy: null, note: null, suggestedFrom: "assistant", suggestedReason: "Green Lawns is a landscaper." }] },
        { rowId: "r6", reason: "Pat could be two homes.", why: [], problem: "Choose the home.", lines: [{ amount: 200, kind: "owner_payment", unit: null, fund: null, category: null, forMonths: null, monthsBy: null, note: null, suggestedFrom: "assistant", suggestedReason: "Pat could be two homes." }] },
      ],
      lookAt: [{ rowIds: ["r6"], text: "Pat fits two homes." }],
      reviewed: 3, unexplained: 0, more: 0, credits: 7,
    };
  }
  if (url === "/api/org/past-books/rows/split-by-fund") {
    return {
      rows: [{ rowId: "r1", unit: "u4b", why: ["Mar 2026: dues $380.00, assessment $120.00."], lines: [
        { amount: 380, kind: "owner_payment", unit: "u4b", fund: "f-op", category: "dues", forMonths: [{ month: "2026-03", amount: 380 }], monthsBy: "rule", suggestedFrom: "split_rule" },
        { amount: 120, kind: "owner_payment", unit: "u4b", fund: "f-sa", category: "assessment", forMonths: [{ month: "2026-03", amount: 120 }], monthsBy: "rule", suggestedFrom: "split_rule" },
      ] }],
      skipped: [{ rowId: "r2", reason: "money_out", message: "Money out is not split by fund." }],
      totals: { funds: [{ fund: "f-op", amount: 380 }, { fund: "f-sa", amount: 120 }], paidAhead: 0, unexplained: 0 },
    };
  }
  if (url === "/api/org/past-books/lines/bulk" && o.body.rows) return { rows: o.body.rows.map((r: any) => made(r.rowId, r.lines)) };
  if (url === "/api/org/past-books/lines/bulk") {
    return { rows: o.body.rowIds.map((id: string) => made(id, [{ ...o.body.label, amount: world.rows.find((r) => r.id === id)!.amount }])) };
  }
  if (method === "DELETE") return { row: { id: "", lines: [] } };
  const rowId = decodeURIComponent(url.split("/rows/")[1]!.split("/")[0]!);
  return { row: made(rowId, o.body.lines) };
});

const { default: Worksheet } = await import("../../app/components/PastBooks/Worksheet.vue");
const { emptyFilters, toDoCount, visibleRows } = await import("../../app/components/PastBooks/past-years");
const { default: RowList } = await import("../../app/components/PastBooks/RowList.vue");
const { default: YearBar } = await import("../../app/components/PastBooks/YearBar.vue");
const { default: YearTools } = await import("../../app/components/PastBooks/YearTools.vue");
const { default: YearClose } = await import("../../app/components/PastBooks/YearClose.vue");
const { default: SummaryPart } = await import("../../app/components/PastBooks/SummaryPart.vue");
const { default: SetupPart } = await import("../../app/components/PastBooks/SetupPart.vue");
const { default: Row } = await import("../../app/components/PastBooks/Row.vue");
const { default: NoteOrAsk } = await import("../../app/components/PastBooks/NoteOrAsk.vue");
const { default: LineEditor } = await import("../../app/components/PastBooks/LineEditor.vue");
const { default: Review } = await import("../../app/components/PastBooks/Review.vue");
const { default: AnswerList } = await import("../../app/components/PastBooks/AnswerList.vue");
const { default: AnswerItem } = await import("../../app/components/PastBooks/AnswerItem.vue");
const { default: VendorsPicker } = await import("../../app/components/Vendors/Picker.vue");
const { default: QuestionCard } = await import("../../app/components/PastBooks/QuestionCard.vue");
const { default: QuestionList } = await import("../../app/components/PastBooks/QuestionList.vue");
const { default: QuestionsWaiting } = await import("../../app/components/PastBooks/QuestionsWaiting.vue");
const { default: QuestionKept } = await import("../../app/components/PastBooks/QuestionKept.vue");
const { default: AskForm } = await import("../../app/components/PastBooks/AskForm.vue");
const { default: QuestionFileInput } = await import("../../app/components/PastBooks/QuestionFileInput.vue");
const { default: Helpers } = await import("../../app/components/PastBooks/Helpers.vue");
const { default: RowNotes } = await import("../../app/components/PastBooks/RowNotes.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppHeaderMore = defineComponent({ props: ["items"], setup: (p) => () => h("div", { "data-testid": "header-more" }, (p.items as { label: string; testid: string; onSelect?: () => void; focusAfter?: () => void }[]).map((i) => h("button", { "data-testid": i.testid, onClick: async () => { i.onSelect?.(); await nextTick(); i.focusAfter?.(); } }, i.label))) });
const AppPageHeader = defineComponent({ props: ["title"], setup: (p, { slots }) => () => h("header", [p.title, slots["after-title"]?.(), slots.actions?.()]) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const AppInput = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("input", { ...attrs, value: p.modelValue ?? "", onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const AppCombobox = defineComponent({
  props: ["modelValue", "options"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () =>
    h("select", { "data-combobox": "", value: p.modelValue, onChange: (e: Event) => emit("update:modelValue", (e.target as HTMLSelectElement).value) }, [
      h("option", { value: "" }, "—"),
      ...(p.options as any[]).map((o) => h("option", { value: o.value }, o.label)),
    ]),
});
const AppTabLine = defineComponent({
  props: ["items", "modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("nav", (p.items as any[]).map((i) => h("button", { type: "button", "data-tab": i.value, onClick: () => emit("update:modelValue", i.value) }, `${i.label} ${i.count}`))),
});
const AppFilterSheet = defineComponent({
  props: ["chips"],
  emits: ["remove", "clear"],
  setup: (p, { slots, emit }) => () => h("div", [slots.default?.(), ...(p.chips as any[]).map((c) => h("button", { type: "button", "data-chip": c.key, onClick: () => emit("remove", c.key) }, c.label))]),
});
const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-sheet": "" }, [slots.default?.(), h("footer", slots.footer?.())]) : null),
});
const AppTextarea = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("textarea", { ...attrs, value: p.modelValue ?? "", onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLTextAreaElement).value) }),
});
const AppSwitch = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("input", { ...attrs, type: "checkbox", checked: p.modelValue, onChange: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).checked) }),
});
const AppStatusDot = defineComponent({ props: ["label"], setup: (p) => () => h("span", p.label) });
const AppDropdownMenuContent = defineComponent({ emits: ["closeAutoFocus"], setup: (_, { slots, emit }) => () => h("div", { "data-menu": "", onClick: () => emit("closeAutoFocus", new Event("close")) }, slots.default?.()) });
/** Owners' link to a month's rows, and what it says is waiting. */
const Owners = defineComponent({
  emits: ["rows", "counted", "changed"],
  setup: (_, { emit }) => () =>
    h("div", { "data-stub": "owners" }, [
      h("button", { type: "button", "data-testid": "owners-month", onClick: () => emit("rows", "2026-04") }),
      h("button", { type: "button", "data-testid": "owners-answered", onClick: () => emit("counted", 2026, 0) }),
    ]),
});
const Rates = defineComponent({ props: ["draft"], setup: (p) => () => h("div", { "data-stub": "rates", "data-draft": p.draft ? JSON.stringify(p.draft) : undefined }) });
const IntoBooks = defineComponent({ props: ["part"], setup: (p) => () => h("div", { "data-testid": `into-books-${p.part}` }) });
const stub = (name: string) => defineComponent({ setup: () => () => h("div", { "data-stub": name }) });
/** How This Works: whether this viewer has a guide, and the presses that opened it. */
const guides = { available: true, shown: 0 };
const GuidePanel = defineComponent({
  setup(_, { expose }) {
    expose({ show: () => void guides.shown++, available: guides.available });
    return () => h("div");
  },
});

let wrapper: VueWrapper;
async function open() {
  wrapper?.unmount();
  wrapper = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(Worksheet) }) }), {
    attachTo: document.body,
    global: {
      components: {
        PastBooksRowList: RowList, PastBooksReferenceSheet: defineComponent({ props: ["open"], setup: (p) => () => (p.open ? h("div", { "data-testid": "reference-open" }) : null) }), PastBooksYearBar: YearBar, PastBooksYearTools: YearTools, PastBooksYearClose: YearClose, PastBooksChartsLink: stub("charts"), GuidePanel, PastBooksRow: Row, PastBooksNoteOrAsk: NoteOrAsk, PastBooksOwners: Owners, AppDropdownMenuContent, PastBooksLineEditor: LineEditor, PastBooksReview: Review, PastBooksAnswerList: AnswerList, PastBooksAnswerItem: AnswerItem, AiSpendMark: stub("ai-mark"), VendorsPicker, PastBooksSummary: stub("summary"), PastBooksHomes: stub("homes"), PastBooksFigureSheet: stub("figure"), PastBooksStatementAccounts: stub("statements"), PastBooksStatementWizard: stub("upload"), PastBooksRates: Rates, PastBooksSummaryPart: SummaryPart, PastBooksSetupPart: SetupPart, PastBooksCompare: stub("compare"), PastBooksIntoBooks: IntoBooks,
        PastBooksQuestionCard: QuestionCard, PastBooksQuestionList: QuestionList, PastBooksQuestionsWaiting: QuestionsWaiting, PastBooksQuestionKept: QuestionKept, PastBooksAskForm: AskForm, PastBooksQuestionFileInput: QuestionFileInput, PastBooksHelpers: Helpers, PastBooksRowNotes: RowNotes, AppTextarea, AppSwitch,
        PageContainer: pass(), AppPageHeader, AppHeaderMore, AppButton, AppInput, AppCombobox, AppTabLine, AppFilterSheet, AppBottomSheet, AppStatusDot,
        AppEmptyState: EmptyStandIn, Label: pass("label"), Icon: pass("i"), NuxtLink: pass("a"),
      },
    },
  });
  await flushPromises();
  return wrapper;
}
/** Every item of the answer list, past the tenth too. */
const showAll = async (w: VueWrapper) => {
  const more = w.find('[data-testid="payees-show-all"]');
  if (more.exists()) await more.trigger("click");
};
/** Answer, Change or See on one item of the list. */
const openItem = async (w: VueWrapper, id: string) => {
  await showAll(w);
  await w.get(`[data-item="${id}"] [data-testid="payee-change"]`).trigger("click");
  await flushPromises();
};
const ids = (w: VueWrapper) => w.findAll("[data-row]").map((r) => r.attributes("data-row"));
const writes = () => calls.filter((c) => c.method !== "GET");
const editor = (w: VueWrapper) => w.get('[data-testid="line-editor"]');
const error = (w: VueWrapper) => w.find('[data-testid="editor-error"]').text();
const openRow = async (w: VueWrapper, id: string) => {
  await w.get(`[data-row="${id}"] [data-testid="row-label"]`).trigger("click");
  await flushPromises();
};
const save = async (w: VueWrapper) => {
  await w.get('[data-testid="editor-save"]').trigger("click");
  await flushPromises();
};
const amounts = (w: VueWrapper) => w.findAll('[data-testid="line-editor"] input[data-field="amount"]');

beforeEach(() => {
  Object.assign(asked, { ready: false, canAsk: true, questions: [], waiting: [], helper: false, fail: null, helpers: false });
  Object.assign(guides, { available: true, shown: 0 });
  Object.assign(world, { ownerNotes: 0, source: "statements" });
  refuse = [];
  world.granted = false;
  Object.assign(world, { canUpload: true, canLabel: true, canConfirmHelper: true, state: "working", canNote: false, rows: freshRows(), loans: [], moreAccounts: [], lockedMonths: [] });
  calls = [];
  failWrite = [];
  phone.value = false;
  aiOn.value = true;
  confirm.mockClear();
  toast.success.mockClear();
  toast.error.mockClear();
});

describe("views and filters", () => {
  it("has four views, each with its count and only its rows", async () => {
    const w = await open();
    expect(ids(w)).toHaveLength(7);
    expect(w.findAll("nav")[1]!.findAll("[data-tab]").map((t) => t.text())).toEqual(["All 7", "To do 4", "Money in 3", "Money out 4"]);
    for (const [tab, want] of [["todo", ["r1", "r2", "r6", "r7"]], ["in", ["r1", "r4", "r6"]], ["out", ["r2", "r3", "r5", "r7"]]] as const) {
      await w.get(`[data-tab="${tab}"]`).trigger("click");
      expect(ids(w), tab).toEqual(want);
    }
  });

  it("narrows by home and month, and a chip removes the filter", async () => {
    const w = await open();
    await w.get("#py-unit").setValue("u4b");
    expect(ids(w)).toEqual(["r4"]);
    await w.get('[data-chip="unit"]').trigger("click");
    await w.get("#py-month").setValue("2026-03");
    expect(ids(w)).toEqual(["r1", "r2", "r3"]);
  });

  it("shows how far each account is labelled, in Summary", async () => {
    const w = await open();
    expect(w.find('[data-testid="progress"]').exists()).toBe(false);
    await w.get('[data-tab="summary"]').trigger("click");
    await flushPromises();
    expect(w.get('[data-testid="progress"]').text()).toContain("Operating checking ••6789: 3 of 7 rows labelled");
    // Whoever reads the year, not only who uploads.
    expect(w.get('[data-testid="progress-csv"]').attributes("href")).toContain("/api/org/past-books/accounts/chk/rows.csv?");
  });
});

describe("the loan on a line (docs/plan-loan-tracking.md §4.1)", () => {
  const roof = { id: "loan-1", name: "Roof loan", fund: null, lender: null };
  const picker = async (loans: typeof world.loans) => {
    world.loans = loans;
    const w = await open();
    await openRow(w, "r1");
    await editor(w).get('select[data-field="kind"]').setValue("loan_draw");
    return editor(w).get('select[data-field="loan"]');
  };

  it("chooses the only loan already", async () => {
    expect(((await picker([roof])).element as HTMLSelectElement).value).toBe("loan-1");
  });

  it("asks which, with more than one", async () => {
    const select = await picker([roof, { ...roof, id: "loan-2", name: "Line of credit" }]);
    expect((select.element as HTMLSelectElement).value).toBe("");
    expect(select.findAll("option").map((o) => o.text())).toEqual(["Choose the loan", "Roof loan", "Line of credit"]);
  });
});

describe("Has a note (docs/plan-finance-open-questions.md §8)", () => {
  const note = { id: "n1", note: "For the roof", author: "Pat Lee", byHelper: false, at: "2026-12-01T00:00:00Z" };
  const choices = (w: VueWrapper) => w.findAll("#py-show option").map((o) => o.text());

  it("is not offered while no row carries a note; Ignored always is", async () => {
    world.rows.forEach((r: any) => (r.notes = []));
    const w = await open();
    expect(choices(w)).toEqual(["Every row", "Ignored · 1"]);
  });

  it("shows only the rows with a note, searches within them, and stays offered while chosen", async () => {
    for (const r of world.rows as any[]) if (["r2", "r7"].includes(r.id)) r.notes = [note];
    const w = await open();
    expect(choices(w)).toContain("Has a note · 2");
    await w.get("#py-show").setValue("notes");
    expect(ids(w)).toEqual(["r2", "r7"]);
    expect(w.get('[data-chip="show"]').text()).toBe("Has a note");
    await w.get('[data-testid="row-search"]').setValue("plumber");
    expect(ids(w)).toEqual(["r7"]);
    await w.get('[data-testid="row-search"]').setValue("nothing like this");
    expect(ids(w)).toEqual([]);
    expect(choices(w)).toContain("Has a note · 0");
    await w.get('[data-testid="row-search"]').setValue("");
    await w.get('[data-chip="show"]').trigger("click");
    expect(ids(w)).toHaveLength(7);
  });

  it("combines with a view and the month", () => {
    const rows = (world.rows as any[]).map((r) => (["r2", "r7"].includes(r.id) ? { ...r, notes: [note] } : r));
    expect(visibleRows(rows, "out", { ...emptyFilters(), show: "notes", month: "2026-05" }).map((r) => r.id)).toEqual(["r7"]);
    expect(visibleRows(rows, "in", { ...emptyFilters(), show: "notes" })).toEqual([]);
  });
});

describe("money through another fund's account", () => {
  const through = (w: VueWrapper) => w.findAll('[data-testid="row-through"]').map((m) => m.text());

  it("says so on the row, and leaves transfers out", async () => {
    world.rows.push(
      row("s1", "2026-05-02", -900, "ROOFER", { lines: [line({ amount: -900, category: "repairs", fund: "f-sa" })] }),
      row("s2", "2026-05-03", 250, "ZELLE FROM KIM", { lines: [line({ amount: 250, kind: "owner_payment", unit: "u4b", fund: "f-sa" })] }),
      row("s3", "2026-05-04", -1000, "TO SAVINGS", { lines: [line({ amount: -1000, kind: "transfer", fund: "f-sa" })] }),
    );
    const w = await open();
    expect(through(w)).toEqual(["Paid from Operating checking ••6789", "Received in Operating checking ••6789"]);
  });

  it("says so for loan money and principal in the loan's fund (docs/plan-loan-tracking.md §4.1)", async () => {
    world.loans = [{ id: "loan-1", name: "Roof loan", fund: "f-sa", lender: null }];
    world.rows.push(
      row("l1", "2026-05-05", 40000, "LOAN PROCEEDS", { lines: [line({ amount: 40000, kind: "loan_draw", fund: "f-sa", loan: "loan-1" })] }),
      row("l2", "2026-05-06", -1200, "LOAN PAYMENT", { lines: [line({ amount: -1200, kind: "loan_principal", fund: "f-sa", loan: "loan-1" })] }),
      row("l3", "2026-05-07", 500, "LINE OF CREDIT", { lines: [line({ amount: 500, kind: "loan_draw", fund: "f-op", loan: "loan-1" })] }),
    );
    const w = await open();
    expect(through(w)).toEqual(["Received in Operating checking ••6789", "Paid from Operating checking ••6789"]);
  });

  it("adds no view of its own", async () => {
    world.rows.push(row("s1", "2026-05-02", -900, "ROOFER", { lines: [line({ amount: -900, category: "repairs", fund: "f-sa" })] }));
    const w = await open();
    expect(w.findAll("[data-tab]").map((t) => t.attributes("data-tab"))).not.toContain("otherFund");
  });
});

describe("the year's tabs", () => {
  it("reads the summary on each visit, and comes back to the rows", async () => {
    const w = await open();
    expect(w.findAll("nav")[0]!.findAll("[data-tab]").map((t) => t.attributes("data-tab"))).toEqual(["rows", "summary", "setup"]);
    const summaries = () => calls.filter((c) => c.url === "/api/org/past-books/years/2026/summary").length;
    await w.get('[data-tab="summary"]').trigger("click");
    await flushPromises();
    expect(summaries()).toBe(1);
    expect(w.find('[data-testid="past-rows"]').exists()).toBe(false);
    await w.get('[data-tab="rows"]').trigger("click");
    await w.get('[data-tab="summary"]').trigger("click");
    await flushPromises();
    expect(summaries()).toBe(2);
    await w.get('[data-tab="rows"]').trigger("click");
    expect(ids(w)).toHaveLength(7);
  });
});

describe("the editor", () => {
  it("a split must add up: the remainder shows, a short split is refused and nothing is sent", async () => {
    const w = await open();
    await openRow(w, "r1");
    await w.get("[data-combobox]").setValue("u4b");
    await amounts(w)[0]!.setValue("380");
    expect(w.get('[data-testid="editor-left"]').text()).toBe("$120.00 left");
    await w.get('[data-testid="add-line"]').trigger("click");
    expect((amounts(w)[1]!.element as HTMLInputElement).value).toBe("120.00");
    expect(w.get('[data-testid="editor-left"]').text()).toBe("$0.00 left");
    await w.findAll("[data-combobox]")[1]!.setValue("u5a");
    await amounts(w)[1]!.setValue("100");
    await save(w);
    expect(error(w)).toBe("The lines do not add up to the row.");
    expect(writes()).toHaveLength(0);

    await amounts(w)[1]!.setValue("120");
    await save(w);
    expect(writes()).toEqual([
      expect.objectContaining({
        url: "/api/org/past-books/rows/r1/lines",
        method: "PUT",
        body: { orgId: "org-1", lines: [expect.objectContaining({ amount: 380, unit: "u4b", kind: "owner_payment" }), expect.objectContaining({ amount: 120, unit: "u5a" })] },
      }),
    ]);
    expect(w.find('[data-testid="line-editor"]').exists()).toBe(false);
    expect(w.get('[data-row="r1"]').text()).toContain("Unit 4B");
    expect(w.get('[data-row="r1"]').text()).toContain("Labelled");
  });

  it("refuses the wrong sign, a missing home and a missing category in the routes' words", async () => {
    const w = await open();
    await openRow(w, "r1");
    await save(w);
    expect(error(w)).toBe("Choose the home.");
    await w.get("[data-combobox]").setValue("u4b");
    await amounts(w)[0]!.setValue("-500");
    await save(w);
    expect(error(w)).toBe("A line's amount has the wrong sign for its kind or the row.");

    await openRow(w, "r2");
    await save(w);
    expect(error(w)).toBe("Choose a category.");
    expect(writes()).toHaveLength(0);
  });

  it("sends money out signed as the row, with the account's fund and the months", async () => {
    const w = await open();
    await openRow(w, "r2");
    await editor(w).get('select[data-field="category"]').setValue("landscaping");
    await save(w);
    expect(writes()[0]!.body.lines).toEqual([expect.objectContaining({ amount: -120, kind: "expense", category: "landscaping", fund: "f-op" })]);

    await openRow(w, "r1");
    await w.get("[data-combobox]").setValue("u4b");
    await w.get('[data-testid="add-month"]').setValue("2026-03");
    await w.get('[data-testid="add-month"]').setValue("2026-04");
    await save(w);
    expect(writes()[1]!.body.lines[0].forMonths).toEqual([{ month: "2026-03", amount: 250 }, { month: "2026-04", amount: 250 }]);
  });

  it("shows the server's refusal, and asks before changing a row's home", async () => {
    const w = await open();
    failWrite = [{ reason: "year_closed", message: "That year is closed. An admin can reopen it." }];
    await openRow(w, "r1");
    await w.get("[data-combobox]").setValue("u4b");
    await save(w);
    expect(error(w)).toBe("That year is closed. An admin can reopen it.");

    failWrite = [{ reason: "party_differs", message: "These rows are already chosen for another home." }];
    await save(w);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmLabel: "Change Home" }));
    expect(writes().at(-1)!.body).toMatchObject({ replaceParty: true });
    expect(w.find('[data-testid="line-editor"]').exists()).toBe(false);
  });

  it("confirms a suggestion as it stands", async () => {
    const w = await open();
    expect(w.get('[data-row="r6"]').text()).toContain("Suggested: Unit 5A");
    await w.get('[data-row="r6"] [data-testid="row-confirm"]').trigger("click");
    await flushPromises();
    expect(writes()[0]!.body.lines).toEqual([expect.objectContaining({ amount: 200, unit: "u5a", suggestedFrom: "same_payee" })]);
    expect(writes()[0]!.body.lines[0]).not.toHaveProperty("confirmed");
    expect(w.find('[data-row="r6"] [data-testid="row-confirm"]').exists()).toBe(false);
  });

  it("a helper's suggestion: Confirm only for those who may, everyone else reads who can (PB.11a)", async () => {
    const suggestion = () => [line({ id: "l-h", amount: 200, kind: "owner_payment", unit: "u5a", confirmed: false, suggestedFrom: "helper", suggestedBy: "Bob Diaz" })];
    const who = '[data-row="r6"] [data-testid="row-who-confirms"]';
    const button = '[data-row="r6"] [data-testid="row-confirm"]';

    world.rows[5]!.lines = suggestion();
    world.canConfirmHelper = false;
    let w = await open();
    expect(w.find(button).exists()).toBe(false);
    expect(w.get(who).text()).toContain("the Treasurer or the Secretary confirms it");
    w.unmount();

    // A property manager the board's switch admits: confirms, and labels nothing.
    Object.assign(world, { canConfirmHelper: true, canLabel: false, canUpload: false, rows: freshRows() });
    world.rows[5]!.lines = suggestion();
    w = await open();
    expect(w.find(who).exists()).toBe(false);
    expect(w.find('[data-testid="row-label"]').exists()).toBe(false);
    await w.get(button).trigger("click");
    await flushPromises();
    expect(writes()[0]).toMatchObject({ url: "/api/org/past-books/rows/r6/confirm", method: "POST", body: { lineIds: ["l-h"] } });
    expect(writes()[0]!.body).not.toHaveProperty("lines");
  });

  it("a closed year is read only: no label buttons or boxes, and opening a row only shows it", async () => {
    world.state = "closed";
    const w = await open();
    expect(w.get('[data-testid="year-closed"]').text()).toMatch(/^Closed \w{3} \d+, \d{4} by Pat Lee\. It is read only\.$/);
    expect(w.findAll('[data-testid="row-label"]').map((b) => b.text())).toEqual(Array(7).fill("View"));
    expect(w.find('[data-testid="row-confirm"]').exists()).toBe(false);
    expect(w.find('[data-testid="select-all"]').exists()).toBe(false);
    await w.get('[data-row="r3"]').trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(w.get('[data-testid="editor-readonly"]').text()).toContain("Utilities");
    expect(w.find('[data-testid="editor-save"]').exists()).toBe(false);
    expect(editor(w).find("select").exists()).toBe(false);
    expect(w.get('[data-testid="editor-why"]').text()).toBe("2026 is closed, so its rows are read only.");
  });

  it("a closed year owners see says only what they see, and a whole year as Setup does", async () => {
    world.state = "closed";
    world.lockedMonths = ["2026-03", "2026-04"];
    let w = await open();
    expect(w.get('[data-testid="year-shared"]').text()).toBe("Owners see March to April 2026.");
    w.unmount();
    world.lockedMonths = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
    w = await open();
    expect(w.get('[data-testid="year-shared"]').text()).toBe("Owners see all of 2026.");
  });
});

describe("a month shared with owners (docs/plan-past-years-shared-unlabelled.md)", () => {
  it("a row not labelled can be labelled, once, and says so; a labelled row only opens to read", async () => {
    world.lockedMonths = ["2026-03"];
    const w = await open();
    expect(w.get('[data-testid="year-shared"]').text()).toContain("a row with no label yet can be labelled once");
    expect(w.get('[data-row="r3"] [data-testid="row-label"]').text()).toBe("View");
    expect(w.find('[data-row="r3"] input[type="checkbox"]').exists()).toBe(false);
    expect(w.find('[data-row="r1"] input[type="checkbox"]').exists()).toBe(true);
    await openRow(w, "r1");
    expect(w.get('[data-testid="label-once"]').text()).toBe("Owners already see March 2026. This row can be labelled once, and it is recorded. To change it later, shorten the sharing.");
    await w.get("[data-combobox]").setValue("u4b");
    await save(w);
    expect(writes().at(-1)).toMatchObject({ url: "/api/org/past-books/rows/r1/lines", method: "PUT" });
    expect(w.get('[data-row="r1"] [data-testid="row-label"]').text()).toBe("View");
  });

  it("a row labelled after sharing says when and by whom", async () => {
    world.lockedMonths = ["2026-03"];
    world.rows.find((r) => r.id === "r3")!.afterSharing = { at: "2026-06-02T12:00:00Z", by: "Pat Lee" };
    const w = await open();
    expect(w.get('[data-row="r3"] [data-testid="row-after-sharing"]').text()).toBe("Labelled after sharing, Jun 2, 2026, by Pat Lee");
    expect(w.find('[data-row="r4"] [data-testid="row-after-sharing"]').exists()).toBe(false);
  });
});

describe("a deposit across homes (E.4)", () => {
  const values = (w: VueWrapper) => amounts(w).map((a) => (a.element as HTMLInputElement).value);

  it("adds homes in equal shares and saves three lines that add up to the cent", async () => {
    world.rows = [row("d1", "2026-03-03", 1000, "REMOTE ONLINE DEPOSIT # 1")];
    const w = await open();
    await openRow(w, "d1");
    await w.get('[data-testid="add-home"]').trigger("click");
    await w.get('[data-testid="add-home"]').trigger("click");
    expect(values(w)).toEqual(["333.33", "333.33", "333.34"]);
    expect(w.get('[data-testid="editor-left"]').text()).toBe("$0.00 left");
    const homes = w.findAll("[data-combobox]");
    for (const [i, unit] of ["u4b", "u5a", "u4b"].entries()) await homes[i]!.setValue(unit);
    await save(w);
    expect(writes()[0]!.body.lines.map((l: any) => [l.kind, l.unit, l.amount])).toEqual([
      ["owner_payment", "u4b", 333.33], ["owner_payment", "u5a", 333.33], ["owner_payment", "u4b", 333.34],
    ]);
  });

  it("leaves typed amounts that do not add up, gives the new home what is left, and shares again on request", async () => {
    world.rows = [row("d1", "2026-03-03", 1000, "REMOTE ONLINE DEPOSIT # 1")];
    const w = await open();
    await openRow(w, "d1");
    await amounts(w)[0]!.setValue("600");
    await w.get('[data-testid="add-home"]').trigger("click");
    expect(values(w)).toEqual(["600", "400.00"]);
    await amounts(w)[1]!.setValue("100");
    await w.get('[data-testid="split-evenly"]').trigger("click");
    expect(values(w)).toEqual(["500.00", "500.00"]);
  });
});

describe("bulk", () => {
  it("labels the selected rows in one request", async () => {
    const w = await open();
    await w.get('[data-row="r1"] input[type="checkbox"]').trigger("change");
    await w.get('[data-row="r2"] input[type="checkbox"]').trigger("change");
    await w.get('[data-row="r7"] input[type="checkbox"]').trigger("change");
    expect(w.get('[data-testid="bulk-open"]').text()).toBe("Label 3 Rows");
    await w.get('[data-row="r1"] input[type="checkbox"]').trigger("change");
    await w.get('[data-testid="bulk-open"]').trigger("click");
    await flushPromises();
    await editor(w).get('select[data-field="category"]').setValue("maintenance");
    await save(w);
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ url: "/api/org/past-books/lines/bulk", method: "POST" });
    expect(writes()[0]!.body.rowIds).toEqual(["r2", "r7"]);
    expect(writes()[0]!.body.label).toMatchObject({ kind: "expense", category: "maintenance", fund: null });
    expect(writes()[0]!.body.label).not.toHaveProperty("amount");
    expect(toast.success).toHaveBeenCalledWith("2 rows labelled");
  });

  it("refuses a label some rows cannot take, before sending", async () => {
    const w = await open();
    await w.get('[data-row="r1"] input[type="checkbox"]').trigger("change");
    await w.get('[data-row="r2"] input[type="checkbox"]').trigger("change");
    await w.get('[data-testid="bulk-open"]').trigger("click");
    await flushPromises();
    // Rows of both signs share only the either-way kinds.
    expect(editor(w).findAll('select[data-field="kind"] option').map((o) => o.text())).toEqual(["Transfer", "Not ours", "Not explained yet"]);
    await editor(w).get('select[data-field="kind"]').setValue("not_ours");
    await save(w);
    expect(error(w)).toBe("2 of 2 rows cannot take this. Add a note.");
    expect(writes()).toHaveLength(0);
  });
});

describe("Split by Fund", () => {
  it("proposes the selected rows' fund lines, names what it skipped, and confirms them in one request", async () => {
    const w = await open();
    await w.get('[data-row="r1"] input[type="checkbox"]').trigger("change");
    await w.get('[data-row="r2"] input[type="checkbox"]').trigger("change");
    await w.get('[data-testid="split-by-fund"]').trigger("click");
    await flushPromises();
    expect(writes()).toEqual([expect.objectContaining({ url: "/api/org/past-books/rows/split-by-fund", body: { orgId: "org-1", rowIds: ["r1", "r2"] } })]);
    const card = w.get('[data-testid="split-proposal"]');
    expect(card.text()).toContain("Operating: $380.00");
    expect(card.text()).toContain("Special assessment: $120.00");
    expect(card.text()).toContain("GREEN LAWNS: Money out is not split by fund.");
    await card.get('[data-testid="split-confirm"]').trigger("click");
    await flushPromises();
    const bulk = writes()[1]!;
    expect(bulk).toMatchObject({ url: "/api/org/past-books/lines/bulk", method: "POST" });
    expect(bulk.body.rows).toEqual([{ rowId: "r1", lines: expect.arrayContaining([expect.objectContaining({ fund: "f-sa", suggestedFrom: "split_rule" })]) }]);
    expect(toast.success).toHaveBeenCalledWith("1 row split by fund");
    expect(w.find('[data-testid="split-proposal"]').exists()).toBe(false);
    expect(w.get('[data-row="r1"]').text()).toContain("Special assessment");
  });
});

describe("Review with the Assistant", () => {
  const reviewOpen = async (w: VueWrapper) => {
    await w.get('[data-testid="review-open"]').trigger("click");
    await flushPromises();
    return w.get('[data-testid="review-proposal"]');
  };

  it("sends the view's rows not yet labelled, and writes nothing until accepted", async () => {
    const w = await open();
    const card = await reviewOpen(w);
    expect(writes()).toEqual([expect.objectContaining({ url: "/api/org/past-books/review", body: { orgId: "org-1", year: 2026, rowIds: ["r1", "r2", "r6"] } })]);
    expect(card.text()).toContain("Suggested by the assistant: Unit 4B");
    expect(card.text()).toContain("Jane Doe owns Unit 4B.");
    expect(card.text()).toContain("Pat fits two homes.");
    // The one the routes would refuse is not ticked and says why.
    expect(card.get('[data-review-row="r6"] input[type="checkbox"]').attributes("disabled")).toBeDefined();
    expect(card.get('[data-testid="review-problem"]').text()).toContain("Choose the home.");
    await card.get('[data-review-row="r2"] [data-testid="review-reject"]').trigger("click");
    await flushPromises();
    expect(w.find('[data-review-row="r2"]').exists()).toBe(false);
    expect(writes()).toHaveLength(1);
  });

  it("accept-all is one lines/bulk request with the assistant's lines", async () => {
    const w = await open();
    const card = await reviewOpen(w);
    await card.get('[data-testid="review-accept"]').trigger("click");
    await flushPromises();
    const bulks = writes().filter((c) => c.url === "/api/org/past-books/lines/bulk");
    expect(bulks).toHaveLength(1);
    expect(bulks[0]!.body.rows.map((r: any) => [r.rowId, r.lines[0].suggestedFrom, r.lines[0].suggestedReason])).toEqual([
      ["r1", "assistant", "Jane Doe owns Unit 4B."],
      ["r2", "assistant", "Green Lawns is a landscaper."],
    ]);
    expect(toast.success).toHaveBeenCalledWith("2 rows labelled");
    expect(w.find('[data-review-row="r1"]').exists()).toBe(false);
  });

  it("Edit opens the row's editor with the suggestion filled in; saving confirms the person's version", async () => {
    const w = await open();
    const card = await reviewOpen(w);
    await card.get('[data-review-row="r6"] [data-testid="review-edit"]').trigger("click");
    await flushPromises();
    await editor(w).get("[data-combobox]").setValue("u5a");
    await save(w);
    const put = writes().find((c) => c.method === "PUT")!;
    expect(put.url).toBe("/api/org/past-books/rows/r6/lines");
    expect(put.body.lines).toEqual([expect.objectContaining({ kind: "owner_payment", unit: "u5a", suggestedFrom: "assistant", suggestedReason: "Pat could be two homes." })]);
    expect(w.find('[data-review-row="r6"]').exists()).toBe(false);
  });

  it("no button where the assistant is off, for the bookkeeper, or in a closed year", async () => {
    aiOn.value = false;
    expect((await open()).find('[data-testid="review-open"]').exists()).toBe(false);
    aiOn.value = true;
    world.canUpload = false;
    expect((await open()).find('[data-testid="review-open"]').exists()).toBe(false);
    world.canUpload = true;
    world.state = "closed";
    expect((await open()).find('[data-testid="review-open"]').exists()).toBe(false);
  });
});

describe("keyboard at the desk", () => {
  it("moves rows, opens on h and c, and ⌘↩ saves and opens the next", async () => {
    const w = await open();
    const at = (id: string) => w.get(`[data-row="${id}"]`);
    (at("r1").element as HTMLElement).focus();
    await at("r1").trigger("keydown", { key: "ArrowDown" });
    expect(document.activeElement).toBe(at("r2").element);
    await at("r2").trigger("keydown", { key: "ArrowUp" });
    await at("r1").trigger("keydown", { key: "h" });
    await flushPromises();
    expect(document.activeElement?.hasAttribute("data-combobox")).toBe(true);
    await w.get("[data-combobox]").setValue("u4b");
    await editor(w).trigger("keydown", { key: "Enter", metaKey: true });
    await flushPromises();
    expect(writes()).toHaveLength(1);
    // The next row is open, on its first field.
    expect(document.activeElement).toBe(editor(w).get('select[data-field="kind"]').element);
    await editor(w).trigger("keydown", { key: "Escape" });
    await flushPromises();
    expect(document.activeElement).toBe(at("r2").element);
    await at("r2").trigger("keydown", { key: "c" });
    await flushPromises();
    expect(document.activeElement).toBe(editor(w).get('select[data-field="category"]').element);
  });
});

describe("on a phone", () => {
  it("keeps one row of actions: Helpers and Statements and Accounts are behind the ⋯", async () => {
    phone.value = true;
    const w = await open();
    const menu = w.get('[data-testid="header-more"]');
    expect(menu.findAll("button").map((b) => b.text())).toEqual(["Statements and Accounts", "How This Works", "Review with the Assistant"]);
    expect(w.get('[data-testid="upload-statement"]').text()).toBe("Upload");
    expect(w.findAll('[data-testid="statements-toggle"]')).toHaveLength(1);
  });

  it("labels in a sheet with the remainder above Save Lines, and offers no selecting", async () => {
    phone.value = true;
    const w = await open();
    expect(w.find('[data-testid="select-all"]').exists()).toBe(false);
    await openRow(w, "r1");
    const sheet = w.get("[data-sheet]");
    expect(sheet.get("footer [data-testid='editor-left']").text()).toBe("$0.00 left");
    await sheet.get("[data-combobox]").setValue("u4b");
    await sheet.get("form").trigger("submit");
    await flushPromises();
    expect(writes()).toHaveLength(1);
    expect(w.find("[data-sheet]").exists()).toBe(false);
  });
});

describe("who sees the upload (§11)", () => {
  it("the Treasurer can upload from here", async () => {
    const w = await open();
    expect(w.find('[data-testid="upload-statement"]').exists()).toBe(true);
    expect(w.find('[data-stub="upload"]').exists()).toBe(true);
    await w.get('[data-testid="statements-toggle"]').trigger("click");
    expect(w.find('[data-stub="statements"]').exists()).toBe(true);
    expect(w.get('[data-testid="statements-toggle"]').text()).toBe("Hide Statements and Accounts");
  });

  it("a bookkeeper labels and sees no upload", async () => {
    world.canUpload = false;
    const w = await open();
    expect(w.find('[data-testid="upload-statement"]').exists()).toBe(false);
    expect(w.find('[data-testid="statements-toggle"]').exists()).toBe(false);
    expect(w.find('[data-stub="upload"]').exists()).toBe(false);
    expect(w.find('[data-stub="statements"]').exists()).toBe(false);
    expect(calls.some((c) => c.url.endsWith("/accounts"))).toBe(false);
    expect(w.find('[data-testid="row-label"]').exists()).toBe(true);
  });
});

/**
 * Around a save (docs/spec-saving-state.md): another row opened while one was
 * saving was closed by the first one's answer, and a refused Confirm closed the
 * row's editor with the message in it. Each fails on the code before useSaving.
 */
describe("a save that is still running", () => {
  it("keeps its own row open, whatever row is pressed meanwhile", async () => {
    const w = await open();
    await openRow(w, "r4");
    const real = globalThis.$fetch;
    let go!: () => void;
    const wait = new Promise<void>((r) => (go = r));
    vi.stubGlobal("$fetch", async (url: string, o: any) => {
      if (o?.method && o.method !== "GET") await wait;
      return (real as any)(url, o);
    });
    await w.get('[data-testid="editor-save"]').trigger("click");
    await flushPromises();
    await w.get('[data-row="r3"] [data-testid="row-label"]').trigger("click");
    await flushPromises();
    vi.stubGlobal("$fetch", real);
    const before = w.findAll('[data-testid="line-editor"]').length;
    expect((amounts(w)[0]!.element as HTMLInputElement).value).toContain("380");
    expect(before).toBe(1);
    go();
    await flushPromises();
    expect(w.find('[data-testid="line-editor"]').exists()).toBe(false);
  });

  it("a refused Confirm leaves the row's editor open, with the reason", async () => {
    const w = await open();
    await openRow(w, "r6");
    failWrite = [{ reason: "closed", message: "That year was just closed." }];
    await w.get('[data-row="r6"] [data-testid="row-confirm"]').trigger("click");
    await flushPromises();
    expect(w.find('[data-testid="line-editor"]').exists()).toBe(true);
    expect(error(w)).toContain("That year was just closed.");
  });
});

describe("Past Years is off (docs/spec-bank-history-import.md F21)", () => {
  const off = Object.assign(new Error("Not found"), { statusCode: 404, data: { data: { reason: "module_off" } } });
  const text = () => wrapper.get('[data-testid="past-off"]').text();
  afterEach(() => {
    yearsFail = null;
    admin.value = true;
    orgModules.value = {};
  });

  it("tells an admin on Records to choose a level", async () => {
    yearsFail = off;
    orgModules.value = { finance_level: "records" };
    await open();
    expect(text()).toContain("Past Years is off");
    expect(text()).toContain("Your community is on Records");
    expect(text()).toContain("Choose a Level");
  });

  it("tells an admin on another level to turn on Payments", async () => {
    yearsFail = off;
    orgModules.value = { finance_level: "collect", payments: false };
    await open();
    expect(text()).toContain("Turn on Payments in Features to use Past Years.");
    expect(text()).toContain("Open Features");
  });

  it("tells anyone else an admin can, with no button", async () => {
    yearsFail = off;
    admin.value = false;
    await open();
    expect(text()).toContain("An admin can turn it on in Setup › Features.");
    expect(text()).not.toContain("Open Features");
  });

  it("any other failure still offers Try Again", async () => {
    yearsFail = Object.assign(new Error("boom"), { statusCode: 500 });
    await open();
    expect(wrapper.find('[data-testid="past-off"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("Try Again");
  });
});

describe("transfers (docs/spec-bank-history-import.md §5)", () => {
  const pairing = (otherRow: string) => ({ ...line({ amount: -500, kind: "transfer", otherRow, confirmed: false, suggestedFrom: "pairing" }), id: "" });

  it("counts a pair once and confirms one side of each in one request", async () => {
    world.rows = [
      row("t1", "2026-03-03", -500, "Online Transfer to MMA ...2222 transaction#: 1 03/03", { suggestion: pairing("t2") }),
      row("t2", "2026-03-03", 500, "Online Transfer from CHK ...6789 transaction#: 1", { account: "sav", suggestion: pairing("t1") }),
      row("t3", "2026-03-09", 40, "Online Transfer from CHK ...4444 transaction#: 9"),
    ];
    const w = await open();
    const panel = w.get('[data-item="transfers"]');
    expect(panel.text()).toContain("1 transfer · $500.00");
    expect(w.get('[data-unknown="4444"]').text()).toContain("1 transfer came from an account ending 4444, which is not in HOA Connect.");
    await openItem(w, "transfers");
    expect(panel.get('[data-testid="transfer-list"]').findAll("li")).toHaveLength(1);
    calls = [];
    await panel.get('[data-testid="transfers-confirm"]').trigger("click");
    await flushPromises();
    expect(calls.filter((c) => c.method === "POST")).toEqual([
      expect.objectContaining({ url: "/api/org/past-books/lines/bulk", body: { orgId: "org-1", rows: [{ rowId: "t1", lines: [expect.objectContaining({ kind: "transfer", otherRow: "t2", amount: -500 })] }] } }),
    ]);
    calls = [];
    await openItem(w, "unknown|4444");
    const leave = w.findAll("button").find((b) => b.text() === "Leave It Out")!;
    await leave.trigger("click");
    await flushPromises();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ orgId: "org-1", rowIds: ["t3"], label: { kind: "transfer", note: "From an account ending 4444, not in HOA Connect" } });
  });
});

describe("who the money was with (docs/spec-bank-history-import.md F6, F13)", () => {
  const text = readFileSync(resolve(process.cwd(), "tests/fixtures/statements/Chase1111_Activity.csv"), "utf8");
  const fixture = () =>
    readCsvStatement(text, layoutFor(csvHeaders(text))!.map)
      .rows.filter((r) => r.date >= "2025-01-01")
      .map((r) => row(`n${r.n}`, r.date, r.cents / 100, r.name, { uploaded: true, payeeKey: payeeKey({ name: r.name }) }));

  it("labels 44 rows of a payee with no built-in guess in one request, with a vendor added on the way", async () => {
    world.rows = fixture() as ReturnType<typeof freshRows>;
    world.canAddVendors = true;
    const w = await open();
    await showAll(w);
    const hauling = w.get('[data-payee="out|harborview hauling"]');
    expect(hauling.text()).toContain("HARBORVIEW HAULING · 44 rows");
    expect(hauling.find('[data-testid="payee-confirm"]').exists()).toBe(false);
    expect(hauling.get('[data-testid="payee-change"]').text()).toBe("Answer");
    await hauling.get('[data-testid="payee-change"]').trigger("click");
    await hauling.get('[data-choice="all"]').trigger("click");
    const box = w.get('[data-payee="out|harborview hauling"]');
    await box.get('[data-field="category"]').setValue("utilities");
    const search = box.get('[data-field="vendor"] input');
    // The box starts empty; the bank's name is offered under it.
    expect((search.element as HTMLInputElement).value).toBe("");
    // An offer is not a choice (F27).
    expect(box.get('[data-testid="vendor-none"]').text()).toContain("No vendor chosen yet.");
    await search.trigger("focus");
    await flushPromises();
    calls = [];
    await box.get('[data-testid="vendor-add-new"]').trigger("click");
    await flushPromises();
    await box.get('[data-testid="editor-save"]').trigger("click");
    await flushPromises();
    const writes = calls.filter((c) => c.method === "POST");
    expect(writes.map((c) => c.url)).toEqual(["/api/org/vendors", "/api/org/past-books/lines/bulk"]);
    expect(writes[1]!.body.rowIds).toHaveLength(44);
    expect(writes[1]!.body.label).toMatchObject({ kind: "expense", category: "utilities", vendor: "v-new" });
    expect(w.find('[data-payee="out|harborview hauling"]').exists()).toBe(false);
    world.canAddVendors = false;
  });

  it("Label All keeps each row's account fund, unless one is picked for all (F23)", async () => {
    world.moreAccounts = [{ id: "res", name: "Reserve savings", mask: "1111", fund: "f-sa" }];
    const paid = (id: string, account: string) => row(id, "2026-03-03", -100, "PAINTER", { account, payeeKey: "painter" });
    world.rows = [paid("p1", "res"), paid("p2", "res"), paid("p3", "chk")] as ReturnType<typeof freshRows>;
    const w = await open();
    const box = () => w.get('[data-payee="out|painter"]');
    await box().get('[data-testid="payee-change"]').trigger("click");
    await box().get('[data-choice="all"]').trigger("click");
    await box().get('[data-field="category"]').setValue("maintenance");
    expect((box().get('[data-field="fund"]').element as HTMLSelectElement).value).toBe("");
    expect(box().get('[data-testid="fund-note"]').text()).toBe("Each row keeps its own account's fund.");
    await box().get('[data-field="fund"]').setValue("f-op");
    expect(box().get('[data-testid="fund-note"]').text()).toBe("Every row goes to Operating.");
    await box().get('[data-field="fund"]').setValue("");
    calls = [];
    await box().get('[data-testid="editor-save"]').trigger("click");
    await flushPromises();
    expect(writes()[0]!.body.label).toMatchObject({ kind: "expense", fund: null });
  });

  it("reads the sender's new suggestions once a home is on a label (F24)", async () => {
    const paid = (id: string) => row(id, "2026-03-03", 500, "ZELLE FROM JANE DOE", { payeeKey: "jane doe" });
    world.rows = [paid("p1"), paid("p2")] as ReturnType<typeof freshRows>;
    const w = await open();
    await openRow(w, "p1");
    await editor(w).get("[data-combobox]").setValue("u4b");
    // The next read is the server's own copy, not the rows on screen.
    world.rows = world.rows.map((r) => ({ ...r, lines: [] }));
    Object.assign(world.rows[1]!, { suggestion: { ...line({ amount: 500, kind: "owner_payment", unit: "u4b", confirmed: false }), id: "" } });
    calls = [];
    await save(w);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toContain("GET /api/org/past-books/years/2026");
    expect(w.get('[data-row="p2"]').text()).toContain("Unit 4B");
  });

  it("lists by money, and Confirm All reaches a ready payee past the tenth (F26)", async () => {
    world.rows = fixture() as ReturnType<typeof freshRows>;
    for (const r of world.rows as any[]) if (/SERVICE FEE/.test(r.name)) r.suggestion = { ...line({ amount: r.amount, kind: "bank_fee", category: "bank_fees", confirmed: false, suggestedFrom: "pack" }), id: "" };
    const w = await open();
    expect(w.find('[data-payee="bank|fee"]').exists()).toBe(false);
    expect(w.get('[data-testid="payees-review-open"]').text()).toBe("Confirm 1 Ready");
    await w.get('[data-testid="payees-review-open"]').trigger("click");
    expect(w.findAll("[data-review]").map((r) => r.attributes("data-review"))).toEqual(["bank|fee"]);
  });

  it("asks once for an unknown sender's home, says it is remembered, and names the homes when there are several (F7)", async () => {
    world.rows = fixture() as ReturnType<typeof freshRows>;
    for (const r of world.rows as any[]) if (/TESSA MOORHEN/i.test(r.name)) r.homeChoice = "Tessa Moorhen is on Unit 4B and Unit 5A. Choose the home.";
    const w = await open();
    await showAll(w);
    expect(w.text()).toContain("Tessa Moorhen is on Unit 4B and Unit 5A. Choose the home.");
    const id = `in|${payeeKey({ name: "Zelle payment from BRAM KESSELRING" })}`;
    await openItem(w, id);
    const box = w.get(`[data-payee="${id}"]`);
    await box.get('[data-choice="all"]').trigger("click");
    expect((box.get('[data-field="kind"]').element as HTMLSelectElement).value).toBe("owner_payment");
    expect(box.get('[data-testid="remembered-note"]').text()).toBe("Remembered: later payments from this sender will be suggested for this home.");
  });

  it("lists what is left to explain: the fixture's five deposits, once its payees are labelled (E.4)", async () => {
    world.rows = fixture() as ReturnType<typeof freshRows>;
    for (const r of world.rows as any[]) if (r.payeeKey || !/DEPOSIT/.test(r.name)) r.lines = [line({ amount: r.amount, kind: "not_ours", note: "x" })];
    const w = await open();
    const link = w.get('[data-testid="payees-nameless"]');
    expect(link.text()).toContain("5 rows have no name from the bank.");
    await link.get('[data-testid="payees-explain"]').trigger("click");
    await flushPromises();
    expect(ids(w)).toHaveLength(5);
    expect(w.get('[data-testid="explain-text"]').text()).toMatch(/^5 rows, \$[\d,]+\.00, that the bank gives no name for\. They can wait: /);
    for (const r of world.rows as any[]) if (!r.lines.length) r.lines = [line({ amount: r.amount, kind: "other_income", note: "x" })];
    expect((await open()).find('[data-testid="payees-nameless"]').exists()).toBe(false);
  });

  it("groups the bank's fees, confirms them, and filters the list to one payee", async () => {
    world.rows = fixture() as ReturnType<typeof freshRows>;
    for (const r of world.rows as any[]) if (/SERVICE FEE/.test(r.name)) r.suggestion = { ...line({ amount: r.amount, kind: "bank_fee", category: "bank_fees", confirmed: false, suggestedFrom: "pack" }), id: "" };
    const w = await open();
    await showAll(w);
    const fees = w.get('[data-payee="bank|fee"]');
    expect(fees.text()).toContain("Bank fees · 12 rows · $180.00 out");
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    await openItem(w, "bank|fee");
    await fees.get('[data-testid="payee-see"]').trigger("click");
    await flushPromises();
    expect(ids(w)).toHaveLength(12);
    // The page moves to the rows, which sit under the payees (F25).
    expect(scrolled).toHaveBeenCalled();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    calls = [];
    await w.get('[data-payee="bank|fee"] [data-testid="payee-confirm"]').trigger("click");
    await flushPromises();
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ rowIds: expect.any(Array), label: { kind: "bank_fee" } });
  });
});

describe("two presses on Confirm", () => {
  const usual = (kind: string, category: string) => ({ ...line({ amount: -15, kind, category, confirmed: false, suggestedFrom: "pack" }), id: "" });

  it("takes no second press on the next payee for a moment, then takes it (F33)", async () => {
    const bank = (id: string, amount: number, name: string, suggestion: unknown) => row(id, "2026-03-03", amount, name, { payeeKey: name.toLowerCase(), uploaded: true, suggestion });
    world.rows = [
      bank("f1", -15, "SERVICE FEE", usual("bank_fee", "bank_fees")),
      bank("i1", 2, "INTEREST PAYMENT", { ...usual("bank_interest", "interest"), amount: 2 }),
    ];
    const w = await open();
    const confirms = () => w.findAll('[data-testid="payee-confirm"]');
    expect(confirms()).toHaveLength(2);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      calls = [];
      await confirms()[0]!.trigger("click");
      await vi.advanceTimersByTimeAsync(0);
      await flushPromises();
      const posts = () => calls.filter((c) => c.method === "POST").length;
      const first = posts();
      expect(confirms()[0]!.attributes("aria-disabled")).toBe("true");
      await confirms()[0]!.trigger("click");
      expect(posts()).toBe(first);
      await vi.advanceTimersByTimeAsync(800);
      expect(confirms()[0]!.attributes("aria-disabled")).toBeUndefined();
      await confirms()[0]!.trigger("click");
      expect(posts()).toBeGreaterThan(first);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a sender who pays dues and an assessment", () => {
  const owed = (category: string, fund: string, suggestedFrom = "same_payee") => ({ ...line({ kind: "owner_payment", unit: "u4b", category, fund, confirmed: false, suggestedFrom }), id: "" });
  const paid = (id: string, account: string, suggestion: unknown) => row(id, "2026-03-03", 400, "ZELLE FROM TESSA MOORHEN", { account, payeeKey: "tessa moorhen", uploaded: true, suggestion });

  it("confirms once and saves each account's category and fund (F31)", async () => {
    world.rows = [paid("d1", "chk", owed("dues", "f-op")), paid("d2", "sav", owed("assessment", "f-sa"))];
    world.moreAccounts = [{ id: "sav", name: "Special assessment", mask: "2222", fund: "f-sa" }];
    const w = await open();
    const payee = w.get('[data-payee="in|tessa moorhen"]');
    expect(payee.text()).toContain("Dues and Assessments");
    calls = [];
    await payee.get('[data-testid="payee-confirm"]').trigger("click");
    await flushPromises();
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([
      expect.objectContaining({ rowIds: ["d1"], label: expect.objectContaining({ category: "dues", fund: "f-op" }) }),
      expect.objectContaining({ rowIds: ["d2"], label: expect.objectContaining({ category: "assessment", fund: "f-sa" }) }),
    ]);
  });
});

describe("faster labelling (docs/plan-past-years-labelling-speed.md)", () => {
  const paid = (id: string, amount: number, name = "SAMPLE WASTE") => row(id, "2026-03-03", amount, name, { payeeKey: payeeKey({ name }) });
  const tick = async (w: VueWrapper, id: string) => {
    await w.get(`[data-row="${id}"] input[type="checkbox"]`).trigger("change");
    await flushPromises();
  };
  const search = async (w: VueWrapper, words: string) => {
    await w.get('[data-testid="row-search"]').setValue(words);
    await flushPromises();
  };

  beforeEach(() => {
    wide.value = false;
    world.rows = [paid("a", -100), paid("b", -100), paid("c", -450), paid("d", -450), paid("e", -1234.5, "OTHER CO")] as ReturnType<typeof freshRows>;
  });
  afterEach(() => (wide.value = false));

  it("finds rows by words or amount, and ticks every match", async () => {
    const w = await open();
    await search(w, "sample waste");
    expect(ids(w)).toEqual(["a", "b", "c", "d"]);
    expect(w.get('[data-testid="select-every"]').text()).toBe("Select All 4 Matches");
    await w.get('[data-testid="select-every"]').trigger("click");
    expect(w.get('[data-testid="bulk-open"]').text()).toBe("Label 4 Rows");
    await search(w, "$1,234.50");
    expect(ids(w)).toEqual(["e"]);
  });

  it("ticks by amount when a searched list has more than one", async () => {
    const w = await open();
    expect(w.find('[data-testid="amount-picks"]').exists()).toBe(false);
    await search(w, "sample");
    await w.get('[data-amount="-45000"]').trigger("click");
    expect(w.findAll('[data-row] input:checked').map((x) => x.element.closest<HTMLElement>("[data-row]")!.dataset.row)).toEqual(["c", "d"]);
  });

  it("wide: the form is beside the rows as soon as one is ticked, and keeps what was chosen", async () => {
    wide.value = true;
    const w = await open();
    expect(w.find('[data-testid="past-dock"]').exists()).toBe(false);
    await tick(w, "a");
    expect(w.find('[data-testid="bulk-open"]').exists()).toBe(false);
    await editor(w).get('select[data-field="category"]').setValue("utilities");
    await tick(w, "b");
    expect((editor(w).get('select[data-field="category"]').element as HTMLSelectElement).value).toBe("utilities");
    calls = [];
    await save(w);
    expect(writes()[0]!.body.rowIds).toEqual(["a", "b"]);
    expect(w.find('[data-testid="past-dock"]').exists()).toBe(false);
  });

  it("wide: one row opens beside the list, not inside it", async () => {
    wide.value = true;
    const w = await open();
    await openRow(w, "c");
    expect(w.get('[data-testid="row-editor"]').text()).toContain("SAMPLE WASTE");
    expect(w.find('[data-testid="past-rows"] [data-testid="line-editor"]').exists()).toBe(false);
    await tick(w, "a");
    expect(w.find('[data-testid="row-editor"]').exists()).toBe(false);
  });

  it("wide: See the Rows brings a payee's rows ticked", async () => {
    wide.value = true;
    const w = await open();
    await openItem(w, "out|sample waste");
    await w.get('[data-payee="out|sample waste"] [data-testid="payee-see"]').trigger("click");
    await flushPromises();
    expect(w.get('[data-testid="bulk-editor"]').text()).toContain("Label 4 rows · $1,100.00 out");
  });

  it("leaves a loan's payee out of Confirm All (docs/plan-loan-tracking.md §4.3)", async () => {
    const out = (id: string, name: string, kind: string, category: string) => row(id, "2026-03-03", -15, name, { payeeKey: name.toLowerCase(), uploaded: true, suggestion: { ...line({ amount: -15, kind, category, confirmed: false, suggestedFrom: "pack" }), id: "" } });
    world.rows = [out("x", "ALPHA", "bank_fee", "bank_fees"), out("y", "BRAVO", "bank_fee", "bank_fees"), out("z", "FIRST HARBOR", "expense", "loan_interest")] as ReturnType<typeof freshRows>;
    const w = await open();
    await w.get('[data-testid="payees-review-open"]').trigger("click");
    calls = [];
    await w.get('[data-testid="payees-confirm-all"]').trigger("click");
    await flushPromises();
    expect(writes().flatMap((c) => c.body.rowIds)).toEqual(["x", "y"]);
  });

  it("confirms all the ready payees at once, after they are looked over", async () => {
    const fee = (id: string, name: string) => row(id, "2026-03-03", -15, name, { payeeKey: name.toLowerCase(), uploaded: true, suggestion: { ...line({ amount: -15, kind: "bank_fee", category: "bank_fees", confirmed: false, suggestedFrom: "pack" }), id: "" } });
    world.rows = [fee("x", "ALPHA"), fee("y", "BRAVO"), fee("z", "CHARLIE")] as ReturnType<typeof freshRows>;
    const w = await open();
    await w.get('[data-testid="payees-review-open"]').trigger("click");
    await w.get('[data-review="out|charlie"] input').trigger("change");
    calls = [];
    await w.get('[data-testid="payees-confirm-all"]').trigger("click");
    await flushPromises();
    expect(writes().flatMap((c) => c.body.rowIds)).toEqual(["x", "y"]);
    expect(toast.success).toHaveBeenCalledWith("2 rows labelled");
  });

  it("holds a misfit and a payment with no home back from Confirm All, and says why", async () => {
    const paid = (id: string, who: string, amount: number, patch: Record<string, unknown>) =>
      row(id, "2026-03-03", amount, who, { payeeKey: who.toLowerCase(), uploaded: true, suggestion: { ...line({ amount, kind: "owner_payment", category: "dues", unit: "u4b", confirmed: false, suggestedFrom: "same_payee" }), id: "", ...patch } });
    const fee = (id: string, name: string) => row(id, "2026-03-03", -15, name, { payeeKey: name.toLowerCase(), uploaded: true, suggestion: { ...line({ amount: -15, kind: "bank_fee", category: "bank_fees", confirmed: false, suggestedFrom: "pack" }), id: "" } });
    world.rows = [
      fee("x", "ALPHA"), fee("y", "BRAVO"),
      paid("m", "MADE UP ONE", 500, { category: null, misfit: true }),
      paid("n", "MADE UP TWO", 8200, { category: "assessment", unit: null }),
    ] as ReturnType<typeof freshRows>;
    const w = await open();
    expect(w.get('[data-payee="in|made up one"] [data-testid="payee-held"]').text()).toBe("Held back. $500.00 is not this home's dues or an assessment.");
    expect(w.get('[data-payee="in|made up two"] [data-testid="payee-held"]').text()).toBe("Held back. Which home paid is not known.");
    expect(w.find('[data-payee="in|made up one"] [data-testid="payee-confirm"]').exists()).toBe(false);
    await w.get('[data-testid="payees-review-open"]').trigger("click");
    expect(w.findAll("[data-review]").map((r) => r.attributes("data-review"))).toEqual(["out|alpha", "out|bravo"]);
  });

  it("confirms an assessment and dues row with both its lines", async () => {
    const part = (amount: number, category: string, month: string) => ({ ...line({ amount, kind: "owner_payment", category, unit: "u4b", confirmed: false, suggestedFrom: "same_payee", forMonths: [{ month, amount }], monthsBy: "rule" }), id: "" });
    const parts = [part(2634.61, "assessment", "2026-03"), part(400, "dues", "2026-03")];
    world.rows = [row("b", "2026-03-03", 3034.61, "MADE UP ONE", { payeeKey: "made up one", uploaded: true, suggestion: { ...parts[0], amount: 3034.61, forMonths: null, parts } })] as ReturnType<typeof freshRows>;
    const w = await open();
    calls = [];
    await w.get('[data-testid="payee-confirm"]').trigger("click");
    await flushPromises();
    expect(writes()[0]!.body.rows[0].lines.map((l: any) => [l.category, l.amount])).toEqual([["assessment", 2634.61], ["dues", 400]]);
  });
});

describe("questions for you", () => {
  const asked = () => [
    row("q1", "2026-03-01", 500, "ZELLE FROM JANE DOE", { payeeKey: payeeKey({ name: "ZELLE FROM JANE DOE" }) }),
    row("q2", "2026-04-01", 500, "ZELLE FROM JANE DOE", { payeeKey: payeeKey({ name: "ZELLE FROM JANE DOE" }) }),
  ];
  const card = (w: VueWrapper) => w.get('[data-testid="answer-list"]');
  const jane = `in|${payeeKey({ name: "ZELLE FROM JANE DOE" })}`;

  it("previews what each row becomes, and writes only on confirm", async () => {
    world.rows = asked();
    const w = await open();
    expect(card(w).text()).toContain("Which home does");
    await openItem(w, jane);
    await card(w).get('[data-testid="question-home"]').setValue("u4b");
    await card(w).get('[data-testid="question-preview"]').trigger("click");
    expect(card(w).get('[data-testid="question-changes"]').findAll("li")).toHaveLength(2);
    expect(writes()).toEqual([]);
    await card(w).get('[data-testid="question-confirm"]').trigger("click");
    await flushPromises();
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ url: "/api/org/past-books/lines/bulk", body: { rows: [{ rowId: "q1", lines: [{ kind: "owner_payment", unit: "u4b", amount: 500 }] }, { rowId: "q2" }] } });
    await card(w).get('[data-testid="question-show"]').trigger("click");
    expect(ids(w)).toEqual(["q1", "q2"]);
  });

  it("Ask Me Later puts the question away without writing", async () => {
    world.rows = asked();
    const w = await open();
    await openItem(w, jane);
    await card(w).get('[data-testid="question-later"]').trigger("click");
    expect(w.find("[data-item]").exists()).toBe(false);
    expect(card(w).get('[data-testid="answers-away"]').text()).toContain("1 put away for now.");
    expect(writes()).toEqual([]);
  });

  it("a sentence fills the answer and previews it, and writes only on confirm", async () => {
    world.rows = asked();
    const w = await open();
    calls = [];
    const fetched = globalThis.$fetch;
    const sent: any[] = [];
    let said: unknown = { index: 0, answer: { type: "home", unit: "u4b" } };
    vi.stubGlobal("$fetch", async (url: string, o?: any) => (url === "/api/org/past-books/say" ? (sent.push(o.body), { said, credits: 1 }) : (fetched as any)(url, o)));
    try {
      await card(w).get('[data-testid="question-sentence"]').setValue("Jane pays for unit 4B");
      await card(w).get('[data-testid="question-say"]').trigger("submit");
      await flushPromises();
      expect(sent[0]).toMatchObject({ year: 2026, sentence: "Jane pays for unit 4B", questions: [{ kind: "home", rowIds: ["q1", "q2"] }] });
      expect(card(w).get('[data-testid="question-changes"]').findAll("li")).toHaveLength(2);
      expect(writes()).toEqual([]);

      said = null;
      await card(w).get('[data-testid="question-say"]').trigger("submit");
      await flushPromises();
      expect(card(w).get('[data-testid="question-say-note"]').text()).toContain("I couldn't tell");
      expect(card(w).find('[data-testid="question-confirm"]').exists()).toBe(false);
    } finally {
      vi.stubGlobal("$fetch", fetched);
    }
  });

  it("has no sentence box when the assistant is not on", async () => {
    world.rows = asked();
    aiOn.value = false;
    const w = await open();
    expect(card(w).find('[data-testid="question-say"]').exists()).toBe(false);
    aiOn.value = true;
  });

  it("is not shown in a closed year", async () => {
    world.rows = asked();
    world.state = "closed";
    const w = await open();
    expect(w.find('[data-testid="answer-list"]').exists()).toBe(false);
    world.state = "working";
  });
});

describe("questions about past finances (§14.5)", () => {
  const list = async (w: VueWrapper) => {
    await w.get('[data-testid="questions-toggle"]').trigger("click");
    await flushPromises();
  };
  const press = async (w: VueWrapper, selector: string) => {
    await w.get(selector).trigger("click");
    await flushPromises();
  };
  const type = async (w: VueWrapper, words: string) => {
    await w.get('[data-testid="question-form"] textarea').setValue(words);
  };
  const submit = async (w: VueWrapper) => {
    await w.get('[data-testid="question-form"]').trigger("submit");
    await flushPromises();
  };
  const sent = () => writes().filter((c) => c.url.includes("/questions"));

  it.each(["hang", "error", null] as const)("a read that is %s draws no section and never hides the years", async (fail) => {
    Object.assign(asked, { fail, ready: false });
    const w = await open();
    expect(w.find('[data-testid="year-picker"]').exists()).toBe(true);
    expect(w.find('[data-testid="questions-toggle"]').exists()).toBe(false);
    expect(w.find('[data-testid="questions-waiting"]').exists()).toBe(false);
    expect(w.find('[data-testid="questions-failed"]').exists()).toBe(fail === "error");
  });

  it("draws no card when nothing waits", async () => {
    Object.assign(asked, { ready: true, questions: [question("a")] });
    const w = await open();
    expect(w.find('[data-testid="questions-waiting"]').exists()).toBe(false);
    expect(w.get('[data-testid="questions-toggle"]').text()).toBe("Open Questions · 1");
  });

  it("groups the list by who each question waits for, and hides Waiting for you meanwhile", async () => {
    Object.assign(asked, {
      ready: true, waiting: ["a"],
      questions: [
        mine("a"), question("b"), question("c", { askedFor: { memberId: "m-r", name: "Robin Hale", isMe: false } }), question("d"),
        question("e", { state: "answered", answer: "Yes", answeredBy: "Sam Ortiz" }), question("f", { state: "closed", closedBy: "Pat Lee", closedNote: "Found it" }),
      ],
    });
    const w = await open();
    expect(w.find('[data-testid="questions-waiting"]').exists()).toBe(true);
    await list(w);
    expect(w.find('[data-testid="questions-waiting"]').exists()).toBe(false);
    const groups = () => w.findAll('[data-testid="questions-group"] h3').map((x) => x.text());
    expect(groups()).toEqual(["Waiting for you · 1", "Waiting for Robin Hale · 1", "Waiting for Sam Ortiz · 2", "Answered, to read and close · 1"]);
    await w.get('[data-testid="questions-closed-switch"]').setValue(true);
    expect(groups().at(-1)).toBe("Closed · 1");
  });

  it("offers both ways on when the person's access has ended", async () => {
    Object.assign(asked, { ready: true, helpers: true, questions: [question("a", { access: { open: false, endedAt: "2026-03-12T12:00:00Z" } })] });
    const w = await open();
    await list(w);
    const access = w.get('[data-testid="question-access"]');
    expect(access.text()).toContain("Sam Ortiz's access ended Mar 12");
    expect(access.findAll("button").map((b) => b.text())).toEqual(["Give Access Again", "Ask Someone Else"]);
    // Only once, not again among the other buttons.
    expect(w.get('[data-testid="question-buttons"]').text()).not.toContain("Ask Someone Else");
    await press(w, '[data-action="access"]');
    expect((w.get('[data-testid="helper-member"]').element as HTMLSelectElement).value).toBe("m-sam");
  });

  it("gives a helper no button and reads no list of people", async () => {
    Object.assign(asked, { ready: true, helper: true, canAsk: false, waiting: ["a"], questions: [mine("a"), mine("b", { state: "answered", answer: "Two did", answeredBy: "Dana Cole" })] });
    const w = await open();
    expect(w.find('[data-testid="questions-toggle"]').exists()).toBe(false);
    expect(w.get('[data-testid="questions-earlier-toggle"]').text()).toBe("Your Earlier Questions · 1");
    await press(w, '[data-testid="questions-earlier-toggle"]');
    expect(w.get('[data-testid="questions-earlier"]').text()).toContain("Change My Answer");
    expect(calls.some((c) => c.url.endsWith("/questions/people"))).toBe(false);
  });

  it("keeps the words in the form when it can still be answered, and sends the new version next", async () => {
    Object.assign(asked, { ready: true, waiting: ["a"], questions: [mine("a")] });
    const w = await open();
    await press(w, '[data-action="answer"]');
    await type(w, "Two owners did");
    refuse = [{ status: 409, reason: "changed", message: "This question changed since you opened it.", now: mine("a", { version: "v2", question: "Reworded?" }) }];
    await submit(w);
    expect(w.get('[data-testid="question-form"]').text()).toContain("This question changed since you opened it.");
    expect((w.get('[data-testid="question-form"] textarea').element as HTMLTextAreaElement).value).toBe("Two owners did");
    await submit(w);
    expect(sent().map((c) => c.body.seen)).toEqual(["open|m-sam|a", "v2"]);
    expect(sent()[1]!.body.answer).toBe("Two owners did");
    expect(toast.success).toHaveBeenCalledWith("Answer saved");
  });

  it.each([
    ["closed", 409, mine("a", { state: "closed", can: { answer: false, writeDown: false, pass: false, close: false } }), "This question was closed while you were writing."],
    ["their_answer", 403, mine("a", { state: "answered", can: { answer: false, writeDown: false, pass: false, close: false } }), "Dana Cole answered while you were writing."],
    ["not_found", 404, null, "This question is no longer waiting for you."],
    ["not_yours", 403, mine("a", { can: { answer: false, writeDown: false, pass: false, close: false } }), "This question is no longer waiting for you."],
    ["forbidden", 403, null, "Past Years is closed to you."],
  ])("moves the words above the list when the refusal is %s", async (reason, status, now, said) => {
    Object.assign(asked, { ready: true, waiting: ["a"], questions: [mine("a")] });
    const w = await open();
    await press(w, '[data-action="answer"]');
    await type(w, "Two owners did");
    refuse = [{ status, reason, message: reason === "forbidden" ? said : "Refused.", now }];
    await submit(w);
    const kept = w.get('[data-testid="question-kept"]');
    expect(kept.text()).toContain(`${said} Your words were not saved.`);
    expect((kept.get("textarea").element as HTMLTextAreaElement).value).toBe("Two owners did");
    expect(w.find('[data-testid="question-form"]').exists()).toBe(false);
    await press(w, '[data-testid="kept-done"]');
    expect(w.find('[data-testid="question-kept"]').exists()).toBe(false);
  });

  it("says it in a toast when there were no words to keep", async () => {
    Object.assign(asked, { ready: true, questions: [question("a")] });
    const w = await open();
    await list(w);
    await press(w, '[data-action="pass"]');
    await w.get('[data-testid="question-people"]').setValue("m-pat");
    refuse = [{ status: 409, reason: "answered", message: "Refused.", now: question("a", { state: "answered", answer: "Yes", can: { answer: false, writeDown: true, pass: false, close: true } }) }];
    await submit(w);
    expect(toast.error).toHaveBeenCalledWith("Sam Ortiz answered while you were writing.");
    expect(w.find('[data-testid="question-kept"]').exists()).toBe(false);
  });

  it("keeps a refused new question in the sheet, and follows up with the first one's facts", async () => {
    const first = question("a", { state: "closed", answer: "Yes", answeredBy: "Sam Ortiz", year: 2026, account: { id: "chk", name: "Operating checking", mask: "6789" }, closedBy: "Pat Lee", askedFor: { memberId: "m-pat", name: "Pat Lee", isMe: false }, can: { answer: false, writeDown: false, pass: false, close: false } });
    Object.assign(asked, { ready: true, questions: [first] });
    const w = await open();
    await list(w);
    await w.get('[data-testid="questions-closed-switch"]').setValue(true);
    await press(w, '[data-action="follow"]');
    await w.get('[data-testid="ask-words"]').setValue("And after?");
    refuse = [{ status: 409, reason: "quickbooks", message: "QuickBooks leads." }];
    await press(w, '[data-testid="ask-send"]');
    expect(w.get('[data-testid="ask-form"]').text()).toContain("QuickBooks leads.");
    await press(w, '[data-testid="ask-send"]');
    expect(sent().at(-1)!.body).toEqual({ orgId: "org-1", question: "And after?", askedMemberId: "m-pat", follows: "a", year: 2026, accountId: "chk", statementId: null });
    expect(w.find('[data-testid="ask-form"]').exists()).toBe(false);
  });

  it("parks a question while someone is given access, and brings it back with them chosen", async () => {
    Object.assign(asked, { ready: true, helpers: true, questions: [] });
    const w = await open();
    await list(w);
    await press(w, '[data-testid="ask-question"]');
    await w.get('[data-testid="ask-words"]').setValue("Which owners borrowed?");
    await press(w, '[data-testid="give-first"]');
    expect(w.find('[data-testid="ask-form"]').exists()).toBe(false);
    expect(w.get('[data-testid="helpers-parked"]').text()).toContain("Your question is kept.");
    await w.get('[data-testid="helper-member"]').setValue("m-sam");
    await w.get('[data-testid="helper-ack"]').setValue(true);
    await press(w, '[data-testid="helper-grant"]');
    expect((w.get('[data-testid="ask-who"]').element as HTMLSelectElement).value).toBe("m-sam");
    expect((w.get('[data-testid="ask-words"]').element as HTMLTextAreaElement).value).toBe("Which owners borrowed?");
    expect(w.find('[data-testid="helpers-parked"]').exists()).toBe(false);
  });

  it("brings Ask Someone Else back with the person given access chosen in its list", async () => {
    Object.assign(asked, { ready: true, helpers: true, questions: [question("a", { askedFor: { memberId: "m-r", name: "Robin Hale", isMe: false } })] });
    const w = await open();
    await list(w);
    await press(w, '[data-action="pass"]');
    await press(w, '[data-testid="question-form"] [data-testid="give-first"]');
    await w.get('[data-testid="helper-member"]').setValue("m-sam");
    await w.get('[data-testid="helper-ack"]').setValue(true);
    await press(w, '[data-testid="helper-grant"]');
    const who = w.get('[data-testid="question-people"]').element as HTMLSelectElement;
    expect(who.selectedOptions[0]?.textContent).toBe("Sam Ortiz");
    await submit(w);
    expect(sent().at(-1)!.body.askedMemberId).toBe("m-sam");
    expect(toast.success).toHaveBeenCalledWith("Now waiting for Sam Ortiz");
  });

  it("keeps two people of the same name in groups of their own", async () => {
    Object.assign(asked, { ready: true, questions: [question("a"), question("b", { askedFor: { memberId: "m-sam2", name: "Sam Ortiz", isMe: false } })] });
    const w = await open();
    await list(w);
    expect(w.findAll('[data-testid="questions-group"] h3').map((x) => x.text())).toEqual(["Waiting for Sam Ortiz · 1", "Waiting for Sam Ortiz · 1"]);
  });
});

describe("files on a question and its answer (§14.5, OQ.7)", () => {
  const press = async (w: VueWrapper, selector: string) => {
    await w.get(selector).trigger("click");
    await flushPromises();
  };
  const choose = async (w: VueWrapper, within: string, file: File) => {
    const input = w.get(`[data-testid="${within}"] [data-testid="question-file"]`);
    Object.defineProperty(input.element, "files", { value: [file], configurable: true });
    await input.trigger("change");
  };
  const pdf = (name = "scan.pdf") => new File(["%PDF-1.4"], name, { type: "application/pdf" });
  const submit = async (w: VueWrapper, form = "question-form") => {
    await w.get(`[data-testid="${form}"]`).trigger("submit");
    await flushPromises();
  };
  const real = globalThis.$fetch;
  /** The file route's next answers: true stores it, a string refuses it. */
  let next: Array<true | string> = [];
  let posts: Array<{ url: string; body: any }> = [];
  const serve = (saved: () => ReturnType<typeof question>) =>
    vi.stubGlobal("$fetch", async (url: string, o: any = {}) => {
      if (o.method !== "POST" || !url.startsWith("/api/org/past-books/questions")) return (real as any)(url, o);
      posts.push({ url, body: o.body });
      const now = saved();
      if (url.endsWith("/file")) {
        const answer = next.shift() ?? true;
        if (answer !== true) throw Object.assign(new Error(answer), { statusCode: 400, data: { message: answer } });
        const stored = { ...now, ...(o.body.get("which") === "answer" ? { hasAnswerFile: true } : { hasFile: true }) };
        asked.questions = [stored];
        return { question: stored };
      }
      asked.questions = [now];
      asked.waiting = [];
      return { question: now };
    });
  beforeEach(() => {
    next = [];
    posts = [];
  });
  afterEach(() => void vi.stubGlobal("$fetch", real));
  const answered = () => mine("a", { state: "answered", version: "v2", answer: "Two did", answeredBy: "Dana Cole", askedFor: { memberId: "m-dana", name: "Dana Cole", isMe: true } });

  it("saves the words, then the file; a refused file leaves them saved and tries the file alone", async () => {
    Object.assign(asked, { ready: true, waiting: ["a"], questions: [mine("a")] });
    serve(answered);
    next = ["Attach a photo (JPEG, PNG or WebP) or a PDF."];
    const w = await open();
    await press(w, '[data-action="answer"]');
    await w.get('[data-testid="question-form"] textarea').setValue("Two did");
    await choose(w, "question-form", pdf());
    await submit(w);
    expect(posts.map((p) => p.url.split("/").at(-1))).toEqual(["answer", "file"]);
    expect(posts[1]!.body.get("seen")).toBe("v2");
    // It no longer waits for them, but stays until the file is settled.
    const form = w.get('[data-testid="questions-waiting"] [data-testid="question-form"]');
    expect(form.text()).toContain("Your answer is saved. The file was not attached.");
    expect(form.text()).toContain("Chosen: scan.pdf");
    expect((form.get("textarea").element as HTMLTextAreaElement).value).toBe("Two did");
    expect(form.get('[data-testid="question-save"]').text()).toBe("Try the File Again");
    await submit(w);
    expect(posts.map((p) => p.url.split("/").at(-1))).toEqual(["answer", "file", "file"]);
    expect(w.find('[data-testid="question-form"]').exists()).toBe(false);
  });

  it("sends nothing while the chosen file is the wrong kind or over 4 MB", async () => {
    Object.assign(asked, { ready: true, waiting: ["a"], questions: [mine("a")] });
    const w = await open();
    await press(w, '[data-action="answer"]');
    await w.get('[data-testid="question-form"] textarea').setValue("Two did");
    for (const [file, said] of [
      [new File(["x"], "a.txt", { type: "text/plain" }), "Attach a photo (JPEG, PNG or WebP) or a PDF."],
      [new File([new Uint8Array(4 * 1024 * 1024 + 1)], "big.pdf", { type: "application/pdf" }), "That file is over 4 MB."],
    ] as const) {
      await choose(w, "question-form", file);
      expect(w.get('[data-testid="question-form"]').text()).toContain(said);
      expect(w.get('[data-testid="question-save"]').attributes("disabled")).toBeDefined();
      await submit(w);
    }
    expect(writes().filter((c) => c.url.includes("/questions"))).toEqual([]);
  });

  it("in the Ask sheet, says who will open it and keeps the sheet when only the file fails", async () => {
    Object.assign(asked, { ready: true, questions: [] });
    serve(() => question("n", { askedFor: { memberId: "m-pat", name: "Pat Lee", isMe: false } }));
    next = ["Your association has run out of file storage."];
    const w = await open();
    await press(w, '[data-testid="questions-toggle"]');
    await press(w, '[data-testid="ask-question"]');
    expect(w.find('[data-testid="question-file-note"]').exists()).toBe(false);
    await w.get('[data-testid="ask-who"]').setValue("m-pat");
    expect(w.get('[data-testid="question-file-note"]').text()).toBe("Pat Lee will be able to open this file.");
    await w.get('[data-testid="ask-words"]').setValue("What was this?");
    await choose(w, "ask-form", pdf());
    await press(w, '[data-testid="ask-send"]');
    const again = w.get('[data-testid="ask-file-again"]');
    expect(again.text()).toContain("The question is saved, and Pat Lee can see it.");
    expect(again.text()).toContain("run out of file storage");
    expect(again.text()).toContain("What was this?");
    await press(w, '[data-testid="ask-send"]');
    expect(posts.map((p) => p.url.split("/").at(-1))).toEqual(["questions", "file", "file"]);
    expect(w.find('[data-testid="ask-file-again"]').exists()).toBe(false);
  });

  const written = (over: Record<string, unknown> = {}) =>
    mine("a", {
      state: "answered", answer: "They said the roof", answeredBy: "Sam Ortiz", writtenDown: true, hasAnswerFile: true,
      answerFile: { name: "check.jpg", addedBy: "Sam Ortiz", theirs: true }, can: { answer: true, writeDown: false, pass: false, close: false }, ...over,
    });

  it("keeps a written-down answer's file unless Remove is chosen, which only saving carries out", async () => {
    Object.assign(asked, { ready: true, waiting: ["a"], questions: [written()] });
    serve(answered);
    const w = await open();
    expect(w.find('[data-testid="answer-file-by"]').exists()).toBe(false);
    await press(w, '[data-action="change"]');
    const form = () => w.get('[data-testid="question-form"]');
    expect(form().text()).toContain("check.jpg");
    expect(form().text()).toContain("Added by Sam Ortiz with the written-down answer");
    await press(w, '[data-testid="answer-file-remove"]');
    expect(form().text()).toContain("check.jpg will be removed when you save.");
    await press(w, '[data-testid="answer-file-keep"]');
    await w.get('[data-testid="question-form"] textarea').setValue("Two did");
    await submit(w);
    expect(posts[0]!.body).not.toHaveProperty("removeFile");
  });

  it("sends the removal with the answer, and not when a new file takes its place", async () => {
    Object.assign(asked, { ready: true, waiting: ["a"], questions: [written()] });
    serve(() => written());
    const w = await open();
    await press(w, '[data-action="change"]');
    await press(w, '[data-testid="answer-file-remove"]');
    await submit(w);
    expect(posts.at(-1)!.body).toMatchObject({ removeFile: true, answer: "They said the roof" });
  });

  it("does not ask for a removal when a new file takes its place", async () => {
    Object.assign(asked, { ready: true, waiting: ["a"], questions: [written()] });
    serve(() => written());
    const w = await open();
    await press(w, '[data-action="change"]');
    await press(w, '[data-testid="answer-file-remove"]');
    await choose(w, "question-form", pdf());
    expect(w.get('[data-testid="question-form"]').text()).toContain("It replaces the file attached now.");
    expect(w.find('[data-testid="answer-file-remove"]').exists()).toBe(false);
    posts = [];
    await submit(w);
    expect(posts[0]!.body).not.toHaveProperty("removeFile");
  });

  it("says on the card who added a file the person asked did not", async () => {
    Object.assign(asked, {
      ready: true, waiting: ["a", "b"],
      questions: [
        written({ writtenDown: false, answeredBy: "Dana Cole", answerFile: { name: "check.jpg", addedBy: "Sam Ortiz", theirs: false } }),
        { ...written({ writtenDown: false, answerFile: { name: "old.pdf", addedBy: null, theirs: false } }), id: "b" },
      ],
    });
    const w = await open();
    expect(w.findAll('[data-testid="answer-file-by"]').map((n) => n.text())).toEqual(["Added by Sam Ortiz", "Added with the written-down answer"]);
  });

  it("links each file under what it belongs to, through the question's route", async () => {
    Object.assign(asked, { ready: true, waiting: ["a"], questions: [mine("a", { state: "answered", answer: "Yes", answeredBy: "Sam Ortiz", hasFile: true, hasAnswerFile: true })] });
    const w = await open();
    expect(w.get('[data-testid="question-file-link"]').attributes("href")).toBe("/api/org/past-books/questions/a/file?orgId=org-1&which=question");
    expect(w.get('[data-testid="question-answer"] [data-testid="answer-file-link"]').attributes("href")).toContain("which=answer");
  });
});

describe("questions on rows (§14.5)", () => {
  const press = async (w: VueWrapper, selector: string) => {
    await w.get(selector).trigger("click");
    await flushPromises();
  };
  const tick = async (w: VueWrapper, ...rowIds: string[]) => {
    for (const id of rowIds) await w.get(`[data-row="${id}"] input[type="checkbox"]`).trigger("change");
    await flushPromises();
  };
  const here = (rowId: string, year = 2026) => ({ status: "here", rowId, year, date: `${year}-03-04`, amount: -45, name: "Wire fee", text: "Wire fee", note: null });
  const gone = { status: "removed", rowId: null, date: null, amount: null, name: null, text: "Mar 4, 2026 · Wire fee · −$45.00", note: "This row was removed with its statement." };
  const mark = (w: VueWrapper, id: string) => w.find(`[data-row="${id}"] [data-testid="row-question-mark"]`);
  const chip = (w: VueWrapper) => w.find('[data-chip="only"]');
  const ready = (patch: Partial<typeof asked> = {}) => Object.assign(asked, { ready: true, ...patch });
  const answered = { state: "answered", answer: "Yes", answeredBy: "Sam Ortiz" };
  const sentAsk = () => writes().filter((c) => c.url === "/api/org/past-books/questions");
  const send = async (w: VueWrapper) => {
    await w.get('[data-testid="ask-who"]').setValue("m-pat");
    await w.get('[data-testid="ask-words"]').setValue("What was this?");
    await press(w, '[data-testid="ask-send"]');
  };

  it("keeps the row's open-question mark apart from its other fund's account note", async () => {
    world.rows.push(row("s1", "2026-05-02", -900, "ROOFER", { lines: [line({ amount: -900, category: "repairs", fund: "f-sa" })] }));
    ready({ questions: [question("a", { rows: [here("r1"), here("s1")] })] });
    const w = await open();
    const through = (id: string) => w.find(`[data-row="${id}"] [data-testid="row-through"]`);
    expect(mark(w, "r1").exists()).toBe(true);
    expect(through("r1").exists()).toBe(false);
    expect(mark(w, "s1").exists()).toBe(true);
    expect(through("s1").text()).toBe("Paid from Operating checking ••6789");
    expect(w.get('[data-row="s1"]').attributes("aria-label")).toContain("Labelled, Paid from Operating checking ••6789");
  });

  it("shows only open and answered questions, not closed ones", async () => {
    ready({ questions: [question("a", { rows: [here("r1")] }), question("b", { rows: [here("r2")], ...answered }), question("c", { rows: [here("r3")], state: "closed", closedBy: "Pat Lee" })] });
    const w = await open();
    expect(w.get('#py-show option[value="question"]').text()).toBe("Has an open question · 2");
    await w.get("#py-show").setValue("question");
    await flushPromises();
    expect(ids(w)).toEqual(["r1", "r2"]);
  });

  it("offers no such choice while no row has a question", async () => {
    ready();
    const w = await open();
    expect(w.find('#py-show option[value="question"]').exists()).toBe(false);
  });

  it("marks the row: who it waits on, who answered, or how many, and nothing for closed", async () => {
    ready({
      questions: [
        question("a", { rows: [here("r1")] }),
        question("b", { rows: [here("r2")], ...answered }),
        question("c", { rows: [here("r3")] }),
        question("d", { rows: [here("r3")] }),
        question("e", { rows: [here("r4")], state: "closed", closedBy: "Pat Lee" }),
        mine("f", { rows: [here("r5")] }),
      ],
    });
    const w = await open();
    expect(mark(w, "r1").text()).toBe("Question for Sam Ortiz");
    expect(mark(w, "r2").text()).toBe("Sam Ortiz answered");
    expect(mark(w, "r3").text()).toBe("2 open questions");
    expect(mark(w, "r4").exists()).toBe(false);
    expect(mark(w, "r5").text()).toBe("Question for you");
  });

  it("shows a row's questions above its notes, closed ones too, newest first, without their rows", async () => {
    ready({ questions: [question("a", { rows: [here("r1")], askedAt: "2026-03-01T12:00:00Z" }), question("b", { rows: [here("r1")], askedAt: "2026-03-02T12:00:00Z", state: "closed", closedBy: "Pat Lee" }), question("c", { rows: [here("r2")] })] });
    world.canNote = true;
    const w = await open();
    await press(w, '[data-row="r1"] [data-testid="row-notes"]');
    const panel = w.get('[data-testid="row-notes-panel"]');
    expect(panel.findAll("[data-question-card]").map((c) => c.attributes("data-question-card"))).toEqual(["b", "a"]);
    expect(panel.text()).toContain("Pat Lee asked Sam Ortiz");
    expect(panel.text()).not.toContain("Wire fee");
    expect(panel.find('[data-action="see"]').exists()).toBe(false);
    expect(panel.text().indexOf("Questions")).toBeLessThan(panel.text().indexOf("Notes"));
  });

  it("asks about one row, sending its id and nothing else about it", async () => {
    ready();
    const w = await open();
    const ask = w.get('[data-row="r2"] [data-testid="row-ask"]');
    expect(ask.attributes("aria-label")).toBe("Ask about Mar 4, 2026, GREEN LAWNS");
    await ask.trigger("click");
    await flushPromises();
    expect(w.get('[data-testid="ask-rows"]').text()).toContain("GREEN LAWNS");
    expect(w.find('[data-testid="ask-year"]').exists()).toBe(false);
    await send(w);
    expect(sentAsk()[0]!.body).toEqual({ orgId: "org-1", question: "What was this?", askedMemberId: "m-pat", rowIds: ["r2"] });
  });

  it("asks about the ticked rows and then clears the ticks", async () => {
    ready();
    const w = await open();
    await tick(w, "r1", "r2", "r3", "r4");
    expect(w.get('[data-testid="ask-rows-open"]').text()).toBe("Ask About 4 Rows");
    await press(w, '[data-testid="ask-rows-open"]');
    expect(w.get('[data-testid="ask-rows"]').text()).toContain("and 1 more");
    await send(w);
    expect(sentAsk()[0]!.body.rowIds).toEqual(["r1", "r2", "r3", "r4"]);
    expect(w.find('[data-testid="ask-rows-open"]').exists()).toBe(false);
  });

  it("asks about 100 rows or fewer", async () => {
    ready();
    world.rows = Array.from({ length: 101 }, (_, i) => row(`m${i}`, "2026-03-03", -1, "FEE"));
    const w = await open();
    await w.get('[data-row="m0"] input[type="checkbox"]').trigger("change");
    await w.get('[data-testid="select-all"]').trigger("change");
    expect((w.get('[data-testid="ask-rows-open"]').element as HTMLButtonElement).disabled).toBe(true);
    expect(w.get('[data-testid="ask-too-many"]').text()).toBe("Ask about 100 rows or fewer.");
  });

  it("offers no Ask to someone who cannot ask, before the schema, or on a helper's screen", async () => {
    for (const patch of [{ canAsk: false }, { ready: false }]) {
      Object.assign(asked, { ready: true, canAsk: true, ...patch });
      const w = await open();
      expect(w.find('[data-testid="row-ask"]').exists()).toBe(false);
      await tick(w, "r1");
      expect(w.find('[data-testid="ask-rows-open"]').exists()).toBe(false);
    }
  });

  it("in a closed year an asker ticks only to ask: no labelling, no dock", async () => {
    ready();
    world.state = "closed";
    world.lockedMonths = ["2026-03"];
    wide.value = true;
    const w = await open();
    await tick(w, "r1", "r3");
    const bar = w.get('[data-testid="selection-bar"]');
    expect(bar.text()).toContain("2 selected");
    expect(bar.text()).toContain("Ask About 2 Rows");
    for (const id of ["bulk-open", "split-by-fund", "select-every", "review-open"]) expect(w.find(`[data-testid="${id}"]`).exists()).toBe(false);
    for (const id of ["past-dock", "bulk-editor", "line-editor", "amount-picks"]) expect(w.find(`[data-testid="${id}"]`).exists()).toBe(false);
    await w.get('[data-testid="row-search"]').setValue("FPL");
    expect(w.find('[data-testid="amount-picks"]').exists()).toBe(false);
    wide.value = false;
  });

  it("in a closed year nobody else ticks, and no phone does", async () => {
    world.state = "closed";
    Object.assign(asked, { ready: true, canAsk: false });
    let w = await open();
    expect(w.find('[data-row="r1"] input[type="checkbox"]').exists()).toBe(false);
    asked.canAsk = true;
    phone.value = true;
    w = await open();
    expect(w.find('[data-row="r1"] input[type="checkbox"]').exists()).toBe(false);
    expect(w.find('[data-row="r1"] [data-testid="row-ask"]').exists()).toBe(true);
  });

  it("an asker in an open year labels, ticks and uses the desk keys as before", async () => {
    ready({ questions: [question("a", { rows: [here("r1")] })] });
    const w = await open();
    await tick(w, "r1", "r2");
    expect(w.get('[data-testid="bulk-open"]').text()).toBe("Label 2 Rows");
    expect(w.find('[data-testid="split-by-fund"]').exists()).toBe(true);
    await w.get('[data-row="r1"]').trigger("keydown", { key: " " });
    expect(w.get('[data-testid="bulk-open"]').text()).toBe("Label 1 Row");
    await w.get('[data-row="r1"]').trigger("keydown", { key: "h" });
    await flushPromises();
    expect(w.find('[data-testid="line-editor"]').exists()).toBe(true);
  });

  it("See the Rows narrows the list, and the chip says which question until it is cleared", async () => {
    ready({ questions: [question("a", { question: "Who was the $9,600.00 in May paid to, and was it approved?", rows: [here("r1"), here("r3"), gone] })] });
    const w = await open();
    await press(w, '[data-testid="questions-toggle"]');
    const button = w.get('[data-action="see"]');
    expect(button.text()).toBe("See the 2 Rows");
    expect(w.get('[data-testid="question-about"]').text()).toContain("This row was removed with its statement.");
    await button.trigger("click");
    await flushPromises();
    expect(ids(w)).toEqual(["r1", "r3"]);
    expect(chip(w).text()).toBe("Question: Who was the $9,600.00 in May paid to, an…");
    await chip(w).trigger("click");
    await flushPromises();
    expect(chip(w).exists()).toBe(false);
    expect(ids(w)).toHaveLength(7);
  });

  it("rows in two years open the first and say how many are in the other, keeping the filter", async () => {
    ready({ questions: [question("a", { rows: [here("r1"), here("o1", 2025)] })] });
    const w = await open();
    await press(w, '[data-testid="questions-toggle"]');
    await press(w, '[data-action="see"]');
    expect(ids(w)).toEqual(["o1"]);
    expect(replaced.at(-1).query.year).toBe("2025");
    expect(w.get('[data-testid="only-other-year"]').text()).toContain("1 more row is in 2026.");
    await press(w, '[data-testid="only-other-year"] button');
    expect(ids(w)).toEqual(["r1"]);
    expect(chip(w).exists()).toBe(true);
    expect(w.get('[data-testid="only-other-year"]').text()).toContain("1 more row is in 2025.");
  });
});

describe("a link to one question (§14.5, the bell)", () => {
  const card = (w: VueWrapper, id: string) => w.find(`[data-question-section] [data-question-card="${id}"]`);
  /** The link is followed after the read, then drawn. */
  const linked = async (id: string) => {
    query.question = id;
    replaced.length = 0;
    const w = await open();
    await flushPromises();
    return w;
  };
  const gone = () => expect(replaced.at(-1)).toEqual({ query: {} });

  beforeEach(() => {
    asked.ready = true;
    asked.questions = [
      mine("w1"),
      question("o1"),
      question("c1", { state: "closed", closedBy: "Pat Lee", closedAt: "2026-04-01T12:00:00Z", can: { answer: false, writeDown: false, pass: false, close: false } }),
    ];
    asked.waiting = ["w1"];
  });
  afterEach(() => delete query.question);

  it("an asker: one that waits is in Waiting for you, its words focused, and the address is cleaned", async () => {
    const w = await linked("w1");
    expect(card(w, "w1").exists()).toBe(true);
    expect(w.find('[data-testid="questions-list"]').exists()).toBe(false);
    expect(document.activeElement).toBe(card(w, "w1").get("[data-question-words]").element);
    expect(w.find('[data-testid="question-missing"]').exists()).toBe(false);
    gone();
  });

  it("an asker: another opens Open questions, a closed one with closed ones shown", async () => {
    let w = await linked("o1");
    expect(document.activeElement).toBe(card(w, "o1").get("[data-question-words]").element);
    w = await linked("c1");
    expect(w.find('[data-testid="questions-list"]').exists()).toBe(true);
    expect(document.activeElement).toBe(card(w, "c1").get("[data-question-words]").element);
    gone();
  });

  it("a helper: one they answered opens Your Earlier Questions", async () => {
    Object.assign(asked, { helper: true, canAsk: false, waiting: [], questions: [mine("a1", { state: "answered", answer: "The roof", answeredBy: "Dana Cole" })] });
    const w = await linked("a1");
    expect(w.find('[data-testid="questions-earlier"]').exists()).toBe(true);
    expect(document.activeElement).toBe(card(w, "a1").get("[data-question-words]").element);
    gone();
  });

  it("a helper: one closed without an answer is among their earlier questions, with its note", async () => {
    const none = { answer: false, writeDown: false, pass: false, close: false };
    const closed = mine("n1", { question: "Who paid the roofer?", state: "closed", closedBy: "Pat Lee", closedAt: "2026-04-01T12:00:00Z", closedNote: "We found the invoice", can: none });
    Object.assign(asked, { helper: true, canAsk: false, waiting: [], questions: [closed] });
    const w = await linked("n1");
    expect(w.get('[data-testid="questions-earlier-toggle"]').text()).toBe("Your Earlier Questions · 1");
    expect(w.get('[data-testid="questions-earlier"]').text()).toContain("We found the invoice");
    expect(document.activeElement).toBe(card(w, "n1").get("[data-question-words]").element);
    expect(w.find('[data-testid="question-missing"]').exists()).toBe(false);
    gone();
  });

  it("a question that is not theirs or not there says so", async () => {
    Object.assign(asked, { helper: true, canAsk: false });
    const w = await linked("nope");
    expect(w.get('[data-testid="question-missing"]').text()).toBe("That question can't be shown. It may have been put to someone else.");
    expect(w.get('[data-testid="question-missing"]').attributes("role")).toBe("status");
    gone();
  });

  it("a failed read says nothing about the question and keeps the address for Try Again", async () => {
    asked.fail = "error";
    const w = await linked("w1");
    expect(w.find('[data-testid="question-missing"]').exists()).toBe(false);
    expect(replaced).toEqual([]);
  });
});

describe("the header's ⋯ menu (docs/plan-past-years-simpler.md, change 4)", () => {
  const menu = (w: VueWrapper) => w.get('[data-testid="header-more"]').findAll("button").map((b) => b.text());
  const everything = () => Object.assign(asked, { ready: true, helpers: true, questions: [question("a")] });

  it("holds the rest of the header, in order, beside Upload Statements", async () => {
    everything();
    const w = await open();
    expect(menu(w)).toEqual(["Statements and Accounts", "Earlier Records", "Helpers", "Open Questions · 1", "How This Works", "Review with the Assistant"]);
    expect(w.get("header").findAll("button").filter((b) => !b.element.closest('[data-testid="header-more"]')).map((b) => b.text())).toEqual(["Upload Statements"]);
  });

  it("is the same on a phone, without Earlier Records, which needs a computer", async () => {
    everything();
    phone.value = true;
    expect(menu(await open())).toEqual(["Statements and Accounts", "Helpers", "Open Questions · 1", "How This Works", "Review with the Assistant"]);
  });

  it("gives someone who cannot upload no statements, earlier records or review", async () => {
    Object.assign(asked, { ready: true, questions: [] });
    world.canUpload = false;
    expect(menu(await open())).toEqual(["Open Questions", "How This Works"]);
  });

  it("gives a helper only How This Works", async () => {
    Object.assign(asked, { ready: true, helper: true, canAsk: false });
    Object.assign(world, { canUpload: false, canLabel: false });
    expect(menu(await open())).toEqual(["How This Works"]);
  });

  it("has no How This Works without a guide, and opens one where there is", async () => {
    guides.available = false;
    expect((await open()).find('[data-testid="guide-trigger"]').exists()).toBe(false);
    guides.available = true;
    const w = await open();
    await w.get('[data-testid="guide-trigger"]').trigger("click");
    expect(guides.shown).toBe(1);
  });

  it("offers Review only on the rows", async () => {
    const w = await open();
    expect(menu(w)).toContain("Review with the Assistant");
    await w.get('[data-tab="summary"]').trigger("click");
    await flushPromises();
    expect(menu(w)).not.toContain("Review with the Assistant");
  });

  it("opens Earlier records", async () => {
    const w = await open();
    await w.get('[data-testid="load-earlier-records"]').trigger("click");
    expect(w.find('[data-testid="reference-open"]').exists()).toBe(true);
  });
});

describe("the year bar and Summary (change 5)", () => {
  const summary = async (w: VueWrapper) => {
    await w.get('[data-tab="summary"]').trigger("click");
    await flushPromises();
  };
  const bar = (w: VueWrapper) => w.get('[data-testid="year-bar"]');

  it("says how much is left, each row once", async () => {
    const w = await open();
    expect(bar(w).get('[data-testid="to-do"]').text()).toBe("4 of 7 to do");
    expect(bar(w).findAll("option").map((o) => o.text())).toEqual(["2026"]);
  });

  it("counts a row that is unlabelled, needs a look and is still to explain once", () => {
    const rows = [
      row("a", "2026-01-01", -10, "DEPOSIT"),
      row("b", "2026-01-02", 10, "X", { lines: [line({ amount: 10, kind: "unexplained" })] }),
      row("c", "2026-01-03", -10, "FPL", { lines: [line({ amount: -10, category: "utilities", fund: "f-op" })] }),
    ];
    expect(toDoCount(rows as never)).toBe(2);
  });

  it("keeps the downloads, the charts and Close Year in Summary, not above the rows", async () => {
    const w = await open();
    for (const id of ["close-year", "summary-csv", "progress-csv", "year-source"]) expect(w.find(`[data-testid="${id}"]`).exists(), id).toBe(false);
    expect(w.find('[data-stub="charts"]').exists()).toBe(false);
    expect(w.text()).not.toContain("Start of your books");
    await summary(w);
    const tools = w.get('[data-testid="year-tools"]');
    expect(tools.get('[data-testid="summary-csv"]').text()).toBe("Download Summary CSV");
    expect(tools.get('[data-testid="progress-csv"]').text()).toBe("Rows for QuickBooks");
    expect(tools.get('[data-testid="close-year"]').text()).toBe("Close Year");
    expect(tools.find('[data-stub="charts"]').exists()).toBe(true);
    expect(tools.text()).toContain("From bank statements. Not reviewed.");
    expect(tools.text()).toContain("Start of your books");
  });

  it("keeps Reopen Year by the year picker of a closed year, and Summary has no Close", async () => {
    world.state = "closed";
    world.rows = [row("r3", "2026-03-05", -80, "FPL", { lines: [line({ amount: -80, category: "utilities", fund: "f-op" })] })];
    const w = await open();
    expect(bar(w).find('[data-testid="year-closed"]').exists()).toBe(true);
    expect(bar(w).find('[data-testid="to-do"]').exists()).toBe(false);
    await summary(w);
    expect(w.find('[data-testid="close-year"]').exists()).toBe(false);
  });

  it("gives a helper the downloads and no Close Year or charts", async () => {
    asked.helper = true;
    Object.assign(world, { canUpload: false, canLabel: false });
    const w = await open();
    await summary(w);
    expect(w.find('[data-testid="summary-csv"]').exists()).toBe(true);
    expect(w.find('[data-testid="close-year"]').exists()).toBe(false);
    expect(w.find('[data-stub="charts"]').exists()).toBe(false);
  });
});

describe("the list tools (change 7)", () => {
  const there = (w: VueWrapper, id: string) => w.find(`[data-testid="${id}"]`).exists();

  it("an untouched list shows search and the rows, no tick tools", async () => {
    const w = await open();
    expect(there(w, "row-search")).toBe(true);
    for (const id of ["selection-bar", "select-all", "select-every", "amount-picks"]) expect(there(w, id), id).toBe(false);
  });

  it("shows them after a search, and puts them away when it is cleared", async () => {
    const w = await open();
    await w.get('[data-testid="row-search"]').setValue("ZELLE");
    expect(w.get('[data-testid="select-every"]').text()).toBe("Select All 3 Matches");
    expect(there(w, "select-all")).toBe(true);
    await w.get('[data-testid="row-search"]').setValue("");
    expect(there(w, "selection-bar")).toBe(false);
  });

  it("shows what a tick always showed, and goes with the selection", async () => {
    const w = await open();
    await w.get('[data-row="r1"] input[type="checkbox"]').trigger("change");
    for (const id of ["select-all", "bulk-open", "split-by-fund"]) expect(there(w, id), id).toBe(true);
    await w.get('[data-testid="selection-bar"]').findAll("button").at(-1)!.trigger("click");
    expect(there(w, "selection-bar")).toBe(false);
  });
});

describe("every row a view held is still reachable (docs/plan-past-years-simpler.md, change 2)", () => {
  const loanLine = (amount: number, kind: string, extra: Record<string, unknown> = {}) => line({ amount, kind, fund: "f-op", loan: "loan-1", ...extra });
  const rows = () => [
    ...freshRows(),
    row("r8", "2026-05-02", 90, "ZELLE FROM KIM", { lines: [line({ amount: 90, kind: "owner_payment", category: "assessment" })] }),
    row("r9", "2026-05-03", 75, "CHECK 12", { lines: [line({ amount: 75, kind: "unexplained" })] }),
    row("r10", "2026-05-04", 300, "DEPOSIT"),
    row("r11", "2026-05-05", 0, "ZERO ADJUSTMENT", { lines: [line({ amount: 0, kind: "other_income" })] }),
    row("d1", "2026-05-06", 40000, "LOAN PROCEEDS", { lines: [loanLine(40000, "loan_draw")] }),
    row("p1", "2026-05-07", -1200, "LOAN PMT", { lines: [loanLine(-200, "expense", { category: "interest" }), loanLine(-1000, "loan_principal")] }),
    row("p2", "2026-05-08", -1200, "LOAN PMT NEXT"),
  ];
  const ALL = ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9", "r10", "r11", "d1", "p1", "p2"];
  const note = { id: "n1", note: "x", author: "Pat Lee", byHelper: false, at: "2026-12-01T00:00:00Z" };
  beforeEach(() => {
    world.rows = rows();
    for (const r of world.rows as any[]) if (["r2", "p1"].includes(r.id)) r.notes = [note];
    Object.assign(asked, { ready: true, questions: [question("a", { rows: [{ status: "here", rowId: "r3", year: 2026 }] })] });
  });
  const view = async (key: string) => {
    const w = await open();
    await w.get(`[data-tab="${key}"]`).trigger("click");
    return ids(w);
  };
  const showOnly = async (key: string) => {
    const w = await open();
    await w.get("#py-show").setValue(key);
    return ids(w);
  };
  const holds = (got: string[], old: string[]) => expect(got).toEqual(expect.arrayContaining(old));

  it("All: the same rows", async () => expect(await view("all")).toEqual(ALL));
  it("Unlabelled: every one is in To do", async () => holds(await view("todo"), ["r1", "r2", "r6", "r10", "p2"]));
  it("Needs a look: every one is in To do", async () => holds(await view("todo"), ["r6", "r7", "r9"]));
  it("Still to explain: the same rows, from See Them, with a chip that removes it", async () => {
    const w = await open();
    await w.get('[data-testid="payees-explain"]').trigger("click");
    await flushPromises();
    const old = ids(w);
    expect(old).toEqual(world.rows.filter((r) => isStillToExplain(r)).map((r) => r.id));
    expect(old).toContain("r9");
    expect(old).toContain("r10");
    expect(w.get('[data-testid="explain-text"]').text()).toContain("that the bank gives no name for");
    expect(w.get('[data-chip="explain"]').text()).toBe("Still to explain");
    await w.get('[data-chip="explain"]').trigger("click");
    expect(ids(w)).toEqual(ALL);
    // They are all in To do too.
    holds(await view("todo"), old);
  });
  it("Still to explain: says when nothing is left", async () => {
    const w = await open();
    await w.get('[data-testid="payees-explain"]').trigger("click");
    await flushPromises();
    for (const r of (w.findComponent(RowList).props("data") as { rows: any[] }).rows) r.lines = [line({ amount: r.amount, kind: "other_income" })];
    await flushPromises();
    expect(w.text()).toContain("Nothing left to explain.");
  });
  it("Owner payments: every one is in Money in", async () => holds(await view("in"), ["r4", "r8"]));
  it("Expenses: every one is in Money out, a loan's interest too", async () => holds(await view("out"), ["r3", "r7", "p1"]));
  it("No home yet: the same rows, under Show only", async () => expect(await showOnly("nohome")).toEqual(["r8"]));
  it("Ignored: the same rows, under Show only", async () => expect(await showOnly("ignored")).toEqual(["r5"]));
  it("Has a note: the same rows, under Show only", async () => expect(await showOnly("notes")).toEqual(["r2", "p1"]));
  it("Has an open question: the same rows, under Show only", async () => expect(await showOnly("question")).toEqual(["r3"]));

  it("puts loan rows in the view the bank's sign says, labelled or not; a zero amount only in All (C6)", async () => {
    const money = { in: await view("in"), out: await view("out") };
    holds(money.in, ["d1"]);
    holds(money.out, ["p1", "p2"]);
    expect([...money.in, ...money.out].sort()).toEqual(ALL.filter((id) => id !== "r11").sort());
  });

  it("opens a month's rows from Owners, and the rows just labelled, in the same set", async () => {
    const w = await open();
    await w.get('[data-tab="out"]').trigger("click");
    await w.get('[data-tab="setup"]').trigger("click");
    await w.get('[data-testid="owners-month"]').trigger("click");
    await flushPromises();
    expect(ids(w)).toEqual(["r4", "r5", "r6"]);
    w.findComponent(AnswerList).vm.$emit("see-answered", ["r2", "d1"]);
    await flushPromises();
    expect(ids(w)).toEqual(["r2", "d1"]);
    expect(w.get('[data-chip="only"]').text()).toBe("Rows you just labelled");
  });
});

describe("three sections (docs/plan-past-years-simpler.md, change 3)", () => {
  const tabs = (w: VueWrapper) => w.findAll("nav")[0]!.findAll("[data-tab]").map((t) => t.attributes("data-tab"));
  const go = async (w: VueWrapper, tab: string) => {
    await w.get(`[data-tab="${tab}"]`).trigger("click");
    await flushPromises();
  };
  const reads = () => calls.filter((c) => c.method === "GET").map((c) => c.url.replace("/api/org/past-books/", ""));
  const order = (w: VueWrapper) =>
    w.findAll('[data-testid="year-tools"], [data-testid="summary-figures"], [data-testid="summary-homes"], [data-testid="summary-compare"]').map((e) => e.attributes("data-testid"));

  it("Summary holds the tools, the figures, the homes and the old records, each under a heading", async () => {
    const w = await open();
    await go(w, "summary");
    expect(order(w)).toEqual(["year-tools", "summary-figures", "summary-homes", "summary-compare"]);
    expect(w.findAll('[data-testid="summary-part"] h2').map((h) => h.text())).toEqual(["The year's figures", "Homes", "Compare with your old records"]);
    expect(w.get('[data-testid="summary-figures"]').find('[data-stub="summary"]').exists()).toBe(true);
    expect(w.get('[data-testid="summary-figures"]').find('[data-testid="into-books-funds"]').exists()).toBe(true);
    expect(w.get('[data-testid="summary-homes"]').find('[data-stub="homes"]').exists()).toBe(true);
    expect(w.get('[data-testid="summary-homes"]').find('[data-testid="into-books-homes"]').exists()).toBe(true);
    expect(w.get('[data-testid="summary-compare"]').find('[data-stub="compare"]').exists()).toBe(true);
  });

  it("jumps to Homes and to the old records, with focus on the heading", async () => {
    const w = await open();
    await go(w, "summary");
    for (const [press, part] of [["jump-homes", "summary-homes"], ["jump-compare", "summary-compare"]] as const) {
      await w.get(`[data-testid="${press}"]`).trigger("click");
      expect(document.activeElement).toBe(w.get(`[data-testid="${part}"] h2`).element);
    }
  });

  it("reads the report once and Into the books once, and nothing else", async () => {
    const w = await open();
    calls = [];
    await go(w, "summary");
    expect(reads()).toEqual(["years/2026/summary", "years/2026/books"]);
  });

  it("gives a helper Rows and Summary, with no Into the books card and no read for it", async () => {
    asked.helper = true;
    Object.assign(world, { canUpload: false, canLabel: false });
    const w = await open();
    expect(tabs(w)).toEqual(["rows", "summary"]);
    calls = [];
    await go(w, "summary");
    expect(order(w)).toEqual(["year-tools", "summary-figures", "summary-homes", "summary-compare"]);
    expect(w.find('[data-testid^="into-books"]').exists()).toBe(false);
    expect(reads()).toEqual(["years/2026/summary"]);
  });

  it.each([["a closed year", { state: "closed" }], ["a year from earlier records", { source: "reference_ledger" }]])("%s keeps all three sections and their parts", async (_name, patch) => {
    Object.assign(world, patch);
    const w = await open();
    expect(tabs(w)).toEqual(["rows", "summary", "setup"]);
    await go(w, "summary");
    expect(order(w)).toEqual(["year-tools", "summary-figures", "summary-homes", "summary-compare"]);
    await go(w, "setup");
    expect(w.get('[data-testid="setup-part"]').findAll("h2").map((h) => h.text())).toEqual(["Rates", "What owners see"]);
    world.state = "working";
  });

  it("counts owners' unanswered messages on Setup, and drops the count once they are answered", async () => {
    world.ownerNotes = 2;
    const w = await open();
    expect(w.get('[data-tab="setup"]').text()).toBe("Setup 2");
    await go(w, "setup");
    expect(w.get('[data-testid="setup-waiting"]').text()).toBe("2 messages from owners need an answer");
    await w.get('[data-testid="jump-owners"]').trigger("click");
    expect(document.activeElement).toBe(w.get('[data-testid="setup-owners"] h2').element);
    await w.get('[data-testid="owners-answered"]').trigger("click");
    expect(w.get('[data-tab="setup"]').text()).toBe("Setup 0");
    expect(w.find('[data-testid="setup-waiting"]').exists()).toBe(false);
  });

  it("opens Setup at Rates, filled in, from an assessment or dues answer", async () => {
    const w = await open();
    w.findComponent(AnswerList).vm.$emit("rate", { stream: "assessment", title: "Roof" });
    await flushPromises();
    const setup = w.get('[data-testid="setup-part"]');
    expect(JSON.parse(setup.get('[data-stub="rates"]').attributes("data-draft")!)).toMatchObject({ stream: "assessment", title: "Roof" });
    expect(document.activeElement).toBe(setup.get('[data-testid="setup-rates"] h2').element);
  });

  it("opens Rows for a month from Owners, on its first row", async () => {
    const w = await open();
    await go(w, "setup");
    await w.get('[data-testid="owners-month"]').trigger("click");
    await flushPromises();
    expect(ids(w)).toEqual(["r4", "r5", "r6"]);
    expect(document.activeElement).toBe(w.get('[data-row="r4"]').element);
  });

  it("opens a row behind a total on Rows", async () => {
    const w = await open();
    await go(w, "summary");
    w.findComponent(SummaryPart).vm.$emit("row", "r4", 2026);
    await flushPromises();
    expect(w.find('[data-testid="past-rows"]').exists()).toBe(true);
    expect(w.find('[data-testid="line-editor"]').exists()).toBe(true);
  });
});

describe("a row's one press (docs/plan-past-years-simpler.md, change 6)", () => {
  const r1 = (w: VueWrapper) => w.get('[data-row="r1"]');
  const has = (w: VueWrapper, id: string) => r1(w).find(`[data-testid="${id}"]`).exists();
  const press = async (w: VueWrapper, selector: string) => {
    await r1(w).get(selector).trigger("click");
    await flushPromises();
  };
  const note = { id: "n1", note: "For the roof", author: "Pat Lee", byHelper: false, at: "2026-12-01T00:00:00Z" };

  it("both: Note or Ask offers Write a Note and Ask Someone", async () => {
    asked.ready = true;
    world.canNote = true;
    const w = await open();
    expect(r1(w).get('[data-testid="row-note-or-ask"]').text()).toBe("Note or Ask");
    expect(r1(w).get("[data-menu]").findAll("button").map((b) => b.text())).toEqual(["Write a Note", "Ask Someone"]);
    await press(w, '[data-testid="row-notes"]');
    expect(w.find('[data-testid="row-notes-panel"]').exists()).toBe(true);
    // Writing a note again does not close it.
    await press(w, '[data-testid="row-notes"]');
    expect(w.find('[data-testid="row-notes-panel"]').exists()).toBe(true);
    await press(w, '[data-testid="row-ask"]');
    expect(w.get('[data-testid="ask-rows"]').text()).toContain("ZELLE FROM JANE DOE");
  });

  it("an asker only: a plain Ask button", async () => {
    asked.ready = true;
    const w = await open();
    expect(has(w, "row-note-or-ask")).toBe(false);
    expect(has(w, "row-notes")).toBe(false);
    expect(r1(w).get('[data-testid="row-ask"]').text()).toBe("Ask");
  });

  it("a note writer only: a plain Note button that opens the notes", async () => {
    world.canNote = true;
    const w = await open();
    expect(has(w, "row-ask")).toBe(false);
    expect(r1(w).get('[data-testid="row-notes"]').text()).toBe("Note");
    await press(w, '[data-testid="row-notes"]');
    expect(w.find('[data-testid="row-notes-panel"]').exists()).toBe(true);
  });

  it("neither: no press, and a mark that is only words", async () => {
    (world.rows as any[])[0].notes = [note];
    const w = await open();
    for (const id of ["row-note-or-ask", "row-notes", "row-ask"]) expect(has(w, id), id).toBe(false);
    expect(r1(w).get('[data-testid="row-note-count"]').element.tagName).toBe("SPAN");
  });

  it("a mark opens the notes, and does not open the row", async () => {
    world.canNote = true;
    (world.rows as any[])[0].notes = [note];
    const w = await open();
    await press(w, '[data-testid="row-note-count"]');
    expect(w.get('[data-testid="row-notes-panel"]').text()).toContain("For the roof");
    expect(w.find('[data-testid="line-editor"]').exists()).toBe(false);
  });

  it("a helper who reads gets Note; one who suggests gets Suggest beside it", async () => {
    asked.helper = true;
    Object.assign(asked, { ready: true, canAsk: false });
    Object.assign(world, { canUpload: false, canLabel: false, canNote: true });
    const w = await open();
    expect(r1(w).findAll("button").map((b) => b.text())).toEqual(["Note"]);
  });

  it("in a closed year: Note or Ask and View", async () => {
    asked.ready = true;
    Object.assign(world, { state: "closed", canNote: true });
    phone.value = true;
    const w = await open();
    expect(has(w, "row-note-or-ask")).toBe(true);
    expect(r1(w).get('[data-testid="row-label"]').text()).toBe("View");
    await press(w, '[data-testid="row-label"]');
    expect(w.get('[data-testid="editor-readonly"]')).toBeTruthy();
    expect(w.find('[data-testid="editor-save"]').exists()).toBe(false);
  });
});

describe("the one answer list (docs/spec-past-years-answer-list.md §14, 12 to 24)", () => {
  const paid = (id: string, amount: number, name: string, extra: Record<string, unknown> = {}) =>
    row(id, "2026-03-03", amount, name, { payeeKey: payeeKey({ name }), uploaded: true, ...extra });
  const key = (name: string, way: "in" | "out" = "in") => `${way}|${payeeKey({ name })}`;
  const suggested = (patch: Record<string, unknown>) => ({ ...line({ confirmed: false, suggestedFrom: "pack", ...patch }), id: "" });
  const fee = (id: string, name: string, extra: Record<string, unknown> = {}) => paid(id, -15, name, { suggestion: suggested({ amount: -15, kind: "bank_fee", category: "bank_fees" }), ...extra });
  const JANE = "ZELLE FROM JANE DOE";
  const ROOFER = "COASTAL ROOFING";
  const LAUNDRY = "COINMACH LAUNDRY SERVICES";
  const jane = () => [paid("q1", 500, JANE), paid("q2", 500, JANE)];
  const roofer = () => [paid("p1", -2400, ROOFER)];
  const laundry = () => ["01", "02", "03"].map((m) => row(`l${m}`, `2026-${m}-09`, 40, LAUNDRY, { payeeKey: payeeKey({ name: LAUNDRY }) }));
  const roof = { id: "loan-1", name: "Roof loan", fund: null, lender: null };
  const card = (w: VueWrapper) => w.get('[data-testid="answer-list"]');
  const item = (w: VueWrapper, id: string) => w.get(`[data-item="${id}"]`);
  const press = async (w: VueWrapper, id: string, selector: string) => {
    await item(w, id).get(selector).trigger("click");
    await flushPromises();
  };
  const head = (w: VueWrapper, id: string) => item(w, id).get("h3").element;
  const posts = () => calls.filter((c) => c.method === "POST");
  const bulk = () => posts().filter((c) => c.url === "/api/org/past-books/lines/bulk");
  const rest = async () => {
    await vi.advanceTimersByTimeAsync(800);
  };

  beforeEach(() => {
    loanWorld.manage = true;
    world.rows = jane() as ReturnType<typeof freshRows>;
  });
  afterEach(() => {
    wide.value = false;
    vi.useRealTimers();
  });

  it.each([
    ["A Home", jane, key(JANE), "home", "question-home", "u4b", { kind: "owner_payment", unit: "u4b", amount: 500 }],
    ["Other Income", jane, key(JANE), "income", "question-note", "Parking", { kind: "other_income", note: "Parking" }],
    ["Our Own Account", jane, key(JANE), "own", "", "", { kind: "transfer", note: "Our own account" }],
    ["A Company or Person", roofer, key(ROOFER, "out"), "vendor", "question-category", "maintenance", { kind: "expense", category: "maintenance", amount: -2400 }],
    ["Laundry or Other Income", laundry, key(LAUNDRY), "income", "", "", { kind: "other_income", note: "Laundry" }],
    ["An Owner", laundry, key(LAUNDRY), "home", "question-home", "u5a", { kind: "owner_payment", unit: "u5a" }],
  ])("%s: a preview first, no request until Label (12)", async (words, rows, id, choice, field, value, wrote) => {
    world.rows = rows() as ReturnType<typeof freshRows>;
    const w = await open();
    await openItem(w, id);
    expect(item(w, id).get(`[data-choice="${choice}"]`).text()).toBe(words);
    await press(w, id, `[data-choice="${choice}"]`);
    if (field) await item(w, id).get(`[data-testid="${field}"]`).setValue(value);
    calls = [];
    await press(w, id, '[data-testid="question-preview"]');
    expect(item(w, id).get('[data-testid="question-changes"]').findAll("li")).toHaveLength(world.rows.length);
    expect(writes()).toEqual([]);
    await press(w, id, '[data-testid="question-confirm"]');
    expect(bulk()[0]!.body.rows.map((r: any) => r.rowId)).toEqual(world.rows.map((r) => r.id));
    expect(bulk()[0]!.body.rows[0].lines[0]).toMatchObject(wrote);
  });

  it("a question over some of a payee's rows leaves the others, open, in their place (13)", async () => {
    world.rows = [...jane(), paid("q3", 500, JANE, { suggestion: suggested({ amount: 500, kind: "owner_payment", unit: "u5a", category: "dues" }) }), fee("x", "ZED")] as ReturnType<typeof freshRows>;
    const w = await open();
    await openItem(w, key(JANE));
    expect(item(w, key(JANE)).text()).toContain("This answers 2 of the 3 rows. The other 1 already names a home and stays here.");
    await item(w, key(JANE)).get('[data-testid="question-home"]').setValue("u4b");
    await press(w, key(JANE), '[data-testid="question-preview"]');
    await press(w, key(JANE), '[data-testid="question-confirm"]');
    expect(bulk()[0]!.body.rows.map((r: any) => r.rowId)).toEqual(["q1", "q2"]);
    expect(w.findAll("[data-item]").map((i) => i.attributes("data-item"))).toEqual([key(JANE), "out|zed"]);
    expect(item(w, key(JANE)).find('[data-testid="question-changes"]').exists()).toBe(false);
    expect(item(w, key(JANE)).get('[data-testid="payee-change"]').attributes("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(head(w, key(JANE)));
    // The one left names its own home: the home just answered is not kept for it.
    expect(item(w, key(JANE)).get('[data-choice="all"]').attributes("aria-pressed")).toBe("true");
    expect((item(w, key(JANE)).get('[data-testid="line-editor"] select[data-combobox]').element as HTMLSelectElement).value).toBe("u5a");
  });

  it("a phone fills in the home the rows left already name, not the one just answered (13)", async () => {
    phone.value = true;
    world.rows = [...jane(), paid("q3", 500, JANE, { suggestion: suggested({ amount: 500, kind: "owner_payment", unit: "u5a", category: "dues" }) })] as ReturnType<typeof freshRows>;
    const w = await open();
    await openItem(w, key(JANE));
    await item(w, key(JANE)).get('[data-testid="question-home"]').setValue("u4b");
    await press(w, key(JANE), '[data-testid="question-preview"]');
    await press(w, key(JANE), '[data-testid="question-confirm"]');
    expect((item(w, key(JANE)).get('[data-testid="question-home"]').element as HTMLSelectElement).value).toBe("u5a");
  });

  it.each([
    ["A Loan", jane, key(JANE), ["q1", "q2"]],
    ["A Loan Payment", roofer, key(ROOFER, "out"), ["p1"]],
  ])("%s: the loan is chosen, and the split preview shows before any write (14)", async (words, rows, id, rowIds) => {
    world.rows = rows() as ReturnType<typeof freshRows>;
    world.loans = [roof];
    const w = await open();
    await openItem(w, id);
    expect(item(w, id).get('[data-choice="loan"]').text()).toBe(words);
    await press(w, id, '[data-choice="loan"]');
    expect((item(w, id).get('[data-testid="question-loan"] select').element as HTMLSelectElement).value).toBe("loan-1");
    calls = [];
    await press(w, id, '[data-testid="question-preview"]');
    expect(posts().map((c) => c.url)).toEqual(["/api/org/loans/loan-1/split"]);
    expect(posts()[0]!.body.rowIds).toEqual(rowIds);
    expect(item(w, id).find('[data-testid="loan-split-preview"]').exists()).toBe(true);
    await press(w, id, '[data-testid="split-confirm"]');
    expect(bulk()).toHaveLength(1);
    expect(bulk()[0]!.body.rows.map((r: any) => r.rowId)).toEqual(rowIds);
    expect(w.find(`[data-item="${id}"]`).exists()).toBe(false);
  });

  it("a payee that looks like a loan has Answer, not Confirm, and asks about all its rows (14)", async () => {
    const interest = suggested({ amount: -2400, kind: "expense", category: "loan_interest" });
    world.rows = [paid("p1", -2400, ROOFER, { suggestion: interest }), paid("p2", -2400, ROOFER)] as ReturnType<typeof freshRows>;
    world.loans = [roof];
    const w = await open();
    const id = key(ROOFER, "out");
    expect(item(w, id).text()).toContain("Looks like a loan payment.");
    expect(item(w, id).find('[data-testid="payee-confirm"]').exists()).toBe(false);
    await openItem(w, id);
    expect(item(w, id).get('[data-choice="loan"]').attributes("aria-pressed")).toBe("true");
    calls = [];
    await press(w, id, '[data-testid="question-preview"]');
    expect(posts()[0]!.body.rowIds).toEqual(["p1", "p2"]);
    expect(bulk()).toEqual([]);
  });

  it.each([
    ["a home question", jane, key(JANE)],
    ["a repeat question", laundry, key(LAUNDRY)],
    ["a payee question", roofer, key(ROOFER, "out")],
    ["a payee with no question", () => [paid("p1", -100, ROOFER)], key(ROOFER, "out")],
  ])("Add the Loan from %s, then the item stays open on the loan (15)", async (_name, rows, id) => {
    world.rows = rows() as ReturnType<typeof freshRows>;
    const w = await open();
    await openItem(w, id);
    await press(w, id, '[data-choice="loan"]');
    expect(item(w, id).text()).toContain("No loan is recorded yet. To add one you need a name and the day it was signed. Choose the lender too if it is already one of your vendors.");
    await press(w, id, '[data-testid="question-add-loan"]');
    await press(w, id, '[data-testid="loan-sheet-save"]');
    const select = item(w, id).get('[data-testid="question-loan"] select').element as HTMLSelectElement;
    expect(select.value).toBe("loan-1");
    expect(document.activeElement).toBe(select);
    expect(writes()).toEqual([]);
  });

  it("someone who cannot add a loan is told who can (15)", async () => {
    loanWorld.manage = false;
    const w = await open();
    await openItem(w, key(JANE));
    await press(w, key(JANE), '[data-choice="loan"]');
    await press(w, key(JANE), '[data-testid="question-add-loan"]');
    expect(item(w, key(JANE)).text()).toContain("Ask an admin or the Treasurer to add the loan first, under Finances › Bank Loans.");
  });

  const deposits = () => ["01", "02", "03"].map((m, i) => paid(`a${i}`, 1200, `ZELLE FROM PAYER ${["ANN", "BOB", "CAL"][i]}`, { date: `2026-${m}-05` }));

  it("an amount opens the rate form filled in (16)", async () => {
    world.rows = deposits() as ReturnType<typeof freshRows>;
    const w = await open();
    await openItem(w, "amount|120000");
    await press(w, "amount|120000", '[data-testid="question-dues"]');
    expect(JSON.parse(w.get('[data-stub="rates"]').attributes("data-draft")!)).toMatchObject({ stream: "dues", amount: "1200.00", fromMonth: "2026-01" });
    expect(writes()).toEqual([]);
  });

  it("someone who cannot upload has no rate buttons (16)", async () => {
    world.rows = deposits() as ReturnType<typeof freshRows>;
    world.canUpload = false;
    const w = await open();
    await openItem(w, "amount|120000");
    const amount = item(w, "amount|120000");
    expect(amount.text()).toContain("An admin, the Treasurer or the Secretary can say what this was, under Setup › Rates.");
    expect(amount.find('[data-testid="question-assessment"]').exists()).toBe(false);
    expect(amount.find('[data-testid="question-later"]').exists()).toBe(true);
  });

  it("Confirm All takes no loan, no homeless payment and no transfer (17)", async () => {
    const pair = (otherRow: string, amount: number) => suggested({ amount, kind: "transfer", otherRow, suggestedFrom: "pairing" });
    world.rows = [
      fee("x", "ALPHA"), fee("y", "BRAVO"),
      paid("z", -15, "FIRST HARBOR", { suggestion: suggested({ amount: -15, kind: "expense", category: "loan_interest" }) }),
      paid("n", 500, "NO HOME", { suggestion: suggested({ amount: 500, kind: "owner_payment", category: "dues" }) }),
      row("t1", "2026-03-03", -500, "Online Transfer to MMA ...2222 transaction#: 1 03/03", { suggestion: pair("t2", -500) }),
      row("t2", "2026-03-03", 500, "Online Transfer from CHK ...6789 transaction#: 1", { account: "sav", suggestion: pair("t1", 500) }),
    ] as ReturnType<typeof freshRows>;
    const w = await open();
    await w.get('[data-testid="payees-review-open"]').trigger("click");
    expect(w.findAll("[data-review]").map((r) => r.attributes("data-review"))).toEqual(["out|alpha", "out|bravo"]);
    calls = [];
    await w.get('[data-testid="payees-confirm-all"]').trigger("click");
    await flushPromises();
    expect(bulk().flatMap((c) => c.body.rowIds)).toEqual(["x", "y"]);
    expect(w.find('[data-testid="payees-review"]').exists()).toBe(false);
    expect(document.activeElement).toBe(w.get("[data-item] button").element);
  });

  it("the next item opens after an answer made in an open one, else takes focus; the last sends it to the heading (18)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    world.rows = [...jane(), paid("p1", -100, ROOFER), paid("p2", -100, ROOFER), fee("x", "ALPHA")] as ReturnType<typeof freshRows>;
    wide.value = true;
    const w = await open();
    // The first is open on a wide screen, as it needs an answer.
    expect(item(w, key(JANE)).get('[data-testid="payee-change"]').text()).toBe("Close");
    await press(w, key(JANE), '[data-choice="own"]');
    await press(w, key(JANE), '[data-testid="question-preview"]');
    await press(w, key(JANE), '[data-testid="question-confirm"]');
    expect(document.activeElement).toBe(head(w, key(ROOFER, "out")));
    expect(item(w, key(ROOFER, "out")).get('[data-testid="payee-change"]').text()).toBe("Close");
    await rest();
    await press(w, key(ROOFER, "out"), '[data-testid="question-later"]');
    // The next has Confirm: it is not opened, and its button takes the focus.
    expect(document.activeElement).toBe(item(w, "out|alpha").get("button").element);
    // It rests, so a second Enter labels nothing.
    calls = [];
    await press(w, "out|alpha", '[data-testid="payee-confirm"]');
    expect(writes()).toEqual([]);
    await rest();
    await press(w, "out|alpha", '[data-testid="payee-confirm"]');
    expect(document.activeElement).toBe(card(w).get("h2").element);
  });

  it("Ask Me Later, then Bring Them Back; I Don't Know writes nothing (19)", async () => {
    world.rows = [...jane(), ...roofer()] as ReturnType<typeof freshRows>;
    const w = await open();
    const order = () => w.findAll("[data-item]").map((i) => i.attributes("data-item"));
    const was = order();
    calls = [];
    await openItem(w, key(JANE));
    await press(w, key(JANE), '[data-testid="question-later"]');
    // The answer was made in an open item, so the next one opens by itself.
    expect(document.activeElement).toBe(head(w, key(ROOFER, "out")));
    await press(w, key(ROOFER, "out"), '[data-testid="question-unknown"]');
    expect(order()).toEqual([]);
    expect(card(w).text()).toContain("Nothing is left to answer here.");
    const away = card(w).get('[data-testid="answers-away"]');
    expect(away.text()).toContain("2 put away for now.");
    await away.get("button").trigger("click");
    await flushPromises();
    expect(order()).toEqual(was);
    expect(document.activeElement).toBe(card(w).get("h2").element);
    expect(writes()).toEqual([]);
  });

  describe("a sentence (20)", () => {
    const say = async (w: VueWrapper, words: string) => {
      await card(w).get('[data-testid="question-sentence"]').setValue(words);
      await card(w).get('[data-testid="question-say"]').trigger("submit");
    };
    const answering = async (respond: (sent: any) => Promise<unknown>, run: (w: VueWrapper) => Promise<void>) => {
      const fetched = globalThis.$fetch;
      vi.stubGlobal("$fetch", async (url: string, o?: any) => (url === "/api/org/past-books/say" ? respond(o.body) : (fetched as any)(url, o)));
      try {
        await run(await open());
      } finally {
        vi.stubGlobal("$fetch", fetched);
      }
    };
    const eleven = () => [...Array.from({ length: 10 }, (_, i) => paid(`b${i}`, -2000 - i, `${["ACME", "BOLT", "CRANE", "DELTA", "EMBER", "FABLE", "GROVE", "HARBOR", "IVORY", "JUNIPER"][i]} SUPPLY`)), paid("last", 100, "ZELLE FROM LITTLE SAM"), paid("last2", 100, "ZELLE FROM LITTLE SAM")];

    it("opens another item past the tenth, previews, and writes only on Label", async () => {
      world.rows = eleven() as ReturnType<typeof freshRows>;
      const sam = key("ZELLE FROM LITTLE SAM");
      await answering(
        async (sent) => ({ said: { index: sent.questions.findIndex((q: any) => q.rowIds.includes("last")), answer: { type: "home", unit: "u4b" } }, credits: 1 }),
        async (w) => {
          expect(w.find(`[data-item="${sam}"]`).exists()).toBe(false);
          calls = [];
          await say(w, "Sam pays for 4B");
          await flushPromises();
          expect(item(w, sam).get('[data-testid="question-changes"]').findAll("li")).toHaveLength(2);
          expect(document.activeElement).toBe(head(w, sam));
          expect(writes()).toEqual([]);
          await press(w, sam, '[data-testid="question-confirm"]');
          expect(bulk()).toHaveLength(1);
          expect((card(w).get('[data-testid="question-sentence"]').element as HTMLInputElement).value).toBe("");
        },
      );
    });

    it("drops the answer if another item was opened while it was read", async () => {
      world.rows = [...jane(), ...roofer()] as ReturnType<typeof freshRows>;
      let answer!: (v: unknown) => void;
      await answering(
        () => new Promise((resolve) => (answer = resolve)),
        async (w) => {
          await say(w, "Jane pays for 4B");
          await openItem(w, key(ROOFER, "out"));
          answer({ said: { index: 0, answer: { type: "own" } }, credits: 1 });
          await flushPromises();
          expect(w.find('[data-testid="question-changes"]').exists()).toBe(false);
          expect(item(w, key(ROOFER, "out")).get('[data-testid="payee-change"]').text()).toBe("Close");
          expect((card(w).get('[data-testid="question-sentence"]').element as HTMLInputElement).value).toBe("Jane pays for 4B");
        },
      );
    });

    it("a rate answer opens the amount, with the rate form a press away", async () => {
      world.rows = deposits() as ReturnType<typeof freshRows>;
      await answering(
        async () => ({ said: { index: 0, answer: { type: "rate", stream: "assessment" } }, credits: 1 }),
        async (w) => {
          await say(w, "That was the roof");
          await flushPromises();
          expect(item(w, "amount|120000").get('[data-testid="question-said-rate"]').text()).toContain("Read as: an assessment of $1,200.00. Check it in the rate form, then save it there.");
          await press(w, "amount|120000", '[data-testid="question-said-rate-open"]');
          expect(w.get('[data-stub="rates"]').attributes("data-draft")).toContain("assessment");
        },
      );
    });
  });

  describe("who sees it (21)", () => {
    const has = async () => (await open()).find('[data-testid="answer-list"]').exists();

    it("a bookkeeper has the card, with no sentence box", async () => {
      world.canUpload = false;
      const w = await open();
      expect(card(w).find('[data-testid="question-say"]').exists()).toBe(false);
    });

    it.each(["read_note", "suggest"])("a helper (%s) has no card", async (level) => {
      asked.helper = true;
      Object.assign(world, { canLabel: false, canUpload: false });
      const fetched = globalThis.$fetch;
      vi.stubGlobal("$fetch", async (url: string, o?: any) => {
        const got: any = await (fetched as any)(url, o);
        return url.includes("/years/2026") && level === "suggest" ? { ...got, canSuggest: true } : got;
      });
      try {
        expect(await has()).toBe(false);
      } finally {
        vi.stubGlobal("$fetch", fetched);
      }
    });

    it.each([["a closed year", { state: "closed" }], ["a year from earlier records", { source: "reference_ledger" }]])("%s has no card", async (_name, patch) => {
      Object.assign(world, patch);
      expect(await has()).toBe(false);
      world.state = "working";
    });

    it("with the assistant off there is no sentence box", async () => {
      aiOn.value = false;
      expect((await open()).find('[data-testid="question-say"]').exists()).toBe(false);
    });
  });

  it("says a shared month on the line, in the item and in the ticked list, and promises no undo (22)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    world.lockedMonths = ["2026-03"];
    world.rows = [fee("x", "ALPHA"), fee("y", "BRAVO")] as ReturnType<typeof freshRows>;
    const w = await open();
    const said = "Owners already see March 2026.";
    expect(item(w, "out|alpha").get('[data-testid="label-once"]').text()).toContain(said);
    await openItem(w, "out|alpha");
    expect(item(w, "out|alpha").findAll('[data-testid="label-once"]')).toHaveLength(1);
    await w.get('[data-testid="payees-review-open"]').trigger("click");
    expect(w.get('[data-testid="payees-review"] [data-testid="label-once"]').text()).toContain(said);
    await w.get('[data-testid="payees-review"]').findAll("button").at(-1)!.trigger("click");
    await press(w, "out|alpha", '[data-testid="payee-confirm"]');
    const done = card(w).get('[data-testid="question-done"]').text();
    expect(done).toContain("Labelled 1 row.");
    expect(done).not.toContain("Clear Label");
  });

  it("says a shared month on the transfers' line too, where Confirm is (22)", async () => {
    const pair = (otherRow: string, amount: number) => suggested({ amount, kind: "transfer", otherRow, suggestedFrom: "pairing" });
    world.lockedMonths = ["2026-03"];
    world.rows = [
      row("t1", "2026-03-03", -500, "Online Transfer to MMA ...2222 transaction#: 1 03/03", { suggestion: pair("t2", -500) }),
      row("t2", "2026-03-03", 500, "Online Transfer from CHK ...6789 transaction#: 1", { account: "sav", suggestion: pair("t1", 500) }),
    ] as ReturnType<typeof freshRows>;
    const w = await open();
    expect(item(w, "transfers").find('[data-testid="transfers-confirm"]').exists()).toBe(true);
    expect(item(w, "transfers").findAll('[data-testid="label-once"]')).toHaveLength(1);
    await openItem(w, "transfers");
    expect(item(w, "transfers").findAll('[data-testid="label-once"]')).toHaveLength(1);
  });

  it("a refused write says why in the open item and moves nothing (23)", async () => {
    const w = await open();
    await openItem(w, key(JANE));
    await item(w, key(JANE)).get('[data-testid="question-home"]').setValue("u4b");
    await press(w, key(JANE), '[data-testid="question-preview"]');
    failWrite = [{ reason: "year_closed", message: "This year is closed." }];
    await press(w, key(JANE), '[data-testid="question-confirm"]');
    expect(item(w, key(JANE)).get('[role="alert"]').text()).toBe("This year is closed.");
    expect((item(w, key(JANE)).get('[data-testid="question-home"]').element as HTMLSelectElement).value).toBe("u4b");
    expect(item(w, key(JANE)).find('[data-testid="question-changes"]').exists()).toBe(true);
    expect(card(w).find('[data-testid="question-done"]').exists()).toBe(false);
  });

  it("a half-done write keeps the rest, with the error, and counts what went in (23)", async () => {
    const owed = (id: string, account: string, category: string) => paid(id, 400, "ZELLE FROM TESSA MOORHEN", { account, suggestion: suggested({ kind: "owner_payment", unit: "u4b", category, suggestedFrom: "same_payee" }) });
    world.rows = [owed("d1", "chk", "dues"), owed("d2", "sav", "assessment")] as ReturnType<typeof freshRows>;
    world.moreAccounts = [{ id: "sav", name: "Special assessment", mask: "2222", fund: "f-sa" }];
    const w = await open();
    const fetched = globalThis.$fetch;
    let n = 0;
    vi.stubGlobal("$fetch", async (url: string, o?: any) => {
      if (url === "/api/org/past-books/lines/bulk" && ++n === 2) throw Object.assign(new Error("No."), { data: { message: "No." } });
      return (fetched as any)(url, o);
    });
    try {
      await press(w, key("ZELLE FROM TESSA MOORHEN"), '[data-testid="payee-confirm"]');
      expect(card(w).get('[data-testid="question-done"]').text()).toContain("Labelled 1 row.");
      expect(item(w, key("ZELLE FROM TESSA MOORHEN")).text()).toContain("1 row · $400.00 in");
      expect(item(w, key("ZELLE FROM TESSA MOORHEN")).get('[role="alert"]').text()).toBe("No.");
    } finally {
      vi.stubGlobal("$fetch", fetched);
    }
  });

  it("with nothing left, says so and keeps the foot (23)", async () => {
    world.rows = [row("n1", "2026-03-03", 40, "DEPOSIT", { uploaded: true })] as ReturnType<typeof freshRows>;
    const w = await open();
    expect(card(w).find('[data-testid="question-count"]').exists()).toBe(false);
    expect(card(w).text()).toContain("Nothing is left to answer here.");
    expect(card(w).get('[data-testid="payees-nameless"]').text()).toContain("1 row has no name from the bank.");
  });

  it("from 1200 px nothing is above the rows, and a tick hides the card with its state kept (24)", async () => {
    wide.value = true;
    world.rows = [...jane(), ...roofer()] as ReturnType<typeof freshRows>;
    const w = await open();
    const panel = () => w.get('[data-testid="past-answers"]');
    expect(panel().classes()).toContain("col-start-2");
    expect(w.findComponent(RowList).classes()).toContain("row-start-1");
    await openItem(w, key(JANE));
    await item(w, key(JANE)).get('[data-testid="question-home"]').setValue("u4b");
    await w.get('[data-row="q1"] input[type="checkbox"]').trigger("change");
    await flushPromises();
    expect((panel().element as HTMLElement).style.display).toBe("none");
    await w.get('[data-row="q1"] input[type="checkbox"]').trigger("change");
    await flushPromises();
    expect((panel().element as HTMLElement).style.display).toBe("");
    expect((item(w, key(JANE)).get('[data-testid="question-home"]').element as HTMLSelectElement).value).toBe("u4b");
  });

  it("a phone has the short choices, and no All Choices or See the Rows (24)", async () => {
    phone.value = true;
    world.rows = [...jane(), paid("i", 2, "INTEREST PAYMENT")] as ReturnType<typeof freshRows>;
    const w = await open();
    await openItem(w, key(JANE));
    expect(item(w, key(JANE)).findAll("[data-choice]").map((c) => c.attributes("data-choice"))).toEqual(["home", "income", "loan", "own"]);
    expect(item(w, key(JANE)).find('[data-testid="payee-see"]').exists()).toBe(false);
    // A bank item with no Confirm still has a way on: its rows, one by one.
    const bank = item(w, "bank|interest");
    expect(bank.findAll("button").map((b) => b.text())).toEqual(["See the Rows"]);
    await bank.get('[data-testid="payee-see"]').trigger("click");
    await flushPromises();
    expect(ids(w)).toEqual(["i"]);
  });
});

describe("the phone's rows on the first screen (docs/plan-past-years-simpler.md, change 8)", () => {
  const paid = (id: string, amount: number, name: string, extra: Record<string, unknown> = {}) =>
    row(id, "2026-03-03", amount, name, { payeeKey: payeeKey({ name }), uploaded: true, ...extra });
  const JANE = "ZELLE FROM JANE DOE";
  const jane = `in|${payeeKey({ name: JANE })}`;
  const line1 = (w: VueWrapper) => w.get('[data-testid="answers-line"]');
  const box = (w: VueWrapper) => w.get('[data-testid="answers-card"]').element as HTMLElement;
  const isOpen = (w: VueWrapper) => box(w).style.display !== "none";
  const section = (w: VueWrapper) => w.get('[data-testid="answer-list"]').element as HTMLElement;
  const tap = async (w: VueWrapper, selector: string) => {
    await w.get(selector).trigger("click");
    await flushPromises();
  };
  const openCard = (w: VueWrapper) => tap(w, '[data-testid="answers-line"]');
  const chip = (w: VueWrapper, key: string) => w.find(`[data-chip="${key}"]`);
  const labelJane = async (w: VueWrapper) => {
    await openItem(w, jane);
    await w.get('[data-testid="question-home"]').setValue("u4b");
    await tap(w, '[data-testid="question-preview"]');
    await tap(w, '[data-testid="question-confirm"]');
  };

  beforeEach(() => {
    phone.value = true;
    world.rows = [paid("q1", 500, JANE), paid("q2", 500, JANE), paid("p1", -2400, "COASTAL ROOFING")] as ReturnType<typeof freshRows>;
  });
  afterEach(() => {
    delete query.question;
    delete query.year;
    asked.ready = false;
    asked.questions = [];
    asked.waiting = [];
  });

  it("is one line with the count and Open on one button", async () => {
    const w = await open();
    expect(line1(w).element.tagName).toBe("BUTTON");
    expect(line1(w).text()).toContain("2 to answer");
    expect(line1(w).text()).toContain("Open");
    expect(line1(w).attributes("aria-expanded")).toBe("false");
    expect(isOpen(w)).toBe(false);
  });

  it("opens the whole card and puts it away, with focus going in and back", async () => {
    const w = await open();
    await openCard(w);
    expect(isOpen(w)).toBe(true);
    expect(line1(w).attributes("aria-expanded")).toBe("true");
    expect(line1(w).text()).toContain("Close");
    expect(document.activeElement?.textContent).toBe("Help label these rows");
    await openCard(w);
    expect(isOpen(w)).toBe(false);
    expect(document.activeElement).toBe(line1(w).element);
  });

  it("keeps the open item, a half-made answer and what was put away", async () => {
    const w = await open();
    await openCard(w);
    await openItem(w, `out|${payeeKey({ name: "COASTAL ROOFING" })}`);
    await tap(w, '[data-testid="question-later"]');
    // The next one opens by itself.
    await w.get('[data-testid="question-home"]').setValue("u5a");
    await openCard(w);
    await openCard(w);
    expect((w.get('[data-testid="question-home"]').element as HTMLSelectElement).value).toBe("u5a");
    expect(w.get('[data-testid="answers-away"]').text()).toContain("1 put away for now.");
    expect(line1(w).text()).toContain("1 to answer");
  });

  it("shows no line when there is nothing to answer and nothing to say", async () => {
    world.rows = [row("r3", "2026-03-05", -80, "FPL", { lines: [line({ amount: -80, category: "utilities", fund: "f-op" })] })] as ReturnType<typeof freshRows>;
    const w = await open();
    expect(section(w).style.display).toBe("none");
    expect(section(w).dataset.silent).toBe("true");
  });

  it("says the rows with no name from the bank when that is all that is left", async () => {
    world.rows = [row("d1", "2026-03-02", 300, "DEPOSIT")] as ReturnType<typeof freshRows>;
    expect(isStillToExplain(world.rows[0] as never)).toBe(true);
    const w = await open();
    expect(line1(w).text()).toContain("1 row has no name from the bank");
    await openCard(w);
    await tap(w, '[data-testid="payees-explain"]');
    expect(isOpen(w)).toBe(false);
    expect(chip(w, "explain").exists()).toBe(true);
    expect(ids(w)).toEqual(["d1"]);
    expect(document.activeElement).toBe(w.get('[data-row="d1"]').element);
  });

  it("says what was put away, and what was just labelled", async () => {
    world.rows = [paid("q1", 500, JANE)] as ReturnType<typeof freshRows>;
    let w = await open();
    await openCard(w);
    await openItem(w, jane);
    await tap(w, '[data-testid="question-later"]');
    await openCard(w);
    expect(line1(w).text()).toContain("1 put away for now");
    w = await open();
    await openCard(w);
    await labelJane(w);
    await openCard(w);
    expect(line1(w).text()).toContain("Labelled 1 row");
  });

  it("holds the card's place on the page after an answer", async () => {
    const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    let top = 100;
    const w = await open();
    await openCard(w);
    const rect = vi.spyOn(section(w), "getBoundingClientRect").mockImplementation(() => ({ top: (top -= 20) }) as DOMRect);
    await labelJane(w);
    expect(scroll).toHaveBeenCalledWith({ top: -20, behavior: "instant" });
    rect.mockRestore();
    scroll.mockRestore();
  });

  it("puts the four views inside Filter with their counts, and a chip for all but All", async () => {
    const w = await open();
    expect(w.find('[data-tab="todo"]').exists()).toBe(false);
    const choices = w.get('[data-testid="phone-views"]');
    expect(choices.findAll("label").map((l) => l.text().replace(/\s+/g, " "))).toEqual(["All3", "To do3", "Money in2", "Money out1"]);
    expect(chip(w, "view").exists()).toBe(false);
    await choices.get('input[value="out"]').setValue();
    await flushPromises();
    expect(ids(w)).toEqual(["p1"]);
    expect(chip(w, "view").text()).toBe("Money out");
    await tap(w, '[data-chip="view"]');
    expect(ids(w)).toHaveLength(3);
    expect(chip(w, "view").exists()).toBe(false);
  });

  it("puts search and Filter on one line, and keeps the tabs at 768 and wider", async () => {
    let w = await open();
    expect(w.get('[data-testid="phone-find"]').find('[data-testid="row-search"]').exists()).toBe(true);
    phone.value = false;
    w = await open();
    expect(w.find('[data-testid="phone-find"]').exists()).toBe(false);
    expect(w.find('[data-testid="phone-views"]').exists()).toBe(false);
    expect(w.find('[data-testid="answers-line"]').exists()).toBe(false);
    expect(w.find('[data-tab="todo"]').exists()).toBe(true);
    expect(box(w).style.display).toBe("");
  });

  it("Show Them and See the Rows put the card away and bring up their rows, with the chip", async () => {
    world.rows.push(paid("i", 2, "INTEREST PAYMENT") as never);
    const w = await open();
    await openCard(w);
    await labelJane(w);
    await tap(w, '[data-testid="question-show"]');
    expect(isOpen(w)).toBe(false);
    expect(chip(w, "only").text()).toBe("Rows you just labelled");
    expect(ids(w)).toEqual(["q1", "q2"]);
    await openCard(w);
    await tap(w, '[data-item="bank|interest"] [data-testid="payee-see"]');
    expect(isOpen(w)).toBe(false);
    expect(chip(w, "payee").exists()).toBe(true);
    expect(ids(w)).toEqual(["i"]);
  });

  it("a month from Owners lands on the rows with its chip, the card a closed line", async () => {
    const w = await open();
    await openCard(w);
    await tap(w, '[data-tab="setup"]');
    await tap(w, '[data-testid="owners-month"]');
    expect(isOpen(w)).toBe(false);
    expect(chip(w, "month").exists()).toBe(true);
  });

  it("See the Row puts an open card away", async () => {
    asked.ready = true;
    asked.questions = [question("a", { rows: [{ status: "here", rowId: "p1", year: 2026, date: "2026-03-03", amount: -2400, name: "Roofer", text: "Roofer", note: null }] })];
    const w = await open();
    await openCard(w);
    await tap(w, '[data-testid="questions-toggle"]');
    await tap(w, '[data-action="see"]');
    expect(isOpen(w)).toBe(false);
    expect(chip(w, "only").exists()).toBe(true);
    expect(ids(w)).toEqual(["p1"]);
  });

  it("?year= and ?question= land as before, the card a closed line", async () => {
    asked.ready = true;
    asked.questions = [mine("w1")];
    asked.waiting = ["w1"];
    query.year = "2026";
    query.question = "w1";
    const w = await open();
    await flushPromises();
    expect(w.find('[data-question-section] [data-question-card="w1"]').exists()).toBe(true);
    expect(isOpen(w)).toBe(false);
    expect(ids(w)).toHaveLength(3);
  });
});
