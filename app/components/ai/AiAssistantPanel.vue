<script setup lang="ts">
import { toast } from "vue-sonner";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { inWaitingScope } from "#core/shared/ai/waiting";
import { promptSpends, type AiPrompt } from "#core/shared/ai/prompts";
import {
  EMPTY_THREAD_SPEND,
  LONG_CONVERSATION_TEXT,
  START_FRESH_TEXT,
  addThreadTurn,
  allowanceNotice,
  allowanceNoticeKey,
  carryOver,
  longConversationNotice,
  type ThreadSpend,
} from "#core/shared/ai/thread-spend";
import { guidedReply } from "#core/shared/ai/route";
import type { Answer } from "#core/shared/search/intents";
import type { Passage } from "#core/shared/search/passages";
import type { FollowNext } from "#core/shared/ai/follow-through";
import { failureReason } from "#core/shared/failure-reason";
import { appendDictated, dictationMessage } from "#core/shared/ai/speech-text";
import { replyBlocks } from "#core/shared/ai/reply-format";
import { FocusScope } from "reka-ui";
import { DURATION, afterFirstFrame, prefersReducedMotion, transition as motionTransition } from "#core/shared/motion";
import { pinRoot, recedeRoot, recedeState, releaseRoot, releaseRootAfter } from "#core/app/utils/page-recede";
import { INSPECTOR_WIDTH } from "#core/app/composables/useAppSlideOverStack";
import { escapeClaimed } from "#core/shared/escape-passthrough";

// The Assistant — a sheet over the current page. It answers org-aware
// questions, drafts communications and proposes actions, which a person
// approves. Mounted once in auth.vue.
//
// From 640px it is a floating glass card (~760 wide, min(86vh, 880px) tall)
// over a page that recedes (scale 0.97, a light blur, a dim), so you feel where
// you were without reading it; it rises from the control that opened it and
// sinks back toward it. Below 640 it is a full-height bottom sheet with a
// grabber over the bottom sheet's recede; drag it down to close. Done, Esc and
// a click outside close it too. See the "Presentation" block below.
//
// From 1280px it can instead dock to the right-hand column (the header's dock
// button, remembered per person): the inspector's column, width and page
// padding, no scrim and no recede, so the page stays live beside it. See
// "Docked" below.
const {
  available,
  askOn,
  reviewOn,
  isOpen,
  activeConversationId,
  close,
  setConversation,
  consumePendingPrompt,
  requestedView,
  consumeRequestedView,
  summoned,
  docked,
  loadDock,
  setDocked,
} = useAiAssistant();

// Synchronous selected-org state (same source the dashboard/composer use).
const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
const orgId = computed(() => selectedOrgId.value);

const chat = useAiChat(orgId);
const { summary, refresh: refreshCredits, buyPack } = useAiCredits(orgId);
const { currentContext, currentRecord } = useAiContext();
const { setRagAvailable, setMemoryAvailable } = useAiAwareness();
const memory = useAiMemory(orgId);
const aiActions = useAiActions(orgId);
const skipWhy = useSkipWhy();
const { isAdminOfCurrentDomain } = useCurrentDomainAccess();
const route = useRoute();

// Tell the awareness chip whether document search (RAG) is available here, so it
// only offers the "Documents" source when the env actually has it.
watch(summary, (s) => setRagAvailable(!!(s as any)?.ragConfigured), { immediate: true });

// The awareness chip offers "What it remembers" only where memory would be read:
// it needs the community's and the person's own switches, read when the panel opens.
watch(
  () => [isOpen.value, orgId.value] as const,
  async ([open, id]) => {
    if (!open || !id || !askOn.value) return;
    await memory.load();
    setMemoryAvailable(memory.on.value);
  },
  { immediate: true },
);
watch(() => memory.on.value, (on) => setMemoryAvailable(memory.loaded.value && on));

const view = ref<"chat" | "list" | "actions">("chat");
/** A phone keeps "what it can see" in the ⋯ menu; this shows it. */
const showSources = ref(false);

// What the person was looking at when the panel opened: its waiting cards come
// first (the Summon mark counts the same set, core/shared/ai/waiting.ts).
const { scope: waitingScope } = useWaitingScope();

// Opened from a page's mark, the queue is only that page's cards: no trust dial,
// no other page's cards, until "See all" is pressed.
const hereOnly = ref(false);
const showHistory = ref(false);
/** The record on screen, by name; null on a list or an app page. */
const recordLabel = computed(() => (currentContext.value.entityType && currentContext.value.label) || null);
const elsewhereCount = computed(
  () => aiActions.pending.value.filter((a) => !inWaitingScope(a, waitingScope.value)).length
);

// Open the Review queue (loads the org's queued actions on demand).
async function openActions(opts: { here?: boolean } = {}) {
  hereOnly.value = !!opts.here;
  showHistory.value = false;
  view.value = "actions";
  await aiActions.fetchActions();
  // The page's cards were decided elsewhere since: the whole queue, not an empty page.
  if (hereOnly.value && !aiActions.pending.value.some((a) => inWaitingScope(a, waitingScope.value))) hereOnly.value = false;
}
/** What was already decided, kept to this page while the queue is. */
const history = computed(() =>
  aiActions.actions.value.filter(
    (a) =>
      a.status !== "pending" &&
      a.id !== skipWhy.state.value?.id &&
      (!hereOnly.value || inWaitingScope(a, waitingScope.value))
  )
);
// The spinner is for the first read: a decision rereads the queue, and a
// spinner then took every other card, and an open edit, with it.
const firstRead = useFirstLoad(aiActions.loading, () => orgId.value);
const actionsLoading = computed(() => firstRead.value || (aiActions.loading.value && !aiActions.actions.value.length));
/** Run a decision and say so if it failed. False keeps an open edit open. */
async function attempt(work: Promise<unknown>): Promise<boolean> {
  try {
    await work;
    return true;
  } catch (e: any) {
    toast.error(failureReason(e, "Couldn't save that. Try again."));
    return false;
  }
}
// The account menu's Assistant row asks for the review queue. Opening the
// panel honours it (the open handler below); this covers a panel already open.
let opening = false;
watch(requestedView, async (v) => {
  if (!v || !isOpen.value) return;
  await nextTick();
  if (opening || !requestedView.value) return;
  void openActions({ here: consumeRequestedView() === "here" });
});
const input = ref("");

// Read aloud and dictation (plan §3.8): the device's own voice and the browser's
// own speech recognition. Neither calls a model, so neither spends credits and
// neither carries the spend mark. Dictation only fills the input: it never sends.
const speech = useSpeechOutput();
const dictation = useSpeechInput({
  onText: (heard) => {
    input.value = appendDictated(input.value, heard);
  },
});
const dictationNote = computed(() => dictationMessage(dictation.error.value));
const replyKey = (i: number) => `${chat.conversationId.value ?? "new"}:${i}`;
function toggleReply(content: string, i: number) {
  dictation.abort();
  speech.toggle(content, replyKey(i));
}
function toggleDictation() {
  if (dictation.listening.value) return dictation.stop();
  // The mic must not hear the reply being read aloud.
  speech.stop();
  dictation.start();
}
// Closing, a new or other conversation, another page: stop talking and listening.
function hush() {
  speech.stop();
  dictation.abort();
}
watch(isOpen, (open) => {
  if (!open) hush();
});
watch(() => chat.conversationId.value, () => speech.stop());
watch(() => route.fullPath, () => speech.stop());
watch(view, (v) => {
  if (v !== "chat") hush();
});
// A reply streaming has the composer: no listening meanwhile.
watch(() => chat.isStreaming.value, (on) => {
  if (on) dictation.abort();
});
const scroller = ref<HTMLElement | null>(null);
const formatCredits = (n: number) => n.toLocaleString();
const { buildOrgPath } = useOrgNavigation();
// Cards one Approve Selected ran: they got one calm line together, so none gets its own.
const quietIds = ref<string[]>([]);
// The card whose line the waiting list is showing: History does not say it twice.
const shownLineId = ref<string | null>(null);
/** The person pressed a next step that asks the assistant (it carries the spend mark on the card). */
async function onFollow(next: FollowNext) {
  // A page was opened by the card: step aside so it can be seen.
  if (next.kind === "open") return close();
  if (!orgId.value || chat.isStreaming.value) return;
  view.value = "chat";
  await sendTurn(next.prompt, { route: "reason" });
}

