/**
 * The one store for questions about past finances (docs/spec-past-books.md
 * §14.5), made in `Worksheet.vue` and passed as `:store`. It holds the read, the
 * words being typed, which form is open on which card, and the words a refusal
 * left without a form. A question read fails on its own: it never holds up Past
 * Years. Nothing typed is kept across a page reload.
 */
import { computed, reactive, ref, type Ref } from "vue";
import { toast } from "vue-sonner";
import { useUnsavedWork } from "#core/app/composables/useUnsavedWork";
import { errorOf, reasonOf } from "~/components/Bank/bank";
import {
  formAvailable, goneReason, lostText, type AskDraft, type AskGroup, type CardForm, type OpenQuestion, type QuestionsAnswer,
} from "./open-questions";

export interface KeptWords {
  key: number;
  questionId: string;
  message: string;
  question: string;
  words: string;
}

/** Where a form goes back to after someone is given access. */
export type Parked = { ask: string } | { pass: string };

/** Refusals after which the action is no longer the viewer's. */
const GONE = new Set(["closed", "their_answer", "not_found", "not_yours"]);

export function useOpenQuestions(orgId: Ref<string | null | undefined>) {
  const answer = ref<QuestionsAnswer | null>(null);
  const failed = ref(false);
  /** By "{question id}:{form}", "new" and "follow:{id}". */
  const drafts = reactive<Record<string, string | AskDraft>>({});
  /** The form open on each card. */
  const open = reactive<Record<string, CardForm>>({});
  /** The refusal shown on a card's open form. */
  const messages = reactive<Record<string, string>>({});
  /** A chosen file, by the key of the words it goes with ("{question id}:{form}"). */
  const files = reactive<Record<string, File>>({});
  /** The answer's file marked to go when its form is saved, by the same key. */
  const removals = reactive<Record<string, true>>({});
  /** Cards whose words are saved and whose file is not. */
  const fileFailed = reactive<Record<string, true>>({});
  /** Cards with a save running: a reread leaves them alone. */
  const busy = new Set<string>();
  const kept = ref<KeptWords[]>([]);
  /** The Ask sheet: "new", "follow:{id}" or closed. */
  const asking = ref<string | null>(null);
  const parked = ref<Parked | null>(null);
  /** "See the Row" was pressed: the screen shows the question's rows and clears this. */
  const seeing = ref<OpenQuestion | null>(null);
  /** Helpers is to open with its Add a Helper sheet. */
  const helperStart = ref<{ memberId?: string; name?: string } | null>(null);

  /** The question a `?question=` link is showing: its list opens what it takes to draw it. */
  const linked = ref<string | null>(null);

  let reading = 0;
  let latest: Promise<void> | null = null;
  let shownOrg: string | null = null;
  let keptKey = 0;

  const byId = (id: string) => answer.value?.questions.find((q) => q.id === id) ?? null;

  function reset() {
    reading++;
    answer.value = null;
    failed.value = false;
    for (const map of [drafts, open, messages, files, removals, fileFailed] as Array<Record<string, unknown>>) for (const key of Object.keys(map)) delete map[key];
    busy.clear();
    kept.value = [];
    asking.value = null;
    parked.value = null;
    helperStart.value = null;
    seeing.value = null;
    linked.value = null;
  }

  /** Resolves once the newest read is in, though a later one took this one's place. */
  async function load(): Promise<void> {
    const mine = read();
    latest = mine;
    await mine;
    if (latest !== mine) await latest;
  }

  async function read() {
    const org = orgId.value;
    if (!org) return;
    if (shownOrg !== org) reset();
    shownOrg = org;
    const mine = ++reading;
    try {
      const r = await $fetch<QuestionsAnswer>("/api/org/past-books/questions", { query: { orgId: org, closed: "1" } });
      if (mine !== reading) return;
      answer.value = r;
      failed.value = false;
      reconcile();
    } catch {
      if (mine === reading) failed.value = true;
    }
  }

  /** The route's question, in place of the one on screen. */
  function replace(question: OpenQuestion | null | undefined) {
    if (!question || !answer.value) return;
    const at = answer.value.questions.findIndex((q) => q.id === question.id);
    if (at >= 0) answer.value.questions.splice(at, 1, question);
    else answer.value.questions.push(question);
    reconcile();
  }

  /** An open form whose action has gone closes, and its words are kept. */
  function reconcile() {
    if (!answer.value) return;
    for (const [id, form] of Object.entries(open)) {
      if (busy.has(id)) continue;
      const q = byId(id);
      if (!q || !formAvailable(q, form)) lose(id, form, goneReason(q, form), undefined, q);
    }
  }

  const draftKey = (id: string, form: CardForm) => `${id}:${form}`;

  /** The words a person typed in a card's form, or "" when there are none to lose. */
  function typed(id: string, form: CardForm): string {
    const words = drafts[draftKey(id, form)];
    return form !== "pass" && typeof words === "string" ? words.trim() : "";
  }

  function closeForm(id: string) {
    const form = open[id];
    if (form) {
      delete drafts[draftKey(id, form)];
      delete files[draftKey(id, form)];
      delete removals[draftKey(id, form)];
    }
    delete fileFailed[id];
    delete open[id];
    delete messages[id];
  }

  /** The words, to the top of the page; with none typed, only the sentence. */
  function lose(id: string, form: CardForm, reason: string, routeText: string | undefined, q: OpenQuestion | null | undefined, was?: OpenQuestion) {
    // The words are saved: only the file is left behind.
    if (fileFailed[id]) {
      closeForm(id);
      toast.error("The file was not attached.");
      return;
    }
    const words = typed(id, form);
    const file = files[draftKey(id, form)];
    const shown = q ?? was ?? null;
    const text = lostText(reason, shown?.askedFor.name ?? "They", routeText);
    closeForm(id);
    if (words) kept.value.push({ key: ++keptKey, questionId: id, message: `${text.first} ${text.second}${file ? ` ${file.name} was not attached.` : ""}`, question: shown?.question ?? "", words });
    else toast.error(text.first);
  }

  /** What a refused save does: the message stays on the form, or the words are kept. */
  function refused(id: string, form: CardForm, error: unknown, was: OpenQuestion) {
    const reason = reasonOf(error) ?? "";
    const e = error as { statusCode?: number; status?: number; data?: { statusCode?: number; data?: { question?: OpenQuestion } } };
    const status = e?.statusCode ?? e?.status ?? e?.data?.statusCode;
    const question = e?.data?.data?.question;
    const gone = GONE.has(reason) || (reason === "answered" && form === "pass") || status === 403;
    const text = errorOf(error);
    if (gone) {
      lose(id, form, reason, text, question, was);
      replace(question);
    } else {
      messages[id] = text;
      replace(question);
    }
    void load();
  }

  const hasWords = computed(() =>
    Object.keys(files).length > 0 ||
    Object.keys(removals).length > 0 ||
    Object.entries(drafts).some(([key, value]) =>
      typeof value === "string" ? !key.endsWith(":pass") && !!value.trim() : value.saved ? !!value.file : !!value.question.trim(),
    ),
  );
  useUnsavedWork().guardUnsaved(hasWords);

  return reactive({
    answer, failed, drafts, files, removals, fileFailed, open, messages, busy, kept, asking, parked, helperStart, seeing, linked,
    load, replace, byId, closeForm, refused,
    dismissKept: (key: number) => (kept.value = kept.value.filter((k) => k.key !== key)),
    /** Give Them Access First: the form waits while Helpers is used. */
    giveFirst(from: Parked) {
      asking.value = null;
      parked.value = from;
      helperStart.value = {};
    },
    /** The Ask sheet for these rows; what was typed about the same rows comes back. */
    askAbout(rows: Array<{ id: string; text: string }>) {
      const key = `rows:${rows.map((r) => r.id).sort().join(",")}`;
      const had = drafts[key];
      drafts[key] = { ...(typeof had === "object" && !had.saved ? had : { question: "", memberId: "", year: "", accountId: "", statementId: "" }), rows };
      asking.value = key;
    },
    giveAccess(q: OpenQuestion) {
      helperStart.value = { memberId: q.askedFor.memberId ?? undefined, name: q.askedFor.name };
    },
  });
}

export type OpenQuestionsStore = ReturnType<typeof useOpenQuestions>;

/** Who can be asked, read when a form opens. Askers only. */
export function useAskable(orgId: Ref<string | null | undefined> | (() => string)) {
  const groups = ref<AskGroup[] | null>(null);
  const failed = ref(false);
  async function load() {
    failed.value = false;
    groups.value = null;
    try {
      const org = typeof orgId === "function" ? orgId() : orgId.value;
      const r = await $fetch<{ groups: AskGroup[] }>("/api/org/past-books/questions/people", { query: { orgId: org } });
      groups.value = r.groups;
    } catch {
      failed.value = true;
    }
  }
  const has = (memberId: string) => !!groups.value?.some((g) => g.people.some((p) => p.memberId === memberId));
  const nameOf = (memberId: string) => groups.value?.flatMap((g) => g.people).find((p) => p.memberId === memberId)?.name ?? "them";
  return reactive({ groups, failed, load, has, nameOf });
}
