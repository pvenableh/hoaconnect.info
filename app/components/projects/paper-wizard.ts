/**
 * The paper wizard's state (docs/plan-contract-to-project.md §6.4): the paper,
 * what it says, the project it becomes and its dates. Held by the wizard, not
 * its sheet, so closing and opening returns to the same place.
 *
 * `planFromPaper` runs again after every change to a fact. What the person
 * changed on the later screens is kept beside the plan, not in it, and laid
 * over each new one: a payment or milestone row has an id of its own, so an
 * edited date stays with its row when another is removed.
 */
import { computed, markRaw, reactive, ref, shallowRef, type UnwrapNestedRefs } from "vue";
import {
  emptyPaperFacts, paperIsEmpty, planFromPaper,
  type PaperAnchor, type PaperFacts, type PaperMilestone, type PaperPayment, type PaperSource, type PaperStepKind, type PaperWhen,
} from "#core/shared/projects/from-paper";
import type { FromPaperResult, PaperPlanBody } from "#core/server/utils/project-from-paper";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { failureReason } from "#core/shared/failure-reason";
import { staffStep } from "#core/shared/projects/phases";
import { canOpenStep, type StepPerson } from "#core/shared/projects/step-people";
import { viewerDay } from "#core/shared/projects/steps";
import { saysPrivate } from "#core/shared/projects/updates";
import { checkTerms } from "#core/shared/vendors/contract-alerts";

export const PAPER_STEPS = ["paper", "check", "project", "dates"] as const;
export type PaperScreen = (typeof PAPER_STEPS)[number] | "done";
export const SCREEN_TITLES: Record<(typeof PAPER_STEPS)[number], string> = {
  paper: "The paper", check: "Check what it says", project: "The project", dates: "Dates and reminders",
};
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_DATES = 60;
export const PAPER_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

/** A row the person can change or remove, told apart by an id of its own. */
export type PaymentRow = PaperPayment & { id: string };
export type MilestoneRow = PaperMilestone & { id: string };
export type WizardFacts = Omit<PaperFacts, "payments" | "milestones"> & { payments: PaymentRow[]; milestones: MilestoneRow[] };
/** The facts with one value each. */
export type SingleFact = Exclude<keyof PaperFacts, "payments" | "milestones">;
type FactValue<K extends SingleFact> = NonNullable<PaperFacts[K]>["value"];

export type VendorChoice = { id: string; label: string } | { name: string } | null;
export type ProjectMode = PaperPlanBody["project"]["mode"];
export interface ProjectChoice {
  id: string;
  title: string;
  team: string | null;
  /** Set on a phase: it cannot hold another. */
  parent: string | null;
  memberVisible: boolean;
}

export interface WizardDate {
  key: string;
  kind: PaperStepKind;
  title: string;
  date: string | null;
  why: string | null;
  amount: number | null;
  remind: boolean;
  /** One member's login, or null for whoever is in charge. */
  remindTo: string | null;
  source: PaperSource | null;
  /** The day is still to come, so a reminder can be sent. */
  canRemind: boolean;
}
type DateEdit = Partial<Pick<WizardDate, "title" | "date" | "remind" | "remindTo">>;
interface ProjectEdits {
  title?: string;
  budget?: number | null;
  memberVisible?: boolean;
  assignedTo?: string;
  team?: string;
}

const TYPED: PaperSource = { page: null, words: null };
const bad = (n: number | null | undefined) => typeof n === "number" && Number.isNaN(n);
const sound = <T extends number | null | undefined>(n: T) => (bad(n) ? null : n);
const newId = () => crypto.randomUUID();

/** "$12,500" as 12500, nothing as null, and NaN for what is not an amount. */
export function amountOf(text: string): number | null {
  const s = text.replace(/[$,\s]/g, "");
  if (!s) return null;
  const n = /^\d*\.?\d*$/.test(s) ? Number(s) : NaN;
  return n < 1e9 ? Math.round(n * 100) / 100 : NaN;
}

const AFTER: Record<PaperAnchor, string> = { signing: "signing", start: "the work starts", finish: "the work ends" };
/** "30 days after signing", for a day the paper counts from another. */
export function afterWords(when: PaperWhen | null): string | null {
  if (!when || "on" in when) return null;
  const { count, unit, from } = when.after;
  if (!count) return from === "signing" ? "On signing" : `When ${AFTER[from]}`;
  return `${count} ${count === 1 ? unit.slice(0, -1) : unit} after ${AFTER[from]}`;
}