const TIERS = [
  { value: "fast", label: "Quick", hint: "Fast answers" },
  { value: "standard", label: "Deep", hint: "Careful analysis of docs & rules" },
] as const;

// Starter prompts (core/shared/ai/prompts), a few: about the record on screen
// when there is one, else the app the page is in, else the community's. One the assistant cannot answer (a stored figure, a
// page) runs its own resolver instead of spending credits on "I don't know".
const { prompts, load: loadPrompts, forEntity, run: runPrompt, loadRole } = useAiPrompts();
const MAX_STARTERS = 3;
const suggestions = computed(() => {
  const c = currentContext.value;
  const entity = c.entityType ? { type: c.entityType, id: c.entityId, label: c.label, record: currentRecord.value } : null;
  const own = forEntity(entity);
  return (own.length ? own : prompts.value).slice(0, MAX_STARTERS);
});
const pickSuggestion = (p: AiPrompt) => {
  const fact = runPrompt(p, { model: "assistant", ask, leave: close });
  // A record's own fact with no model to word it: the assistant has the record too.
  if (fact !== null) ask(p.text);
};

async function loadSuggestions() {
  await loadRole();
  await loadPrompts(currentContext.value.scope);
  // An app with no prompts of its own offers the community's.
  if (!prompts.value.length) await loadPrompts();
}

function scrollToBottom() {
  nextTick(() => {
    const el = scroller.value;
    if (el) el.scrollTop = el.scrollHeight;
  });
}
watch(() => chat.messages.value.length, scrollToBottom);
watch(
  () => chat.messages.value[chat.messages.value.length - 1]?.content,
  scrollToBottom
);

// When opened (optionally on a specific conversation), prepare state.
watch(
  isOpen,
  async (open) => {
    if (!open) return;
    opening = true;
    refreshCredits();
    aiActions.refreshPendingCount();
    // Someone with the review queue but not the assistant gets only the queue.
    if (!askOn.value) {
      opening = false;
      await openActions({ here: consumeRequestedView() === "here" });
      return;
    }
    loadSuggestions();
    chat.fetchConversations();
    if (activeConversationId.value && activeConversationId.value !== chat.conversationId.value) {
      await chat.loadConversation(activeConversationId.value);
    } else {
      // No explicit conversation → if the page is focused on a specific record,
      // resume that item's own thread (member/vendor/project/ticket…).
      await chat.hydrateForContext();
    }
    opening = false;
    const asked = consumeRequestedView();
    if (asked) {
      await openActions({ here: asked === "here" });
      return;
    }
    view.value = "chat";
    scrollToBottom();

    // A pill on an inline entity card may have seeded a prompt to auto-send.
    const seeded = consumePendingPrompt();
    if (seeded && !chat.isStreaming.value) {
      input.value = seeded;
      await nextTick();
      onSend();
    }
  }
);

// ── What the conversation has cost (docs/plan-ai-companion.md §3.4) ─────────
// Charges are kept per conversation as turns settle; one opened from history
// has none on it and is judged by its length. The long-conversation line is
// said once per conversation, and "Start fresh" carries the last few things
// asked into the new one (core/shared/ai/thread-spend.ts), without a model.
const spendByConversation = reactive<Record<string, ThreadSpend>>({});
const SAID_LONG_KEY = "ai-long-said";
const saidLong = new Set<string>();
const shownLong = ref<string | null>(null);
const { carried, noteFor, bring: bringNote, drop: dropNote } = useCarriedNote();
const longNotice = computed(() => {
  const id = chat.conversationId.value;
  if (!id || chat.isStreaming.value) return null;
  return longConversationNotice({
    spend: spendByConversation[id] ?? EMPTY_THREAD_SPEND,
    messageCount: chat.messages.value.length,
    said: saidLong.has(id) && shownLong.value !== id,
  });
});
// Showing it is saying it: remember the conversation, keep the line up for now.
watch(longNotice, (n) => {
  const id = chat.conversationId.value;
  if (!n || !id) return;
  shownLong.value = id;
  saidLong.add(id);
  try {
    localStorage.setItem(SAID_LONG_KEY, JSON.stringify([...saidLong].slice(-200)));
  } catch {
    /* storage is off: the line may come back after a reload, which is harmless */
  }
});
const showLong = computed(() => !!shownLong.value && shownLong.value === chat.conversationId.value && !chat.isStreaming.value);

function startFresh() {
  const note = carryOver(chat.messages.value);
  newChat();
  bringNote(note);
}

// ── The month's allowance: one notice at 80%, once per community per month ──
const monthNotice = ref<string | null>(null);
// A notice is about one community's month: switching communities drops it.
watch(orgId, () => {
  monthNotice.value = null;
});
// A conversation that is not the fresh one now in view takes no carried note.
watch(
  () => chat.conversationId.value,
  (id) => {
    if (id && !chat.isStreaming.value) dropNote();
  },
);
watch(
  summary,
  (s) => {
    const n = s ? allowanceNotice(s) : null;
    const key = allowanceNoticeKey(orgId.value, s?.periodResetsAt);
    if (!n || !key) return;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {
      /* storage is off: the notice shows, and may show again after a reload */
    }
    monthNotice.value = n.text;
  },
  { immediate: false },
);
onMounted(() => {
  try {
    for (const id of JSON.parse(localStorage.getItem(SAID_LONG_KEY) || "[]")) saidLong.add(String(id));
  } catch {
    /* nothing remembered */
  }
});

async function onSend() {
  const text = input.value.trim();
  if (!text || chat.isStreaming.value || !orgId.value) return;
  hush();
  input.value = "";
  view.value = "chat";
  await sendTurn(text);
}

/**
 * "Ask the assistant anyway" on a records answer (P7, plan §2.13): the same
 * question again, routed to the model.
 */
async function askAnyway(index: number) {
  const question = chat.messages.value.slice(0, index).reverse().find((m) => m.role === "user")?.content;
  if (!question || chat.isStreaming.value) return;
  await sendTurn(question, { route: "reason" });
}

async function sendTurn(text: string, opts: { route?: "reason" } = {}) {
  try {
    // Only a fresh conversation takes the note, and only a turn that succeeds lets it go.
    const brought = noteFor(chat.conversationId.value);
    const res = await chat.send(text, { ...opts, carry: brought });
    if (brought) dropNote();
    // A records answer costs nothing: the balance has not moved.
    if (res.credits > 0) {
      const id = chat.conversationId.value;
      if (id) spendByConversation[id] = addThreadTurn(spendByConversation[id] ?? EMPTY_THREAD_SPEND, res.credits);
      await refreshCredits();
    }
    // The assistant may have proposed HITL actions this turn — surface them.
    if (res?.actions?.length) {
      await aiActions.refreshPendingCount();
      const proposed = res.actions.filter((a: any) => a.status === "pending").length;
      const ran = res.actions.filter((a: any) => a.status === "executed").length;
      if (proposed) toast.info(`${proposed} action${proposed > 1 ? "s" : ""} waiting for your review`, { action: { label: "Review", onClick: () => openActions() } });
      else if (ran) toast.success(`Handled ${ran} action${ran > 1 ? "s" : ""} automatically`);
    }
  } catch (err: any) {
    // Refused for this person: the panel is closing, so say nothing.
    if (!askOn.value) return;
    if (err?.status === 402) {
      // Out of credits or over the person's monthly limit: the same question,
      // answered from the records with no model (plan §2.7).
      const capped = err?.data?.error === "member_cap" || err?.data?.data?.error === "member_cap";
      toast.error(capped ? "You've reached your monthly assistant limit" : "You're out of AI credits — top up to keep chatting");
      if (!capped) showBuy.value = true;
      await answerFromRecords(text);
    } else if (err?.status === 503) {
      toast.error("AI isn't configured yet");
    } else {
      toast.error(failureReason(err, "Message failed"));
    }
  }
}

