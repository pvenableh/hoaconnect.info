<!--
  Help label these rows — Past Years' one list of what to answer
  (docs/spec-past-years-answer-list.md): each payee, amount, assessment, the
  transfers and the accounts that are not here, once, the most money first. The
  list keeps the order, which item is open and where focus goes; the worksheet
  does the writing and the asking. On a phone it is one line that opens the card
  (`collapsed`, spec §10); the card is only hidden, so nothing in it is lost.
-->
<script setup lang="ts">
import { onBeforeUnmount } from "vue";
import { money } from "~/components/Bank/bank";
import type { Question, RateDraft } from "#core/shared/bank/past-questions";
import { SAY_MAX_CHARS, type SaidAnswer } from "#core/shared/bank/past-say";
import { namesOf, type SayResult, type YearAnswer } from "./past-years";
import {
  answerList, inOrder, leaveOutGroups, partsOf, rowsWord, sayItems, suggestionText, transfersWord,
  type AnswerItem, type Part,
} from "./answer-list";
import type { Written } from "./use-answer-writes";

const props = defineProps<{
  year: YearAnswer;
  orgId: string;
  /** Items put away for this visit. */
  putAway: ReadonlySet<string>;
  phone?: boolean;
  /** The right-hand panel, which scrolls by itself. */
  side?: boolean;
  saving?: boolean;
  serverError?: string;
  /** May add an account. */
  canAddAccount?: boolean;
  /** One line, how many are left, with Open: the phone's card (spec §10). */
  collapsed?: boolean;
  /** "Owners already see …" for these rows, or null. */
  once: (rowIds: string[]) => string | null;
  label: (parts: Part[]) => Promise<Written>;
  confirmPairs: (pairIds: string[]) => Promise<Written>;
  leaveOut: (groups: Array<{ rowIds: string[]; note: string }>) => Promise<Written>;
  /** Reads a sentence against these questions; left out when the assistant is not on for this person. */
  say?: (sentence: string, questions: Array<{ kind: Question["kind"]; rowIds: string[] }>) => Promise<SayResult>;
}>();
const emit = defineEmits<{
  "put-away": [key: string];
  "bring-back": [];
  rate: [draft: RateDraft];
  /** A payee's rows in the list. */
  see: [groupId: string];
  /** Only these rows, under a chip saying whose. */
  "see-only": [rowIds: string[], text: string];
  /** The rows just labelled. */
  "see-answered": [rowIds: string[]];
  explain: [];
  "add-account": [last4: string];
  "vendor-added": [vendor: { id: string; name: string }];
  "loan-added": [];
}>();

const FIRST = 10;
const built = computed(() => answerList(props.year, props.putAway));
const names = computed(() => namesOf(props.year));
const byId = computed(() => new Map(props.year.rows.map((r) => [r.id, r])));

/** Places are given once; new items go last, by money. */
const order = ref<string[]>([]);
watch(() => built.value.items.map((i) => i.id).join("\n"), () => {
  const known = new Set(order.value);
  order.value = [...order.value, ...inOrder(built.value.items.filter((i) => !known.has(i.id)), []).map((i) => i.id)];
}, { immediate: true });
const ordered = computed(() => inOrder(built.value.items, order.value));
const every = ref(false);
const shown = computed(() => (every.value ? ordered.value : ordered.value.slice(0, FIRST)));
const count = computed(() => ordered.value.length);

// ── The phone's one line ──

const opened = ref(false);
const lineButton = ref<HTMLElement | null>(null);
/** What the line says; empty when the card has nothing to say, and no line shows. */
const line = computed(() => {
  const n = (x: number) => x.toLocaleString("en-US");
  const { away, nameless, waiting } = built.value;
  if (count.value) return `${n(count.value)} to answer`;
  if (done.value) return `Labelled ${rowsWord(done.value.ids.length)}`;
  if (away) return `${n(away)} put away for now`;
  if (nameless) return nameless === 1 ? "1 row has no name from the bank" : `${n(nameless)} rows have no name from the bank`;
  const pairs = waiting.reduce((sum, w) => sum + w.count, 0);
  return pairs ? `${transfersWord(pairs)} ${pairs === 1 ? "is" : "are"} waiting for a statement` : "";
});
const silent = computed(() => !!props.collapsed && !opened.value && !line.value);
/** Open goes into the card; Close comes back to the line. */
async function toggleCard() {
  opened.value = !opened.value;
  const into = opened.value;
  await nextTick();
  (into ? heading.value : lineButton.value)?.focus();
}
/** Put away for the rows to be seen. True when it was open. */
function close() {
  const was = !!props.collapsed && opened.value;
  opened.value = false;
  return was;
}
defineExpose({ count, close });