/** "Found on page 3", with the words it was read from. */
export const foundOn = (s: PaperSource | null | undefined): string | null => (s?.page ? `Found on page ${s.page}` : null);

interface Refusal {
  statusCode?: number;
  data?: { data?: { reason?: string; why?: string; error?: string; left?: string[] } } | null;
}

/** Why the paper could not be read. Every one leaves the person able to type it in. */
export function readErrorOf(e: unknown): string {
  const x = e as Refusal;
  const data = x.data?.data;
  if (x.statusCode === 402) return "The community's AI credits are used up, so type it in here.";
  if (data?.error === "member_cap") return "You have used this month's assistant allowance, so type it in here.";
  if (x.statusCode === 403) return "Reading a paper uses the assistant, which is not on for you here. Type it in instead.";
  if (x.statusCode === 413) return "That file is over 4 MB. Save a smaller copy, or type it in here.";
  if (!x.statusCode) return "We didn't get an answer. Check your connection and read it again, or type it in here.";
  return failureReason(e, "The paper could not be read. Type it in here.");
}

/** Why Create Project was refused, in words the person can act on. */
export function createErrorOf(e: unknown): string {
  const x = e as Refusal;
  const reason = x.data?.data?.reason;
  const left = x.data?.data?.left ?? [];
  if (!x.statusCode) return "We didn't get an answer. Check your connection, then press it again. Nothing is made twice.";
  // What could not be taken back is named by the server, whatever went wrong.
  if (left.length) return failureReason(e, "The project was not created.");
  if (reason === "not_ready") return "This is not switched on yet, so nothing was made. What you typed is still here.";
  if (reason === "half_made") return "This paper was saved before and its project was not finished. An administrator can find it on the vendor's page.";
  if (x.statusCode === 403) return reason === "not_your_team" ? "Choose a team you lead." : "You can't add a contract or proposal here. Ask an administrator to let you work on projects.";
  if (x.statusCode === 404) return reason === "no_project" ? "That project is no longer here. Choose another." : "A vendor, person or team chosen here is no longer in this community. Choose again.";
  if (reason === "cannot_open") return "Someone chosen to be told can't open that date. Choose someone else, or whoever is in charge.";
  if (x.statusCode === 413) return "That file is over 4 MB. Go back and choose a smaller copy, or remove it.";
  return failureReason(e, "Something went wrong and the project was not created. Try again.");
}