/** A no-model reply from guided search, labelled as records, with no "anyway". */
async function answerFromRecords(question: string) {
  try {
    const found = await $fetch<{ answers?: Answer[]; passages?: Passage[] }>("/api/search", { query: { q: question, orgId: orgId.value } });
    const reply = guidedReply(found.answers ?? [], found.passages ?? []);
    chat.messages.value.push({
      role: "assistant",
      content: reply.text || "Nothing in your community's records matched. Your board or property manager can help.",
      source: "records",
      citations: reply.citations,
      offline: true,
    });
    scrollToBottom();
  } catch {
    /* the toast has said why; nothing more to add */
  }
}

function ask(suggestion: string) {
  input.value = suggestion;
  onSend();
}

function newChat() {
  hush();
  dropNote();
  chat.reset();
  setConversation(null);
  view.value = "chat";
  input.value = "";
}

async function openConversation(id: string) {
  setConversation(id);
  await chat.loadConversation(id);
  view.value = "chat";
  scrollToBottom();
}

const fmtDate = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";

// ── Buy-credits dialog (reuses the composer's pattern) ──
const showBuy = ref(false);
const buying = useSaving();
async function purchase(packId: string) {
  await buying.run(packId, async () => {
    try {
      await buyPack(packId, route.path);
      // Checkout is opening: the buttons stay held until this page goes.
      await new Promise(() => {});
    } catch (err: any) {
      toast.error(failureReason(err, "Could not start checkout"));
    }
  });
}

// Refused mid-session: the panel goes with the control that opened it.
watch(askOn, (on) => {
  if (!on && isOpen.value && view.value !== "actions") close();
});

// ── Presentation: a sheet that rises from where it was opened ─────────────
// The scrim and the card stay in the DOM for the whole leave (`present`), and
// their pose flips by class (`shown`) after one frame, as the motion module's
// overlay policy asks: a Vue <Transition> parked half-open in a background
// tab, and its outer `v-if` removed the card before the inner leave ran, so
// closing was a cut. Timeouts, not transitionend, for the same reason.
const { isCompact, inspector: dockWidth } = useWidthClass();
const phoneMenu = computed(() => isCompact.value && askOn.value);
const present = ref(false);
const shown = ref(false);
const card = ref<HTMLElement | null>(null);
/** The card's transform-origin: the opener's centre, in the card's own box. */
const origin = ref<string | null>(null);
const OPEN_MS = DURATION.panel;
const CLOSE_MS = DURATION.base;
let opener: HTMLElement | null = null;
let leaveTimer: ReturnType<typeof setTimeout> | null = null;
let cancelFrame: (() => void) | null = null;

const want = computed(() => isOpen.value && available.value);
watch(want, (on) => (on ? enter() : leave()));
onMounted(() => {
  if (want.value) enter();
});

async function enter() {
  if (leaveTimer) clearTimeout(leaveTimer);
  leaveTimer = null;
  tucked.value = false;
  presentedDocked.value = dockMode.value;
  // What opened it: the Ask mark, ⌘K's field, the account menu's row.
  const active = document.activeElement;
  if (!present.value) opener = active instanceof HTMLElement && active !== document.body ? active : null;
  const rect = opener?.getBoundingClientRect();
  present.value = true;
  await nextTick();
  const el = card.value;
  origin.value =
    el && rect && rect.width && !isCompact.value && !presentedDocked.value
      ? `${Math.round(rect.left + rect.width / 2 - el.offsetLeft)}px ${Math.round(rect.top + rect.height / 2 - el.offsetTop)}px`
      : null;
  if (!presentedDocked.value) recedePage();
  cancelFrame?.();
  cancelFrame = afterFirstFrame(() => {
    shown.value = true;
  });
}

function leave() {
  if (!present.value) return;
  cancelFrame?.();
  cancelFrame = null;
  dragY.value = 0;
  dragging.value = false;
  shown.value = false;
  restorePage();
  if (leaveTimer) clearTimeout(leaveTimer);
  leaveTimer = setTimeout(() => {
    leaveTimer = null;
    present.value = false;
    // Focus goes back to what opened it, if it is still there.
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  }, CLOSE_MS + 20);
}
onBeforeUnmount(() => {
  cancelFrame?.();
  if (leaveTimer) clearTimeout(leaveTimer);
  if (recedeState.owner === recedeKey) releaseRoot();
});

/** On a mouse, the composer takes focus; on touch the card does, so no keyboard jumps up. */
function onMountAutoFocus(e: Event) {
  e.preventDefault();
  const fine = window.matchMedia?.("(pointer: fine)").matches;
  const field = fine ? card.value?.querySelector<HTMLElement>("textarea:not([disabled])") : null;
  (field ?? card.value)?.focus({ preventScroll: true });
}

// ── Docked: the right-hand column ──────────────────────────────────────────
// One column on the right, shared with the record inspector (≥1280px): the
// same width (INSPECTOR_WIDTH) and the same page padding, which the slide-over
// stack writes for either (useAssistantColumn). Whichever came last is in
// front. A record opened while the Assistant is docked sends it behind
// (`tucked`, still open, its conversation kept); it comes back when the
// record closes or when it is asked for again (the Ask mark, ⌘K, the menu).
// Opened over a docked record, it covers that record until it closes.
// Below 1280 the choice holds but the panel floats as the sheet.
const dockMode = computed(() => docked.value && dockWidth.value);
/** The presentation on screen now; it follows `dockMode` through a swap. */
const presentedDocked = ref(false);
const tucked = ref(false);

const { user: dockUser } = useDirectusAuth();
onMounted(() => {
  watch(() => dockUser.value?.id, (id) => loadDock(id), { immediate: true });
});

const assistantColumn = useAssistantColumn();
watchEffect(() => {
  assistantColumn.value = presentedDocked.value && shown.value && !tucked.value;
});
onBeforeUnmount(() => {
  assistantColumn.value = false;
});

const inspectorOpen = useSlideOverDocked();
const { stack: slideStack } = useAppSlideOverStack();
watch(
  () => {
    const top = slideStack.value[slideStack.value.length - 1];
    return top ? `${top.type}:${top.id}` : null;
  },
  (top) => {
    if (top && presentedDocked.value && shown.value) tucked.value = true;
  }
);
watch(inspectorOpen, (open) => {
  if (!open) tucked.value = false;
});
watch(summoned, () => {
  tucked.value = false;
});

/** The header's dock button. The presentation follows through the swap below. */
function toggleDock() {
  setDocked(!docked.value);
}
// Sheet ↔ column while open (the button, or the window crossing 1280): the
// old one leaves on its own exit, the new one arrives on its own enter.
let swapping = 0;
watch(dockMode, async (next) => {
  if (!present.value || next === presentedDocked.value) return;
  const run = ++swapping;
  cancelFrame?.();
  shown.value = false;
  if (next) restorePage();
  await new Promise((r) => setTimeout(r, CLOSE_MS));
  if (run !== swapping || !want.value) return;
  presentedDocked.value = next;
  tucked.value = false;
  origin.value = null;
  await nextTick();
  if (!next) recedePage();
  cancelFrame = afterFirstFrame(() => {
    shown.value = true;
  });
});