// ── Which is open ──

const openId = ref<string | null>(null);
const openItem = computed(() => ordered.value.find((i) => i.id === openId.value) ?? null);
const answers = (i: AnswerItem) => i.kind !== "transfers" && !i.ready && !(i.bank && props.phone);
// From 1200 px the first is open, when it needs an answer.
const top = ordered.value[0];
if (props.side && !props.phone && top && answers(top)) openId.value = top.id;
const toggle = (id: string) => (openId.value = openId.value === id ? null : id);

// ── Where focus goes ──

const root = ref<HTMLElement | null>(null);
const heading = ref<HTMLElement | null>(null);
const itemEl = (id: string) => root.value?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`);
const focusHead = (id: string) => itemEl(id)?.querySelector<HTMLElement>("h3")?.focus();
const focusButton = (id: string) => itemEl(id)?.querySelector<HTMLElement>("button")?.focus();

/** After an answer or a put away: what is left of it, else the next one, else the one above. */
async function after(id: string, at: number, wasOpen: boolean) {
  await nextTick();
  if (ordered.value.some((i) => i.id === id)) {
    openId.value = id;
    await nextTick();
    return focusHead(id);
  }
  if (openId.value === id) openId.value = null;
  const next = shown.value[Math.min(at, shown.value.length - 1)];
  if (!next) return heading.value?.focus();
  if (wasOpen && answers(next)) openId.value = next.id;
  await nextTick();
  if (openId.value === next.id) focusHead(next.id);
  else focusButton(next.id);
}

// ── Writing ──

/** Whose button was pressed. */
const pressed = ref("");
/**
 * An answered item leaves the list and the next one's Confirm takes its place,
 * so Confirm takes no press while saving and for a moment after (F33). Not
 * `disabled`: the next button still takes the focus.
 */
const PAUSE_MS = 800;
const resting = ref(false);
let restTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(restTimer));
function rest() {
  clearTimeout(restTimer);
  resting.value = true;
  restTimer = setTimeout(() => (resting.value = false), PAUSE_MS);
}

/** The rows the last answer labelled, and whether owners see any of them. */
const done = ref<{ ids: string[]; shared: boolean } | null>(null);

/** One write from the card. The page does not move when the card changes height. */
async function write(id: string, rowIds: readonly string[], run: () => Promise<Written>, pause = true): Promise<Written | null> {
  // Confirm and Label rest for a moment after a write; Leave It Out only waits for a save.
  if (props.saving || (pause && resting.value)) return null;
  const at = shown.value.findIndex((i) => i.id === id);
  const wasOpen = openId.value === id;
  // Asked before the write: a row labelled in a shared month is read only after it.
  const shared = !!props.once([...rowIds]);
  const where = () => root.value?.getBoundingClientRect().top ?? 0;
  const was = where();
  pressed.value = id;
  clearTimeout(restTimer);
  resting.value = true;
  const took = await run();
  // A refused answer keeps its item where it is, so there is nothing to wait for.
  if (took.all) rest();
  else resting.value = false;
  if (took.ids.length) {
    done.value = { ids: took.ids, shared };
    sentence.value = sayNote.value = "";
    said.value = null;
    if (id !== "all") await after(id, at, wasOpen);
  }
  await nextTick();
  const moved = props.side ? 0 : where() - was;
  if (moved) window.scrollBy({ top: moved, behavior: "instant" });
  return took;
}

const labelItem = (item: AnswerItem) => async (parts: Part[]) => {
  const rowIds = parts.flatMap((p) => ("rows" in p ? p.rows.map((r) => r.rowId) : p.rowIds));
  return (await write(item.id, rowIds, () => props.label(parts)))?.all ?? false;
};
function confirm(item: AnswerItem) {
  if (item.kind === "transfers") void write(item.id, item.rowIds, () => props.confirmPairs(item.pairs!.map((p) => p.id)));
  else void write(item.id, item.rowIds, () => props.label(partsOf(item, props.year)));
}
const leave = (item: AnswerItem) => void write(item.id, item.rowIds, () => props.leaveOut(leaveOutGroups(item.unknown!)), false);

function setAside(item: AnswerItem) {
  const at = shown.value.findIndex((i) => i.id === item.id);
  const wasOpen = openId.value === item.id;
  if (saidFor.value === item.id) sentence.value = sayNote.value = "";
  emit("put-away", `${props.year.year}|${item.id}`);
  // The focus may land on the next one's Confirm: it rests, as after an answer.
  if (!props.saving) rest();
  void after(item.id, at, wasOpen);
}
async function bringBack() {
  order.value = [];
  emit("bring-back");
  await nextTick();
  heading.value?.focus();
}
/** A held Enter presses again and again, past the pause: one press a button. */
function onceOnly(event: KeyboardEvent) {
  if (event.repeat && (event.target as HTMLElement).closest("button")) event.preventDefault();
}
function see(item: AnswerItem) {
  if (item.whole) emit("see", item.id);
  else emit("see-only", [...item.rowIds], item.label);
}

// ── Confirm All ──

/** Never a loan, a payment with no home, a misfit, a missing vendor, an assessment or a transfer. */
const ready = computed(() => ordered.value.filter((i) => i.ready));
const offerAll = computed(() => ready.value.length > 1 || (ready.value.length === 1 && !shown.value.includes(ready.value[0]!)));
const reviewing = ref(false);
const unticked = ref(new Set<string>());
const ticked = computed(() => ready.value.filter((i) => !unticked.value.has(i.id)));
const tickedRows = computed(() => ticked.value.reduce((n, i) => n + i.rowIds.length, 0));
const readyOnce = computed(() => props.once(ready.value.flatMap((i) => i.rowIds)));
const textOf = (i: AnswerItem) => suggestionText(i.suggestion!, i.rowIds.map((id) => byId.value.get(id)!), names.value);
const reviewHead = ref<HTMLElement | null>(null);
async function review() {
  openId.value = null;
  unticked.value = new Set();
  reviewing.value = true;
  await nextTick();
  reviewHead.value?.focus();
}
async function cancelReview() {
  reviewing.value = false;
  await nextTick();
  (root.value?.querySelector<HTMLElement>('[data-testid="payees-review-open"]') ?? heading.value)?.focus();
}
function tick(id: string) {
  const next = new Set(unticked.value);
  if (!next.delete(id)) next.add(id);
  unticked.value = next;
}
async function confirmAll() {
  if (!ticked.value.length) return;
  const items = ticked.value;
  const took = await write("all", items.flatMap((i) => i.rowIds), () => props.label(items.flatMap((i) => partsOf(i, props.year))));
  if (!took?.all) return;
  reviewing.value = false;
  await nextTick();
  if (shown.value[0]) focusButton(shown.value[0].id);
  else heading.value?.focus();
}

// ── Say it in a sentence ──

const CANNOT = "I couldn't tell which answer that is. Try naming the person, company or amount, or choose below.";
const sentence = ref("");
const sayNote = ref("");
const reading = ref(false);
/** What a sentence read, for the item it opened. */
const said = ref<{ id: string; n: number; answer: SaidAnswer } | null>(null);
const saidFor = ref("");
let readings = 0;
watch(openId, (id) => {
  if (said.value && said.value.id !== id) said.value = null;
});

async function readSentence() {
  const text = sentence.value.trim();
  if (!text || reading.value || !props.say) return;
  reading.value = true;
  sayNote.value = "";
  const opened = openId.value;
  // The open one first: "this is our plumber" means it.
  const sent = sayItems(ordered.value, openItem.value?.id ?? null);
  const result = await props.say(text, sent.map((s) => ({ kind: s.kind, rowIds: s.rowIds })));
  reading.value = false;
  const there = (id: string) => ordered.value.some((i) => i.id === id);
  // Another was opened, or this one answered or put away, while it was read.
  if (openId.value !== opened || (opened && !there(opened))) return;
  if ("error" in result) return void (sayNote.value = result.error);
  const found = result.said ? sent[result.said.index] : undefined;
  if (!found) return void (sayNote.value = CANNOT);
  if (!there(found.itemId)) return;
  if (ordered.value.findIndex((i) => i.id === found.itemId) >= FIRST) every.value = true;
  said.value = { id: found.itemId, n: ++readings, answer: result.said!.answer };
  saidFor.value = found.itemId;
  openId.value = found.itemId;
  await nextTick();
  itemEl(found.itemId)?.scrollIntoView?.({ block: "nearest" });
  focusHead(found.itemId);
}

const held = computed(() => !props.side && !props.phone);
const id = useId();
</script>

<template>
  <section v-show="!silent" ref="root" class="ios-card" :class="collapsed ? 'px-4 py-1' : 'space-y-3 p-4'" :aria-labelledby="`${id}-title`" :data-silent="silent || undefined" data-testid="answer-list" @keydown.enter="onceOnly">
    <!-- allow-raw-button: the card closed is this whole row, not a pill. -->
    <button v-if="collapsed" ref="lineButton" type="button" class="flex min-h-[44px] w-full items-center justify-between gap-3 text-left text-sm" :aria-expanded="opened" :aria-controls="`${id}-card`" data-testid="answers-line" @click="toggleCard">
      <span class="min-w-0 font-medium t-text tabular-nums">{{ line || "Nothing to answer" }}</span>
      <span class="shrink-0 font-medium text-primary">{{ opened ? "Close" : "Open" }}</span>
    </button>

    <div v-show="!collapsed || opened" :id="`${id}-card`" class="space-y-3" :class="collapsed ? 'pb-3' : ''" data-testid="answers-card">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 :id="`${id}-title`" ref="heading" tabindex="-1" class="type-card t-text">Help label these rows</h2>
      <span v-if="count" class="type-meta t-text-muted tabular-nums" data-testid="question-count">{{ collapsed ? "Most money first" : `${count.toLocaleString("en-US")} to answer · most money first` }}</span>
    </div>

      <p class="min-h-10 text-sm tabular-nums">
        <span v-if="done" class="t-text" data-testid="question-done">
          Labelled {{ rowsWord(done.ids.length) }}.<template v-if="!done.shared"> To undo one, open it and choose Clear Label.</template>
          <AppButton size="sm" variant="link" class="h-auto p-0" data-testid="question-show" @click="emit('see-answered', done.ids)">Show Them</AppButton>
        </span>
        <span v-else class="t-text-muted">Answer once for each. It labels all their rows, and is remembered for the next statement.</span>
      </p>

      <div v-if="reviewing" class="space-y-2" data-testid="payees-review">
        <p ref="reviewHead" tabindex="-1" class="text-sm t-text">Look these over. Untick any that is wrong.</p>
        <p v-if="readyOnce" class="text-sm text-warning" data-testid="label-once">{{ readyOnce }}</p>
        <ul class="divide-y rounded-xl border" :class="side ? '' : 'max-h-[60vh] overflow-y-auto'">
          <li v-for="i in ready" :key="i.id" :data-review="i.id">
            <label class="flex cursor-pointer items-start gap-3 p-3">
              <input type="checkbox" class="mt-0.5 size-4" :checked="!unticked.has(i.id)" @change="tick(i.id)">
              <span class="min-w-0 space-y-0.5">
                <span class="block text-sm t-text break-words tabular-nums"><span class="font-medium">{{ i.label }}</span> · {{ rowsWord(i.rowIds.length) }} · {{ money(i.totalCents / 100) }} {{ i.direction }}</span>
                <span class="block text-xs t-text-muted">{{ textOf(i) }}</span>
              </span>
            </label>
          </li>
        </ul>
        <p v-if="serverError" role="alert" class="text-sm text-destructive">{{ serverError }}</p>
        <div class="flex flex-wrap gap-2">
          <AppButton size="sm" :saving="saving" :disabled="saving || !ticked.length" :aria-disabled="resting || undefined" data-testid="payees-confirm-all" @click="confirmAll">Confirm {{ ticked.length }} {{ ticked.length === 1 ? "Name" : "Names" }} · {{ rowsWord(tickedRows) }}</AppButton>
          <AppButton size="sm" variant="ghost" @click="cancelReview">Cancel</AppButton>
        </div>
      </div>

      <template v-else>
        <form v-if="say && count" class="max-w-xl space-y-1" data-testid="question-say" @submit.prevent="readSentence">
          <Label :for="`${id}-say`">Say it in a sentence</Label>
          <div class="flex flex-wrap items-center gap-2">
            <AppInput :id="`${id}-say`" v-model="sentence" class="min-w-0 flex-1" :maxlength="SAY_MAX_CHARS" placeholder="Jane pays for unit 312" data-testid="question-sentence" />
            <AiSpendMark />
            <AppButton type="submit" size="sm" variant="outline" :disabled="reading || !sentence.trim()" data-testid="question-read">{{ reading ? "Reading…" : "Read It" }}</AppButton>
          </div>
          <p v-if="sayNote" class="text-sm t-text-muted" role="status" data-testid="question-say-note">{{ sayNote }}</p>
        </form>

        <AppButton v-if="offerAll" size="sm" data-testid="payees-review-open" @click="review">{{ ready.length === 1 ? "Confirm 1 Ready" : `Confirm All ${ready.length} Ready` }}</AppButton>

        <p v-if="serverError && !openItem" role="alert" class="text-sm text-destructive">{{ serverError }}</p>
        <!-- allow-bare-empty: the card stays, with its status and foot lines. -->
        <p v-if="!count" class="text-sm t-text-muted">Nothing is left to answer here.</p>
        <!-- Held to part of the window above the rows, so they start on the first screen. -->
        <ul v-else class="divide-y rounded-xl border" :class="held && (openItem ? 'max-h-[70vh] overflow-y-auto' : 'max-h-[45vh] overflow-y-auto')">
          <PastBooksAnswerItem
            v-for="i in shown"
            :key="i.id"
            :item="i"
            :year="year"
            :org-id="orgId"
            :open="openId === i.id"
            :phone="phone"
            :side="side"
            :saving="saving"
            :pressed="pressed === i.id"
            :resting="resting"
            :server-error="openId === i.id ? serverError : ''"
            :can-add-account="canAddAccount"
            :once="once"
            :reading="reading && openId === i.id"
            :said="said?.id === i.id ? said : null"
            :label="labelItem(i)"
            @toggle="toggle(i.id)"
            @confirm="confirm(i)"
            @put-away="setAside(i)"
            @see="see(i)"
            @leave-out="leave(i)"
            @rate="(d) => emit('rate', d)"
            @add-account="(n) => emit('add-account', n)"
            @vendor-added="(v) => emit('vendor-added', v)"
            @loan-added="emit('loan-added')"
          />
        </ul>
        <AppButton v-if="count > FIRST && !every" size="sm" variant="ghost" data-testid="payees-show-all" @click="every = true">Show All {{ count }}</AppButton>
      </template>

      <p v-for="w in built.waiting" :key="w.id" class="text-sm t-text-muted" data-testid="transfers-waiting">
        {{ transfersWord(w.count) }} {{ w.count === 1 ? "is" : "are" }} waiting for the statement of {{ w.label }}.
      </p>
      <p v-if="built.nameless" class="text-sm t-text-muted" data-testid="payees-nameless">
        {{ built.nameless === 1 ? "1 row has" : `${built.nameless.toLocaleString("en-US")} rows have` }} no name from the bank.
        <AppButton size="sm" variant="ghost" data-testid="payees-explain" @click="emit('explain')">See Them</AppButton>
      </p>
      <p v-if="built.away" class="text-sm t-text-muted" data-testid="answers-away">
        {{ built.away.toLocaleString("en-US") }} put away for now.
        <AppButton size="sm" variant="ghost" @click="bringBack">Bring Them Back</AppButton>
      </p>
    </div>
  </section>
</template>