export function usePaperWizard(opts: {
  orgId: () => string;
  /** The project this was opened from. */
  project?: () => ProjectChoice | null;
  /** The vendor this was opened from. */
  vendor?: () => { id: string; label: string } | null;
  /** True when the vendor is picked from the directory; false when its name is typed. */
  picksVendor: () => boolean;
  /** Teams a lead must keep a new project on; empty for anyone who may use any project. */
  leadTeams?: () => readonly string[];
  /** Who can be told of a date, and of which; null until read. */
  people?: () => readonly StepPerson[] | null;
  today?: () => string;
}) {
  const today = () => opts.today?.() ?? viewerDay();
  const screen = ref<PaperScreen>("paper");

  // ── The paper ─────────────────────────────────────────────────────────────

  const file = shallowRef<File | null>(null);
  const fileProblem = ref("");
  const reading = ref(false);
  /** The file the facts were read from. */
  const readFrom = shallowRef<File | null>(null);
  const spent = ref(0);
  /** Said at the top of the check screen: why it was not read, or that nothing was found. */
  const notice = ref("");

  const facts = ref<WizardFacts>({ ...emptyPaperFacts(), payments: [], milestones: [] });
  /** What the person typed, kept when a paper is read after. */
  const touched = reactive(new Set<keyof PaperFacts>());
  const vendor = ref<VendorChoice>(opts.vendor?.() ?? null);

  function choose(f: File) {
    if (f.type && !PAPER_ACCEPT.split(",").includes(f.type)) fileProblem.value = "Choose a PDF or a photo (JPEG, PNG or WebP).";
    else if (f.size > MAX_BYTES) fileProblem.value = "That file is over 4 MB. Save a smaller copy and try again.";
    else {
      fileProblem.value = "";
      file.value = markRaw(f);
    }
  }
  function removeFile() {
    file.value = null;
    fileProblem.value = "";
  }

  let generation = 0;
  /** Has the assistant read the file, then shows the check screen whatever came of it. */
  async function read(): Promise<void> {
    const asked = file.value;
    if (!asked || reading.value) return;
    const mine = generation;
    reading.value = true;
    notice.value = "";
    try {
      const body = new FormData();
      body.append("orgId", opts.orgId());
      body.append("file", asked);
      const answer = await $fetch<{ facts: PaperFacts; credits: number }>("/api/org/projects/read-paper", { method: "POST", body });
      if (mine !== generation) return;
      spent.value += answer.credits;
      if (paperIsEmpty(answer.facts)) notice.value = "We couldn't make out what this paper says, so type it in here. The file is still kept with it.";
      else take(answer.facts, asked);
    } catch (e) {
      if (mine !== generation) return;
      notice.value = readErrorOf(e);
    } finally {
      if (mine === generation) reading.value = false;
    }
    screen.value = "check";
  }

  /** A reading fills every line the person has not typed in themself. */
  function take(found: PaperFacts, from: File) {
    const typed = facts.value;
    const next = {
      ...found,
      payments: found.payments.map((p) => ({ ...p, id: newId() })),
      milestones: found.milestones.map((m) => ({ ...m, id: newId() })),
    } as WizardFacts;
    for (const key of touched) (next as unknown as Record<string, unknown>)[key] = typed[key];
    facts.value = next;
    readFrom.value = from;
  }

  // ── What it says ──────────────────────────────────────────────────────────

  function setFact<K extends SingleFact>(key: K, value: FactValue<K> | null | "") {
    touched.add(key);
    (facts.value as unknown as Record<string, unknown>)[key] = value === null || value === "" ? null : { value, ...TYPED };
  }
  const valueOf = <K extends SingleFact>(key: K): FactValue<K> | null => (facts.value[key]?.value as FactValue<K> | undefined) ?? null;
  /** Under each line: where it was found, or that the paper does not say. */
  const noteOf = (key: SingleFact): string | null => foundOn(facts.value[key]) ?? (readFrom.value && !facts.value[key] && !touched.has(key) ? "Not in the paper" : null);

  function addPayment() {
    touched.add("payments");
    facts.value.payments.push({ id: newId(), label: null, amount: null, percent: null, when: null, ...TYPED });
  }
  function setPayment(id: string, patch: Partial<PaperPayment>) {
    touched.add("payments");
    facts.value.payments = facts.value.payments.map((p) => (p.id === id ? { ...p, ...patch, ...TYPED } : p));
  }
  function addMilestone() {
    touched.add("milestones");
    facts.value.milestones.push({ id: newId(), label: "", when: null, ...TYPED });
  }
  function setMilestone(id: string, patch: Partial<PaperMilestone>) {
    touched.add("milestones");
    facts.value.milestones = facts.value.milestones.map((m) => (m.id === id ? { ...m, ...patch, ...TYPED } : m));
  }
  function removeRow(list: "payments" | "milestones", id: string) {
    touched.add(list);
    if (list === "payments") facts.value.payments = facts.value.payments.filter((p) => p.id !== id);
    else facts.value.milestones = facts.value.milestones.filter((m) => m.id !== id);
  }

  /** The plan as the facts now stand. A half-typed amount counts as none. */
  const plan = computed(() => {
    const f = facts.value;
    const number = <T extends { value: number } | null>(v: T) => (v && bad(v.value) ? null : v);
    return planFromPaper(
      {
        ...f,
        price: number(f.price), renewsMonths: number(f.renewsMonths), noticeByDays: number(f.noticeByDays), noticeFromDays: number(f.noticeFromDays),
        payments: f.payments.map((p) => ({ ...p, label: p.label?.trim() || null, amount: sound(p.amount) })),
        milestones: f.milestones.map((m) => ({ ...m, label: m.label.trim() })),
      },
      today(),
    );
  });
  /** The day a "30 days after signing" comes to, once the day it counts from is known. */
  const worksOutTo = (kind: PaperStepKind, id?: string): string | null => {
    if (kind === "start") return plan.value.record.startsOn;
    if (kind === "finish") return plan.value.record.endsOn;
    return planned.value.find((s) => s.key === (id ?? kind))?.date ?? null;
  };

  // ── The project ───────────────────────────────────────────────────────────

  const opened = opts.project?.() ?? null;
  const mode = ref<ProjectMode>(opened ? "paper" : "new");
  const target = ref<ProjectChoice | null>(opened);
  const edits = ref<ProjectEdits>({});
  const updateBudget = ref(false);

  /** A phase cannot hold a phase, so it is no parent. */
  const targetFits = computed(() => mode.value !== "phase" || !target.value?.parent);
  const project = computed(() => {
    const p = plan.value.project;
    const e = edits.value;
    // A shown phase of a hidden project would be listed for residents on its own.
    const parentHidden = mode.value === "phase" && !!target.value && !target.value.memberVisible;
    return {
      title: e.title ?? p.title,
      budget: e.budget === undefined ? p.budget : e.budget,
      memberVisible: e.memberVisible ?? (p.memberVisible && !parentHidden),
      assignedTo: e.assignedTo ?? "",
      team: e.team ?? opts.leadTeams?.()[0] ?? "",
    };
  });
  const setVendor = (v: VendorChoice) => (vendor.value = v);
  const setTarget = (p: ProjectChoice | null) => (target.value = p);
  const setUpdateBudget = (on: boolean) => (updateBudget.value = on);
  const editProject = (patch: ProjectEdits) => (edits.value = { ...edits.value, ...patch });
  function setMode(next: ProjectMode) {
    mode.value = next;
    if (!target.value && opened) target.value = opened;
  }

  // ── Dates ─────────────────────────────────────────────────────────────────

  /** Who can open this kind of date, on this project as it stands. */
  const canTell = (kind: PaperStepKind): StepPerson[] => {
    const shown = !!(mode.value === "paper" ? target.value?.memberVisible : project.value.memberVisible);
    return (opts.people?.() ?? []).filter((p) => canOpenStep(p, { shown, staffStep: staffStep({ kind_hint: kind }) }));
  };
  /** Someone chosen who cannot open it, after the project was hidden say, gives way to whoever is in charge. */
  const mayTell = (kind: PaperStepKind, id: string | null | undefined) => (id && (!opts.people?.() || canTell(kind).some((p) => p.id === id)) ? id : null);

  const dateEdits = ref<Record<string, DateEdit>>({});
  const removed = reactive(new Set<string>());
  const added = ref<string[]>([]);
  /** The order the person dragged them into; empty while they stand by date. */
  const order = ref<string[]>([]);

  /** The plan's steps, each payment and milestone under its own row's id. */
  const planned = computed(() =>
    plan.value.steps.map((s) => {
      const at = /^(payment|milestone)-(\d+)$/.exec(s.key);
      const row = at && facts.value[at[1] === "payment" ? "payments" : "milestones"][Number(at[2]) - 1];
      return row ? { ...s, key: row.id } : s;
    }),
  );
  const dates = computed<WizardDate[]>(() => {
    const day = today();
    const rows = [
      ...planned.value.filter((s) => !removed.has(s.key)),
      ...added.value.map((key) => ({ key, kind: "milestone" as const, title: "", date: null, why: null, amount: null, remind: false, source: null })),
    ].map((s): WizardDate => {
      const e = dateEdits.value[s.key] ?? {};
      const date = e.date === undefined ? s.date : e.date;
      const canRemind = !!date && date >= day;
      return {
        ...s,
        title: e.title ?? s.title,
        date,
        why: date ? null : e.date === undefined ? s.why : null,
        canRemind,
        remind: canRemind && (e.remind ?? true),
        remindTo: mayTell(s.kind, e.remindTo),
      };
    });
    if (!order.value.length) return rows;
    const place = new Map(order.value.map((key, i) => [key, i]));
    // One the paper gained since goes after the ones already put in order.
    return [...rows].sort((a, b) => (place.get(a.key) ?? Infinity) - (place.get(b.key) ?? Infinity) || 0);
  });
  const editDate = (key: string, patch: DateEdit) => (dateEdits.value = { ...dateEdits.value, [key]: { ...dateEdits.value[key], ...patch } });
  const reorder = (keys: string[]) => (order.value = keys);
  function addDate(): string {
    const key = newId();
    // Rows already in an order of their own keep it, with the new one last.
    if (order.value.length) order.value = [...dates.value.map((d) => d.key), key];
    added.value.push(key);
    return key;
  }
  function removeDate(key: string) {
    if (added.value.includes(key)) added.value = added.value.filter((k) => k !== key);
    else removed.add(key);
  }
  function putBack() {
    removed.clear();
  }
  /** Taken off this list and still in the paper. */
  const takenOff = computed(() => planned.value.filter((s) => removed.has(s.key)).length);

  /** Residents are shown the names of a project they can see and of its dates, but not its payments and its last day to give notice. */
  const residentsSee = computed(() => !!(mode.value === "paper" ? target.value?.memberVisible : project.value.memberVisible));
  const privateName = (name: string) => (residentsSee.value && saysPrivate(name) ? `Residents will see the name “${name.trim()}”. Take out the price or contact details.` : null);

  // ── Moving between screens ────────────────────────────────────────────────

  /** What stops this screen, in the order it is read; null when it is ready. */
  const problem = computed<string | null>(() => {
    if (screen.value === "paper") return fileProblem.value || null;
    if (screen.value === "check") return checkProblem();
    if (screen.value === "project") {
      if (mode.value !== "new" && !target.value) return "Choose the project.";
      if (!targetFits.value) return "That project is a phase already, and a phase can't have phases. Choose the project it belongs to.";
      if (mode.value === "paper") return null;
      if (!project.value.title.trim()) return "Give the project a name.";
      if (bad(project.value.budget)) return "Check the budget. It is an amount, such as 12,500.";
      return privateName(project.value.title);
    }
    if (screen.value === "dates") {
      if (dates.value.some((d) => !d.title.trim())) return "Give each date a name, or remove it.";
      if (dates.value.length > MAX_DATES) return `Keep it to ${MAX_DATES} dates or fewer.`;
      return dates.value.filter((d) => !staffStep({ kind_hint: d.kind })).map((d) => privateName(d.title)).find(Boolean) ?? null;
    }
    return null;
  });
  function checkProblem(): string | null {
    const f = facts.value;
    const p = plan.value.record;
    if (opts.picksVendor() || opts.vendor?.() ? !vendor.value : !f.vendorName?.value.trim()) return "Say who it is from.";
    if (!f.kind) return "Say whether it is a proposal or a contract.";
    if (!f.title?.value.trim()) return "Say what it is for.";
    if (bad(f.price?.value)) return "Check the price. It is an amount, such as 12,500.";
    if (f.payments.some((x) => bad(x.amount))) return "Check the payments. Each is an amount, such as 2,500.";
    if (f.milestones.some((m) => !m.label.trim())) return "Say what each milestone is, or remove it.";
    if (p.startsOn && p.endsOn && p.endsOn < p.startsOn) return "It ends before it starts. Check both dates.";
    if (p.kind !== "contract") return null;
    if ([f.renewsMonths, f.noticeByDays, f.noticeFromDays].some((n) => n && !Number.isInteger(n.value))) return "Enter the months and days as whole numbers.";
    return checkTerms(p);
  }

  /** Set when Next was pressed with something missing, so a half-filled screen is not scolded. */
  const tried = ref(false);
  function go(to: PaperScreen) {
    tried.value = false;
    createProblem.value = "";
    screen.value = to;
  }
  function next(): boolean {
    tried.value = true;
    if (problem.value) return false;
    const at = PAPER_STEPS.indexOf(screen.value as never);
    if (at < PAPER_STEPS.length - 1) go(PAPER_STEPS[at + 1]!);
    return true;
  }
  const back = () => go(PAPER_STEPS[Math.max(0, PAPER_STEPS.indexOf(screen.value as never) - 1)]!);

  // ── Create Project ────────────────────────────────────────────────────────

  /** The same on every press, so a second one makes nothing. */
  let wizardId = newId();
  const createProblem = ref("");
  const result = shallowRef<FromPaperResult | null>(null);

  function body(): PaperPlanBody {
    const text = (key: "vendorContact" | "vendorEmail" | "vendorPhone") => valueOf(key)?.trim() || null;
    const v = vendor.value as { id?: string; name?: string } | null;
    const r = plan.value.record;
    const p = project.value;
    const t = target.value;
    const contract = r.kind === "contract";
    const fields = {
      title: p.title.trim(), budget: p.budget, memberVisible: p.memberVisible, assignedTo: p.assignedTo ? [p.assignedTo] : [],
      startDate: plan.value.project.startDate, dueDate: plan.value.project.dueDate,
    };
    return {
      wizardId,
      vendor: v?.id ? { id: v.id } : { name: (v?.name ?? valueOf("vendorName") ?? "").trim(), contact: text("vendorContact"), email: text("vendorEmail"), phone: text("vendorPhone") },
      record: {
        kind: r.kind, title: r.title.trim(), amount: r.amount, amountPer: r.amountPer, datedOn: r.datedOn, startsOn: r.startsOn, endsOn: r.endsOn,
        // Only a contract renews or takes notice.
        renewal: contract ? r.renewal : "unknown", renewsMonths: contract ? r.renewsMonths : null, noticeByDays: contract ? r.noticeByDays : null, noticeFromDays: contract ? r.noticeFromDays : null,
      },
      project:
        mode.value === "paper"
          ? { mode: "paper", projectId: t!.id, updateBudget: updateBudget.value && plan.value.project.budget !== null, budget: plan.value.project.budget }
          : mode.value === "phase"
            ? { mode: "phase", parentId: t!.id, team: t!.team, ...fields }
            : { mode: "new", team: p.team || null, ...fields },
      steps: dates.value.map((d) => ({ kind: d.kind, title: d.title.trim(), date: d.date, amount: d.amount, remind: d.remind, remindTo: d.remind ? d.remindTo : null })),
    };
  }

  async function create(): Promise<FromPaperResult | null> {
    tried.value = true;
    if (problem.value) return null;
    createProblem.value = "";
    const mine = generation;
    const form = new FormData();
    form.append("orgId", opts.orgId());
    form.append("plan", JSON.stringify(body()));
    if (file.value) form.append("file", file.value, file.value.name);
    try {
      const answer = await $fetch<FromPaperResult>("/api/org/projects/from-paper", { method: "POST", body: form });
      if (mine !== generation) return null;
      result.value = answer;
      screen.value = "done";
      return answer;
    } catch (e) {
      if (mine === generation) createProblem.value = createErrorOf(e);
      return null;
    }
  }

  /** Something here would be lost by leaving the page. */
  const dirty = computed(
    () => screen.value !== "done" && (!!file.value || touched.size > 0 || !!readFrom.value || Object.keys(edits.value).length > 0 || Object.keys(dateEdits.value).length > 0 || added.value.length > 0),
  );

  function clear() {
    generation++;
    wizardId = newId();
    screen.value = "paper";
    file.value = readFrom.value = null;
    fileProblem.value = notice.value = createProblem.value = "";
    reading.value = tried.value = updateBudget.value = false;
    spent.value = 0;
    facts.value = { ...emptyPaperFacts(), payments: [], milestones: [] };
    touched.clear();
    removed.clear();
    vendor.value = opts.vendor?.() ?? null;
    target.value = opts.project?.() ?? null;
    mode.value = target.value ? "paper" : "new";
    edits.value = {};
    dateEdits.value = {};
    added.value = [];
    order.value = [];
    result.value = null;
  }

  return {
    screen, go, next, back, problem, tried, dirty, clear,
    file, fileProblem, choose, removeFile, reading, read, readFrom, spent, notice,
    facts, vendor, setVendor, setFact, valueOf, noteOf, addPayment, setPayment, addMilestone, setMilestone, removeRow, worksOutTo,
    plan, mode, setMode, target, setTarget, project, editProject, updateBudget, setUpdateBudget,
    dates, canTell, editDate, reorder, addDate, removeDate, putBack, takenOff,
    body, create, createProblem, result,
  };
}
/** The wizard as its screens hold it (refs unwrapped). */
export type PaperWizard = UnwrapNestedRefs<ReturnType<typeof usePaperWizard>>;

/** "Mar 3, 2027", or nothing. */
export const dayWords = (d: string | null | undefined): string => (d ? formatCalendarDay(d) : "");