// ── The page behind it recedes (core/app/utils/page-recede.ts) ─────────────
// Card: scale 0.97 from the centre and a 6px blur, drawn once on the root (a
// filter, not a backdrop-filter on the scrim, so the blur is not recomputed
// over a scaling layer every frame). Sheet: the bottom sheet's pose, 0.94 from
// the top with rounded corners, following the drag. No recede under reduced
// motion or `html.lite`; no blur under reduced transparency or Solid glass.
// Over a slide-over or another dialog it leaves the page alone, as the bottom
// sheet does.
const recedeKey = Symbol("assistant");
let recedeMode: "card" | "sheet" = "card";
const RECEDE_CARD_SCALE = 0.97;
const RECEDE_CARD_BLUR_PX = 6;
const RECEDE_SHEET_SCALE = 0.94;
const RECEDE_SHEET_RADIUS_PX = 12;
const RECEDE_SHEET_DROP = "(var(--safe-top, 0px) + 10px)";

function recedeAllowed(): boolean {
  if (prefersReducedMotion()) return false;
  const html = document.documentElement;
  if (html.classList.contains("lite")) return false;
  const root = recedeRoot();
  for (const el of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) {
    if (el === card.value || root?.contains(el)) continue;
    if (typeof el.checkVisibility === "function" && !el.checkVisibility()) continue;
    // Leaving as this opens (⌘K's search hands its question over): not over the page.
    if (el.closest('[data-state="closed"]')) continue;
    return false;
  }
  return true;
}
function blurAllowed(): boolean {
  if (document.documentElement.hasAttribute("data-a11y-solid")) return false;
  return !window.matchMedia?.("(prefers-reduced-transparency: reduce)").matches;
}

/** progress 0 = fully receded, 1 = back at rest. */
function applyRecede(root: HTMLElement, progress: number, transition: string) {
  const k = Math.round((1 - Math.min(1, Math.max(0, progress))) * 1000) / 1000;
  root.style.transition = transition;
  if (recedeMode === "sheet") {
    const scale = Math.round((1 - (1 - RECEDE_SHEET_SCALE) * k) * 10000) / 10000;
    root.style.transform = `translate3d(0, calc(${k} * ${RECEDE_SHEET_DROP}), 0) scale(${scale})`;
    root.style.borderRadius = `${RECEDE_SHEET_RADIUS_PX * k}px ${RECEDE_SHEET_RADIUS_PX * k}px 0 0`;
  } else {
    const scale = Math.round((1 - (1 - RECEDE_CARD_SCALE) * k) * 10000) / 10000;
    root.style.transform = `scale(${scale})`;
    root.style.filter = blurAllowed() && k > 0 ? `blur(${RECEDE_CARD_BLUR_PX * k}px)` : "";
  }
}
const recedeTransition = (ms: number, easing: "spring" | "exit") =>
  ["transform", "filter", "border-radius"].map((p) => motionTransition(p, ms, easing)).join(", ");

function recedePage() {
  if (recedeState.owner === recedeKey && !recedeState.closing) return;
  if (!recedeAllowed()) return;
  recedeMode = isCompact.value ? "sheet" : "card";
  const pinned = pinRoot(recedeKey, recedeMode === "sheet" ? "50% 0" : "50% 50%");
  if (!pinned) return;
  if (pinned.fresh) {
    applyRecede(pinned.root, 1, "none");
    void pinned.root.offsetHeight; // commit the rest pose so the recede transitions from it
  }
  applyRecede(pinned.root, 0, recedeTransition(OPEN_MS, "spring"));
}
function restorePage() {
  if (recedeState.owner !== recedeKey) return;
  const root = recedeRoot();
  if (!root) return releaseRoot();
  applyRecede(root, 1, recedeTransition(CLOSE_MS, "exit"));
  releaseRootAfter(CLOSE_MS);
}

// ── Drag down to close (the phone's sheet) ─────────────────────────────────
// From the grabber or the header's empty space, not its buttons. Past a third
// of the sheet or a quick flick it closes; short of that it springs back. The
// page comes forward with it.
const dragY = ref(0);
const dragging = ref(false);
let dragStart = 0;
let dragLast = { y: 0, t: 0 };
let dragVelocity = 0;
function onDragStart(e: PointerEvent) {
  if (!isCompact.value || !shown.value || e.button !== 0) return;
  if ((e.target as HTMLElement).closest("button, a, input, textarea, [role='button']")) return;
  dragging.value = true;
  dragStart = e.clientY;
  dragLast = { y: e.clientY, t: e.timeStamp };
  dragVelocity = 0;
  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
}
function onDragMove(e: PointerEvent) {
  if (!dragging.value) return;
  dragY.value = Math.max(0, e.clientY - dragStart);
  const dt = e.timeStamp - dragLast.t;
  if (dt > 0) dragVelocity = (e.clientY - dragLast.y) / dt;
  dragLast = { y: e.clientY, t: e.timeStamp };
  const root = recedeRoot();
  if (root && recedeState.owner === recedeKey) {
    applyRecede(root, dragY.value / (card.value?.offsetHeight || window.innerHeight), "none");
  }
}
function onDragEnd() {
  if (!dragging.value) return;
  dragging.value = false;
  const height = card.value?.offsetHeight || window.innerHeight;
  if (dragY.value > height / 3 || dragVelocity > 0.6) return close();
  dragY.value = 0;
  const root = recedeRoot();
  if (root && recedeState.owner === recedeKey) applyRecede(root, 0, recedeTransition(OPEN_MS, "spring"));
}
const cardStyle = computed(() => ({
  transformOrigin: origin.value ?? undefined,
  transform: dragY.value ? `translate3d(0, ${dragY.value}px, 0)` : undefined,
  transition: dragging.value ? "none" : undefined,
}));
const scrimStyle = computed(() => ({
  opacity: dragY.value ? Math.max(0, 1 - dragY.value / 400) : undefined,
}));

// Esc closes the panel, when it is pressed in the panel (or with nothing
// focused). Docked, the page is live beside it and its fields keep their own
// Escape; a dialog opened from the panel (Buy credits) closes alone.
const onKey = (e: KeyboardEvent) => {
  if (e.key !== "Escape" || !isOpen.value || tucked.value || escapeClaimed(e)) return;
  const target = e.target;
  if (target instanceof Element && target !== document.body && !card.value?.contains(target)) return;
  e.preventDefault();
  close();
};
onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));
</script>

<template>
  <Teleport to="body">
      <div
        v-if="present"
        class="ai-sheet-layer"
        :class="{
          'ai-sheet-layer--shown': shown,
          'ai-sheet-layer--compact': isCompact && !presentedDocked,
          'ai-sheet-layer--docked': presentedDocked,
        }"
        :style="{ '--assistant-w': INSPECTOR_WIDTH }"
        data-ai-sheet
        :data-ai-docked="presentedDocked ? '' : undefined"
      >
        <!-- The dim over the receding page; a click on it closes. Docked, the
             page stays live: no dim. -->
        <div
          v-if="!presentedDocked"
          class="ai-sheet__scrim dialog-overlay-glass dialog-overlay-glass--dim"
          :style="scrimStyle"
          @click="close"
        />

        <FocusScope as-child :trapped="!presentedDocked" loop @mount-auto-focus="onMountAutoFocus">
          <!-- allow-glass-chrome: the assistant is a sheet over the page -->
          <aside
            ref="card"
            class="ai-sheet lg lg--thick"
            :class="{ 'ai-sheet--dragging': dragging, 'ai-sheet--tucked': tucked }"
            :style="cardStyle"
            :inert="tucked || undefined"
            role="dialog"
            :aria-modal="presentedDocked ? undefined : 'true'"
            aria-label="AI assistant"
            tabindex="-1"
          >
            <!-- The phone's grabber: drag down to close. -->
            <div
              v-if="isCompact"
              class="ai-sheet__grabber"
              aria-hidden="true"
              @pointerdown="onDragStart"
              @pointermove="onDragMove"
              @pointerup="onDragEnd"
              @pointercancel="onDragEnd"
            />
            <!-- Header — inside the card's width, so Done sits by the conversation. -->
            <div
              class="ai-sheet__header flex items-center justify-between px-4 h-14 border-b t-border shrink-0"
              @pointerdown="onDragStart"
              @pointermove="onDragMove"
              @pointerup="onDragEnd"
              @pointercancel="onDragEnd"
            >
              <div class="flex items-center gap-2 min-w-0">
                <!-- allow-raw-button: the shared chrome header circle (.header-pill) -->
                <button
                  v-if="askOn && view !== 'chat'"
                  class="header-pill inline-flex items-center justify-center"
                  title="Back to chat"
                  @click="view = 'chat'"
                >
                  <Icon name="lucide:chevron-left" class="w-4 h-4" />
                </button>
                <span v-if="!isCompact || view === 'chat'" class="t-icon-chip"><Icon name="lucide:sparkles" class="w-4 h-4" /></span>
                <span class="font-semibold truncate t-text">{{ view === 'actions' ? 'Review' : view === 'list' ? 'History' : 'Assistant' }}</span>
              </div>
              <div class="flex shrink-0 items-center gap-1.5">
                <!-- A phone has room for one control beside Done: the rest is in its menu. -->
                <DropdownMenu v-if="phoneMenu">
                  <DropdownMenuTrigger as-child>
                    <!-- allow-raw-button: the shared chrome header circle (.header-pill) -->
                    <button type="button" class="header-pill inline-flex items-center justify-center" aria-label="Assistant options" data-ai-menu>
                      <Icon name="lucide:ellipsis" class="w-4 h-4" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <!-- Over the sheet's own layer (z 60). -->
                  <AppDropdownMenuContent align="end" class="z-[70] min-w-60">
                    <DropdownMenuItem class="min-h-[44px] gap-2" @select="newChat">
                      <Icon name="lucide:plus" class="size-4 text-muted-foreground" /> New chat
                    </DropdownMenuItem>
                    <DropdownMenuItem class="min-h-[44px] gap-2" @select="view = 'list'">
                      <Icon name="lucide:history" class="size-4 text-muted-foreground" /> Past chats
                    </DropdownMenuItem>
                    <DropdownMenuItem v-if="reviewOn" class="min-h-[44px] gap-2" @select="openActions()">
                      <Icon name="lucide:list-checks" class="size-4 text-muted-foreground" /> Waiting for review
                      <span v-if="aiActions.pendingCount.value > 0" class="ml-auto tabular-nums t-text-muted">{{ aiActions.pendingCount.value }}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem v-if="view === 'chat' && summary?.aiConfigured" class="min-h-[44px] gap-2" @select="showSources = !showSources">
                      <Icon name="lucide:eye" class="size-4 text-muted-foreground" /> {{ showSources ? "Hide what it can see" : "What it can see" }}
                    </DropdownMenuItem>
                    <DropdownMenuItem v-if="summary?.aiConfigured" class="min-h-[44px] gap-2" @select="showBuy = true">
                      <Icon name="lucide:sparkles" class="size-4 text-muted-foreground" /> Credits
                      <span class="ml-auto tabular-nums" :class="summary.lowBalance ? 'text-amber-600' : 't-text-muted'">{{ formatCredits(summary.balanceCredits) }}</span>
                    </DropdownMenuItem>
                  </AppDropdownMenuContent>
                </DropdownMenu>
                <template v-if="!phoneMenu">
                <!-- Wallet meter -->
                <!-- allow-raw-button: a credit balance chip, already a capsule -->
                <button
                  v-if="summary && summary.aiConfigured"
                  type="button"
                  class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors"
                  :class="summary.lowBalance ? 'text-amber-700 bg-amber-50 hover:bg-amber-100' : 't-bg-subtle t-text-secondary hover:t-bg'"
                  :title="`${formatCredits(summary.balanceCredits)} AI credits`"
                  @click="showBuy = true"
                >
                  <Icon name="i-lucide-sparkles" class="w-3.5 h-3.5" />
                  {{ formatCredits(summary.balanceCredits) }}
                </button>
                <!-- allow-raw-button: the shared chrome header circle (.header-pill) -->
                <button v-if="askOn" class="header-pill inline-flex items-center justify-center" title="New chat" @click="newChat">
                  <Icon name="lucide:plus" class="w-4 h-4" />
                </button>
                <!-- allow-raw-button: the shared chrome header circle (.header-pill) -->
                <button
                  v-if="reviewOn"
                  class="header-pill relative inline-flex items-center justify-center"
                  title="Review AI actions"
                  @click="view === 'actions' ? (view = 'chat') : openActions()"
                >
                  <Icon name="lucide:list-checks" class="w-4 h-4" />
                  <span
                    v-if="aiActions.pendingCount.value > 0"
                    class="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-bold flex items-center justify-center"
                  >
                    {{ aiActions.pendingCount.value > 9 ? "9+" : aiActions.pendingCount.value }}
                  </span>
                </button>
                <!-- allow-raw-button: the shared chrome header circle (.header-pill) -->
                <button v-if="askOn" class="header-pill inline-flex items-center justify-center" title="History" @click="view = view === 'list' ? 'chat' : 'list'">
                  <Icon name="lucide:history" class="w-4 h-4" />
                </button>
                </template>
                <!-- Dock to the right-hand column, or float again (from 1280px,
                     where the column exists). Remembered per person. -->
                <!-- allow-raw-button: the shared chrome header circle (.header-pill) -->
                <button
                  v-if="dockWidth"
                  type="button"
                  class="header-pill inline-flex items-center justify-center"
                  :title="docked ? 'Float over the page' : 'Dock to the side'"
                  :aria-label="docked ? 'Float over the page' : 'Dock to the side'"
                  :aria-pressed="docked"
                  data-ai-dock
                  @click="toggleDock"
                >
                  <Icon :name="docked ? 'lucide:app-window' : 'lucide:panel-right'" class="w-4 h-4" />
                </button>
                <!-- iOS's sheet convention: a labelled Done, not a bare ✕. -->
                <AppButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  class="ml-1 px-4"
                  title="Close (Esc)"
                  aria-keyshortcuts="Escape"
                  data-ai-done
                  @click="close"
                >
                  Done
                </AppButton>
              </div>
            </div>

            <!-- What the assistant can see — grounding sources + focus, togglable. -->
            <div class="w-full max-w-3xl mx-auto">
              <AiAwarenessChip v-if="summary && summary.aiConfigured && view === 'chat' && (!isCompact || showSources)" :start-open="isCompact" />
            </div>

            <!-- Body — cross-fades between the configured states (chat ↔ history). -->
            <Transition name="ai-view" mode="out-in">
            <!-- Not configured -->
            <div
              v-if="summary && !summary.aiConfigured"
              key="unconfigured"
              class="flex-1 flex flex-col items-center justify-center gap-2 p-8 text-center"
            >
              <Icon name="lucide:sparkles" class="w-8 h-8 t-text-muted" />
              <p class="t-text font-medium">The assistant isn't configured yet</p>
              <p class="text-sm t-text-muted">An AI key needs to be set up for this environment.</p>
            </div>

            <!-- Conversation list -->
            <div v-else-if="view === 'list'" key="list" class="flex-1 min-h-0 overflow-y-auto p-3 space-y-1">
              <!-- allow-shape: the new-conversation row at the head of the list -->
              <!-- allow-raw-button: the new-conversation row at the head of the list -->
              <button
                class="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-sm t-text hover:t-bg-subtle"
                @click="newChat"
              >
                <span class="t-icon-chip"><Icon name="lucide:plus" class="w-4 h-4" /></span>
                New conversation
              </button>
              <div v-if="!chat.conversations.value.length" class="px-3 py-6 text-center text-sm t-text-muted">
                No past conversations yet.
              </div>
              <!-- allow-shape: a conversation row -->
              <!-- allow-raw-button: a conversation row -->
              <button
                v-for="c in chat.conversations.value"
                :key="c.id"
                class="w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:t-bg-subtle"
                :class="c.id === chat.conversationId.value ? 't-bg-subtle' : ''"
                @click="openConversation(c.id)"
              >
                <span class="truncate text-sm t-text">{{ c.title || "Untitled" }}</span>
                <span class="shrink-0 text-xs t-text-muted">{{ fmtDate(c.date_updated) }}</span>
              </button>
            </div>

            <!-- Review queue — actions the assistant has queued for a human OK. -->
            <div v-else-if="view === 'actions'" key="actions" class="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 w-full max-w-3xl mx-auto">
              <p v-if="hereOnly && recordLabel" class="px-1 text-sm t-text-muted" data-review-here>About <span class="font-medium t-text">{{ recordLabel }}</span></p>

              <div v-if="actionsLoading" class="flex items-center justify-center py-8 t-text-muted">
                <Icon name="lucide:loader-circle" class="w-5 h-5 animate-spin" />
              </div>
              <div v-else-if="!aiActions.actions.value.length" class="text-center py-10 px-6">
                <span class="t-icon-chip !w-11 !h-11 mx-auto mb-2"><Icon name="lucide:list-checks" class="w-5 h-5" /></span>
                <p class="t-text font-medium">Nothing to review</p>
                <p class="text-sm t-text-muted">Ask the assistant to do something — draft an email, open a request, add a task — and it'll appear here for you to review before it runs.</p>
              </div>
              <template v-else>
                <AiWaitingList
                  :actions="aiActions"
                  :scope="waitingScope"
                  :here-only="hereOnly"
                  @batch-approved="(ids) => (quietIds = [...quietIds, ...ids])"
                  @line-shown="(id) => (shownLineId = id)"
                  @follow="onFollow"
                />
                <AppButton
                  v-if="hereOnly && elsewhereCount"
                  type="button"
                  variant="ghost"
                  class="w-full"
                  data-review-all
                  @click="hereOnly = false"
                >
                  {{ elsewhereCount }} more waiting elsewhere
                </AppButton>
                <div v-if="history.length" class="space-y-2">
                  <AppButton type="button" size="sm" variant="ghost" :aria-expanded="showHistory" data-review-history @click="showHistory = !showHistory">
                    History ({{ history.length }})
                    <Icon :name="showHistory ? 'lucide:chevron-up' : 'lucide:chevron-down'" class="w-4 h-4" aria-hidden="true" />
                  </AppButton>
                  <template v-if="showHistory">
                  <AiActionCard
                    v-for="a in history"
                    :key="a.id"
                    :action="a"
                    :busy="aiActions.isBusy(a.id)"
                    :siblings="aiActions.actions.value"
                    :quiet="quietIds.includes(a.id) || shownLineId === a.id"
                    can-ask
                    @approve="(id) => attempt(aiActions.approve(id))"
                    @reject="(id) => attempt(aiActions.reject(id))"
                    @undo="(id) => attempt(aiActions.undo(id))"
                    @edit="(id, payload) => attempt(aiActions.edit(id, payload))"
                    @follow="onFollow"
                  />
                  </template>
                </div>
              </template>
              <!-- A setting, so it comes after the work, and not on one page's cards. -->
              <AiTrustDial v-if="!hereOnly" :org-id="orgId" :can-edit="isAdminOfCurrentDomain" />
            </div>

            <!-- Chat thread -->
            <div v-else key="chat" class="flex-1 min-h-0 flex flex-col">
              <div ref="scroller" class="flex-1 min-h-0 overflow-y-auto p-4">
                <!-- Empty state (fades out as the first message arrives) -->
                <Transition name="ai-fade">
                <div v-if="!chat.messages.value.length" key="empty" class="h-full flex flex-col items-center justify-center text-center gap-4">
                  <span class="t-icon-chip !w-12 !h-12"><Icon name="lucide:sparkles" class="w-6 h-6" /></span>
                  <div>
                    <p class="t-text font-medium t-heading" data-ai-empty>{{ recordLabel ? `Ask about ${recordLabel}` : "How can I help?" }}</p>
                    <p v-if="!recordLabel" class="text-sm t-text-muted">Ask about your association — announcements, documents, rules, meetings — or have me draft something.</p>
                  </div>
                  <div class="flex flex-col gap-2 w-full max-w-sm">
                    <!-- allow-raw-button: a suggested prompt chip, already a capsule -->
                    <div v-for="s in suggestions" :key="s.id" class="flex items-center justify-center gap-1.5">
                      <button
                        class="glass-btn-soft min-h-[44px] rounded-full px-4 py-2 text-sm t-text sm:min-h-0 sm:py-1.5"
                        data-assistant-prompt
                        @click="pickSuggestion(s)"
                      >
                        {{ s.text }}
                      </button>
                      <!-- Only a chip that asks the model spends; a page, a fact or a search is free. -->
                      <AiSpendMark v-if="promptSpends(s, 'assistant')" />
                    </div>
                  </div>
                </div>
                </Transition>

                <!-- Messages (each rises in) -->
                <TransitionGroup tag="div" name="ai-msg" class="space-y-4 max-w-3xl mx-auto">
                <div
                  v-for="(m, i) in chat.messages.value"
                  :key="i"
                  class="flex"
                  :class="m.role === 'user' ? 'justify-end' : 'justify-start'"
                >
                  <div
                    class="relative max-w-[85%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words"
                    :class="m.role === 'user'
                      ? 'bg-[var(--theme-accent-primary)] text-white'
                      : 't-bg-subtle t-text'"
                  >
                    <!-- Got it, here it comes: the reply's first words have arrived
                         (useAiChat holds them one beat after this lands). Decoration. -->
                    <span v-if="m.role === 'user' && m.received" class="ai-received lg" aria-hidden="true" data-ai-received>👍</span>
                    <template v-if="m.content">
                      <!-- User text stays plain. Assistant text is read into paragraphs,
                           lists, bold and [Title §section] citation chips
                           (core/shared/ai/reply-format.ts) and every part is drawn as
                           text, never as HTML. -->
                      <div v-if="m.role === 'assistant'" class="ai-reply space-y-2" data-ai-reply>
                        <template v-for="(block, bi) in replyBlocks(m.content)" :key="bi">
                          <p v-if="block.type === 'p'">
                            <template v-for="(seg, si) in block.parts" :key="si">
                              <strong v-if="seg.type === 'bold'" class="font-semibold">{{ seg.value }}</strong>
                              <em v-else-if="seg.type === 'em'">{{ seg.value }}</em>
                              <span
                                v-else-if="seg.type === 'cite'"
                                class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 mx-0.5 text-[11px] font-medium align-baseline t-bg-accent/15 t-text-accent"
                                :title="`Source: ${seg.value}`"
                              >
                                <Icon name="lucide:file-text" class="w-3 h-3 shrink-0" />{{ seg.value }}
                              </span>
                              <template v-else>{{ seg.value }}</template>
                            </template>
                          </p>
                          <component
                            :is="block.type"
                            v-else
                            :start="block.type === 'ol' && block.start !== 1 ? block.start : undefined"
                            class="space-y-1 pl-5 whitespace-normal"
                            :class="block.type === 'ol' ? 'list-decimal' : 'list-disc'"
                          >
                            <li v-for="(item, ii) in block.items" :key="ii">
                              <template v-for="(seg, si) in item" :key="si">
                                <strong v-if="seg.type === 'bold'" class="font-semibold">{{ seg.value }}</strong>
                                <em v-else-if="seg.type === 'em'">{{ seg.value }}</em>
                                <span
                                  v-else-if="seg.type === 'cite'"
                                  class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 mx-0.5 text-[11px] font-medium align-baseline t-bg-accent/15 t-text-accent"
                                  :title="`Source: ${seg.value}`"
                                >
                                  <Icon name="lucide:file-text" class="w-3 h-3 shrink-0" />{{ seg.value }}
                                </span>
                                <template v-else>{{ seg.value }}</template>
                              </template>
                            </li>
                          </component>
                        </template>
                      </div>
                      <template v-else>{{ m.content }}</template>
                    </template>
                    <span v-else-if="m.pending" class="inline-flex gap-1 items-center t-text-muted">
                      <span class="spinner-ios !w-4 !h-4" />
                    </span>
                    <!-- Answered from the records with no model call (plan §2.14):
                         labelled as such, never dressed as model prose. -->
                    <!-- Read this reply aloud: the device's own voice, no model, no credits. -->
                    <div v-if="speech.supported.value && m.role === 'assistant' && m.content && !m.pending" class="-mb-2 -ml-3 -mt-1 whitespace-normal md:-mb-1 md:-mt-0 md:-ml-2">
                      <AppButton
                        type="button"
                        size="icon"
                        variant="ghost"
                        class="size-11 rounded-full md:size-8"
                        :aria-label="speech.speakingKey.value === replyKey(i) ? 'Stop reading this reply' : 'Read this reply aloud'"
                        :aria-pressed="speech.speakingKey.value === replyKey(i)"
                        data-speak-reply
                        @click="toggleReply(m.content, i)"
                      >
                        <Icon :name="speech.speakingKey.value === replyKey(i) ? 'lucide:square' : 'lucide:volume-2'" class="w-4 h-4" aria-hidden="true" />
                      </AppButton>
                    </div>
                    <!-- What it remembered or forgot in this reply, each with Undo. -->
                    <AiMemoryReceipt
                      v-for="r in m.memories ?? []"
                      :key="`${r.op}:${r.id}`"
                      :receipt="r"
                      :org-id="orgId"
                    />
                    <div
                      v-if="m.role === 'assistant' && m.source === 'records' && !m.pending"
                      class="mt-2 pt-2 border-t t-border space-y-1.5 whitespace-normal"
                      data-records-answer
                    >
                      <p class="text-xs t-text-muted">
                        <AiFreeMark />
                      </p>
                      <ul v-if="m.citations?.length" class="space-y-0.5">
                        <li v-for="(c, ci) in m.citations" :key="ci">
                          <NuxtLink
                            :to="buildOrgPath(c.to)"
                            class="text-xs t-text-secondary hover:t-text inline-flex items-center gap-1.5"
                            @click="close"
                          >
                            <Icon name="lucide:link" class="w-3 h-3 shrink-0" />
                            <span class="font-medium">{{ c.title }}</span>
                            <span v-if="c.label !== c.title" class="t-text-muted">{{ c.label }}</span>
                          </NuxtLink>
                        </li>
                      </ul>
                      <div v-if="!m.offline" class="flex items-center gap-1.5">
                        <!-- allow-raw-button: a text link under a records answer -->
                        <button
                          type="button"
                          class="text-xs underline t-text-muted hover:t-text disabled:opacity-50"
                          :disabled="chat.isStreaming.value"
                          @click="askAnyway(i)"
                        >
                          Ask the assistant anyway
                        </button>
                        <AiSpendMark />
                      </div>
                    </div>
                  </div>
                </div>
                </TransitionGroup>
              </div>

              <!-- Composer -->
              <div class="border-t t-border p-3 pb-4 shrink-0 space-y-2 w-full max-w-3xl mx-auto">
                <!-- The month's allowance: one notice at 80%, once a month. -->
                <div v-if="monthNotice" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs t-text-secondary" role="status" data-ai-month-notice>
                  <span class="min-w-0 flex-1">{{ monthNotice }}</span>
                  <AppButton type="button" size="sm" variant="outline" @click="showBuy = true">Buy credits</AppButton>
                  <AppButton type="button" size="sm" variant="ghost" @click="monthNotice = null">Dismiss</AppButton>
                </div>
                <!-- A long conversation costs more per reply: said once, never a block. -->
                <div v-if="showLong" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs t-text-secondary" role="status" data-ai-long-notice>
                  <span class="min-w-0 flex-1">{{ LONG_CONVERSATION_TEXT }} {{ START_FRESH_TEXT }}</span>
                  <AppButton type="button" size="sm" variant="outline" @click="startFresh">Start fresh</AppButton>
                  <AppButton type="button" size="sm" variant="ghost" @click="shownLong = null">Keep going</AppButton>
                </div>
                <!-- What "Start fresh" brought along, until the first message goes. -->
                <div v-if="carried && !chat.conversationId.value" class="flex items-center gap-2 text-xs t-text-secondary" data-ai-carried>
                  <Icon name="lucide:corner-down-right" class="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span class="min-w-0 flex-1">Brought over from the last chat: {{ carried.label }}.</span>
                  <AppButton type="button" size="sm" variant="ghost" @click="dropNote">Leave out</AppButton>
                </div>
                <div class="flex items-center gap-1 rounded-full t-bg-subtle p-1 w-fit">
                  <!-- allow-raw-button: a model tier switch segment -->
                  <button
                    v-for="t in TIERS"
                    :key="t.value"
                    type="button"
                    class="px-3 py-1 text-xs rounded-full transition-colors"
                    :class="chat.tier.value === t.value ? 'glass-active-thumb t-text' : 't-text-secondary hover:t-text'"
                    :title="t.hint"
                    @click="chat.tier.value = t.value"
                  >
                    {{ t.label }}
                  </button>
                </div>
                <div class="flex items-end gap-2">
                  <AppTextarea
                    v-model="input"
                    placeholder="Ask the assistant…"
                    rows="1"
                    class="resize-none max-h-32 glass-field"
                    :disabled="chat.isStreaming.value"
                    @keydown.enter.exact.prevent="onSend"
                  />
                  <!-- Dictate: absent, not disabled, where the browser has no speech recognition. -->
                  <AppButton
                    v-if="dictation.supported.value"
                    type="button"
                    size="icon"
                    variant="ghost"
                    class="size-11 rounded-full shrink-0 md:size-9"
                    :aria-label="dictation.listening.value ? 'Stop dictating' : 'Dictate your question'"
                    :aria-pressed="dictation.listening.value"
                    :disabled="chat.isStreaming.value"
                    data-dictate
                    @click="toggleDictation"
                  >
                    <Icon :name="dictation.listening.value ? 'lucide:square' : 'lucide:mic'" class="w-4 h-4" :class="{ 'text-red-600 animate-pulse': dictation.listening.value }" aria-hidden="true" />
                  </AppButton>
                  <div class="mb-3 shrink-0"><AiSpendMark /></div>
                  <AppButton
                    type="button"
                    size="icon"
                    class="rounded-full shrink-0"
                    aria-label="Send"
                    :disabled="chat.isStreaming.value || !input.trim()"
                    @click="onSend"
                  >
                    <Icon
                      :name="chat.isStreaming.value ? 'lucide:loader-circle' : 'lucide:arrow-up'"
                      class="w-4 h-4"
                      :class="{ 'animate-spin': chat.isStreaming.value }"
                    />
                  </AppButton>
                </div>
                <div role="status" class="empty:hidden text-xs t-text-secondary" data-dictation-status>
                  <p v-if="dictation.listening.value">
                    Listening… <span v-if="dictation.interim.value" class="t-text">{{ dictation.interim.value }}</span>
                    <span class="t-text-muted">Dictation uses your browser's speech recognition. It fills the box and never sends.</span>
                  </p>
                  <p v-else-if="dictationNote">{{ dictationNote }}</p>
                </div>
                <p class="text-[11px] t-text-muted text-center">
                  The assistant can be wrong. Review drafts before sending. It proposes actions, and you approve them.
                </p>
              </div>
            </div>
            </Transition>

            <!-- Buy-credits dialog -->
            <Dialog v-model:open="showBuy">
              <AppDialogContent class="sm:max-w-md">
                <DialogHeader>
                  <DialogTitle>Buy AI credits</DialogTitle>
                  <DialogDescription>
                    {{ summary ? formatCredits(summary.balanceCredits) : 0 }} credits remaining. Purchased credits never expire.
                  </DialogDescription>
                </DialogHeader>
                <div>
                  <div
                    v-for="pack in summary?.packs || []"
                    :key="pack.id"
                    class="flex items-center justify-between border-b t-border py-3 last:border-b-0"
                  >
                    <div>
                      <div class="font-medium t-text">{{ pack.label }}</div>
                      <div class="text-xs t-text-muted">{{ formatCredits(pack.credits) }} credits</div>
                    </div>
                    <AppButton type="button" size="sm" :saving="buying.is(pack.id)" saving-label="Opening…" :disabled="buying.active.value" @click="purchase(pack.id)">
                      ${{ pack.priceUsd }}
                    </AppButton>
                  </div>
                </div>
              </AppDialogContent>
            </Dialog>
          </aside>
        </FocusScope>
      </div>
  </Teleport>
</template>

<style scoped>
/* ── The sheet ──────────────────────────────────────────────────────────────
   Layer: fixed over everything, the card centred in it. Closed pose by
   default; `--shown` is the open pose. Each rule carries the transition used
   on the way INTO its state: open on the spring over --motion-panel, close on
   the exit curve over --motion-base. */
.ai-sheet-layer {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: 1rem;
}
.ai-sheet__scrim {
  position: absolute;
  inset: 0;
  opacity: 0;
  transition: opacity var(--motion-base, 240ms) var(--ease-exit);
}
.ai-sheet-layer--shown .ai-sheet__scrim {
  opacity: 1;
  transition: opacity var(--motion-panel, 460ms) var(--spring);
}
.ai-sheet {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(760px, 100%);
  height: min(86vh, 880px);
  border-radius: 1.75rem;
  overflow: hidden;
  outline: none;
  opacity: 0;
  transform: scale(0.86);
  transition:
    opacity var(--motion-base, 240ms) var(--ease-exit),
    transform var(--motion-base, 240ms) var(--ease-exit);
}
.ai-sheet-layer--shown .ai-sheet {
  opacity: 1;
  transform: none;
  transition:
    opacity var(--motion-base, 240ms) ease,
    transform var(--motion-panel, 460ms) var(--spring);
}
/* iOS's continuous corner, as `.ios-card` draws it (that class is for cards
   inside a surface; this is the surface). */
@supports (corner-shape: superellipse(1.5)) {
  .ai-sheet {
    corner-shape: superellipse(1.5);
  }
}
/* Phone: a full-height bottom sheet under a sliver of the receded page. */
.ai-sheet-layer--compact {
  place-items: end stretch;
  padding: calc(var(--safe-top, 0px) + 0.75rem) 0 0;
}
.ai-sheet-layer--compact .ai-sheet {
  width: 100%;
  height: 100%;
  border-radius: 1.25rem 1.25rem 0 0;
  opacity: 1;
  transform: translate3d(0, 100%, 0);
  padding-bottom: var(--safe-bottom, 0px);
}
.ai-sheet-layer--compact.ai-sheet-layer--shown .ai-sheet {
  transform: none;
}
.ai-sheet--dragging {
  transition: none !important;
}
/* Docked: the right-hand column, full height, over the inspector's column
   (z 61 > the stack's 60). The layer lets the live page through. It slides in
   from the right edge on the spring, as the inspector does, and out on the exit
   curve; tucked behind a record, it is out. */
.ai-sheet-layer--docked {
  z-index: 61;
  padding: 0;
  place-items: stretch end;
  pointer-events: none;
}
.ai-sheet-layer--docked .ai-sheet {
  pointer-events: auto;
  width: var(--assistant-w);
  height: 100%;
  border-radius: 0;
  opacity: 1;
  transform: translate3d(calc(100% + 24px), 0, 0);
  padding-right: var(--safe-right, 0px);
  transition: transform var(--motion-base, 240ms) var(--ease-exit);
}
.ai-sheet-layer--docked.ai-sheet-layer--shown .ai-sheet {
  transform: none;
  transition: transform 400ms var(--spring);
}
.ai-sheet-layer--docked.ai-sheet-layer--shown .ai-sheet--tucked {
  transform: translate3d(calc(100% + 24px), 0, 0);
  transition: transform var(--motion-base, 240ms) var(--ease-exit);
}
.ai-sheet__grabber {
  flex: none;
  height: 1.25rem;
  display: grid;
  place-items: center;
  touch-action: none;
  cursor: grab;
}
.ai-sheet__grabber::before {
  content: "";
  width: 2.25rem;
  height: 0.3125rem;
  border-radius: 999px;
  background: var(--theme-text-tertiary);
  opacity: 0.5;
}
.ai-sheet-layer--compact .ai-sheet__header {
  touch-action: none;
}
@media (prefers-reduced-motion: reduce) {
  .ai-sheet,
  .ai-sheet-layer--shown .ai-sheet,
  .ai-sheet-layer--compact .ai-sheet {
    transform: none;
    transition: opacity var(--motion-fade, 150ms) ease;
  }
  .ai-sheet-layer--compact .ai-sheet {
    opacity: 0;
  }
  .ai-sheet-layer--compact.ai-sheet-layer--shown .ai-sheet {
    opacity: 1;
  }
  .ai-sheet-layer--docked .ai-sheet,
  .ai-sheet-layer--docked.ai-sheet-layer--shown .ai-sheet,
  .ai-sheet-layer--docked.ai-sheet-layer--shown .ai-sheet--tucked {
    transform: none;
    opacity: 0;
    transition: opacity var(--motion-fade, 150ms) ease;
  }
  .ai-sheet-layer--docked.ai-sheet-layer--shown .ai-sheet:not(.ai-sheet--tucked) {
    opacity: 1;
  }
}

/* The 👍 tapback: a small glass circle over the bubble's bottom corner,
   springing in. It stays on the message afterwards. */
.ai-received {
  position: absolute;
  left: -0.625rem;
  bottom: -0.625rem;
  display: grid;
  place-items: center;
  width: 1.625rem;
  height: 1.625rem;
  border-radius: 999px;
  font-size: 0.8125rem;
  line-height: 1;
  white-space: normal;
  animation: ai-received-in var(--motion-panel, 460ms) var(--spring-bounce);
  pointer-events: none;
}
@keyframes ai-received-in {
  from {
    opacity: 0;
    transform: scale(0.6);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .ai-received {
    animation: none;
  }
}

/* Cross-fade + gentle vertical drift between the panel's body states
   (chat ↔ history ↔ unconfigured). mode="out-in" so one settles before the
   next arrives. Honors reduced-motion. */
.ai-view-enter-active,
.ai-view-leave-active {
  transition: opacity 160ms ease, transform 200ms var(--spring);
}
.ai-view-enter-from {
  opacity: 0;
  transform: translateY(6px);
}
.ai-view-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
@media (prefers-reduced-motion: reduce) {
  .ai-view-enter-active,
  .ai-view-leave-active {
    transition: opacity 120ms ease;
  }
  .ai-view-enter-from,
  .ai-view-leave-to {
    transform: none;
  }
}

/* Empty state fades as the first message lands. */
.ai-fade-enter-active,
.ai-fade-leave-active {
  transition: opacity 180ms ease;
}
.ai-fade-enter-from,
.ai-fade-leave-to {
  opacity: 0;
}

/* Each chat turn rises + fades in; neighbors slide via `move`. */
.ai-msg-enter-active {
  transition: opacity 240ms ease, transform 260ms var(--spring);
}
.ai-msg-move {
  transition: transform 260ms var(--spring);
}
.ai-msg-enter-from {
  opacity: 0;
  transform: translateY(8px);
}
@media (prefers-reduced-motion: reduce) {
  .ai-fade-enter-active,
  .ai-fade-leave-active,
  .ai-msg-enter-active,
  .ai-msg-move {
    transition: opacity 120ms ease;
  }
  .ai-msg-enter-from {
    transform: none;
  }
}
</style>
