<script setup lang="ts">
import { isHub, navEntry, visiblePills, type NavEntry } from "#core/shared/nav/registry";
/**
 * Spotlight — ⌘K / Ctrl-K search across the workspace (the key is registered
 * in App/KeyboardShortcuts.vue, with ⌘N, which opens this on "new ").
 *
 * Two sources, one list:
 *   - DESTINATIONS, instantly and client-side: this person's dock entries and
 *     the pills under them, from the nav registry (useNavContext), gated the
 *     same way the dock and sub-nav are.
 *   - ANSWERS, PASSAGES and RECORDS, debounced, from `GET /api/search`: a
 *     stored fact for a question that names one, cited quotes from the
 *     community's records, and the matching rows. Org-scoped and filtered on the
 *     server by each module's own rule (core/shared/search); Members and Units
 *     come only to those the directory page admits, Vendors only to admins. No model, no credits. A typed question puts answers and
 *     passages first; without the assistant, Enter opens the top one.
 *
 * Keyboard: ↑/↓ move, Enter opens, Esc closes — the Listbox under Command
 * owns all three. Results are grouped by kind.
 *
 * Composed from the stock Dialog and Command (what the kit's CommandDialog does,
 * plus two changes it can't take as props), so it is the glass Dialog like every
 * other overlay. We filter ourselves rather than letting `Command` do it: Command
 * matches on each row's visible text, and a record the SERVER matched on a
 * field it does not display (a phone number, a request's description) would be
 * hidden by the client a moment after it arrived.
 *
 * CREATE — the create verbs (core/shared/create-verbs.ts), gated by
 * useCreateVerbs and matched as you type ("new", a noun, an alias like "dues").
 * Picking one runs it: the page that owns the form opens it (useCreateIntent).
 *
 * ASK — "Ask the assistant" with what you typed, for the people who have the
 * assistant (staff: admin, board, a manager; never the member preview). When
 * the text reads as a question (looksLikeQuestion) the row comes first and
 * Enter asks; otherwise it comes last, and Enter asks only when nothing else
 * matched. Asking opens the assistant and sends the text (useAiAssistant).
 *
 * `searchFn` / `destinations` override the sources — /ui-kit uses them to show
 * the real component without a session.
 */
import { useDebounceFn } from "@vueuse/core";
import { ListboxFilter } from "reka-ui";
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { SearchGroupResult } from "#core/shared/search";
import type { Answer } from "#core/shared/search/intents";
import type { Passage } from "#core/shared/search/passages";
import { promptSpends, type AiPrompt } from "#core/shared/ai/prompts";
import { MIN_QUERY, looksLikeQuestion, rankDestinations } from "#core/shared/search";
import type { VerbId } from "#core/shared/create-verbs";

interface Destination {
  key: string;
  label: string;
  description?: string;
  icon: string;
  to: string;
  section: string;
  /** The hub a section page belongs to; names it when two destinations share a label. */
  hub?: string;
}

const props = defineProps<{
  searchFn?: (q: string) => Promise<SearchGroupResult[]>;
  destinations?: Destination[];
}>();

const { isOpen, seed, close } = useSpotlight();
const createVerbs = useCreateVerbs();
const router = useRouter();
const route = useRoute();
const nav = useNavContext();
const { buildOrgPath } = useOrgNavigation();
const { isEnabled } = useModules();
const access = useCurrentDomainAccess();
const { isPreviewingMember } = useViewAs();
const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
const aiAssistant = useAiAssistant();
const { can: canUseAi } = useAiAccess();

const isOnOrgPage = computed(() => !!route.params.slug);
// Anyone with a seat searches; the server decides what each person finds. Not
// while previewing the member view, which would show the previewer's own rows.
const canSearchRecords = computed(
  () => !!props.searchFn || (!isPreviewingMember.value && isOnOrgPage.value && !!selectedOrgId.value),
);

// The assistant's audience (the Nav's showAssistant): staff on a community page,
// not while previewing the member view. Off in the /ui-kit demo.
const canAsk = computed(
  () =>
    !props.searchFn &&
    canUseAi("assistant") &&
    !props.destinations &&
    !isPreviewingMember.value &&
    isOnOrgPage.value &&
    (access.isAdminOfCurrentDomain.value ||
      access.isBoardMemberOfCurrentDomain.value ||
      access.isPropertyManagerOfCurrentDomain.value),
);

const allDestinations = computed<Destination[]>(() => {
  if (props.destinations) return props.destinations;
  const out: Destination[] = [];
  const seen = new Set<string>();
  const add = (e: NavEntry, hub?: string) => {
    if (seen.has(e.path)) return;
    seen.add(e.path);
    out.push({ key: `link:${e.path}`, label: e.label, hub, description: e.description, icon: `lucide:${e.icon}`, to: e.path, section: "Go to" });
  };
  // The rail leaves the setup checklist out (it is the root); Search keeps it.
  const checklist = nav.layout.value === "setup" ? navEntry("setup-home") : undefined;
  if (checklist && nav.appPages.value.length) add(checklist);
  for (const list of nav.appPages.value) {
    for (const e of [...list.ungrouped, ...list.groups.flatMap((g) => g.entries)]) {
      // A board seat's Money is one page on the rail; Search offers each of its pills.
      if (isHub(e.id)) for (const p of visiblePills(e.id, nav.ctx.value)) add(p, e.label);
      else add(e, e.section ? navEntry(e.section)?.label : undefined);
    }
  }
  // Two destinations with one name read apart: a board seat has its own
  // Payments and the community's (Money › Payments). The hub's page says its hub.
  const count = new Map<string, number>();
  for (const d of out) count.set(d.label, (count.get(d.label) ?? 0) + 1);
  return out.map(({ hub, ...d }) => ((count.get(d.label) ?? 0) > 1 && hub && hub !== d.label ? { ...d, label: `${hub} › ${d.label}` } : d));
});

const query = ref("");
const recordGroups = ref<SearchGroupResult[]>([]);
const answers = ref<Answer[]>([]);
const passages = ref<Passage[]>([]);
/** The query the results on screen belong to. */
const resultsFor = ref("");
/** Enter was pressed on a question before its results arrived. */
const openWhenFound = ref(false);
const searching = ref(false);
let searchSeq = 0;

const clearResults = () => {
  recordGroups.value = [];
  answers.value = [];
  passages.value = [];
  resultsFor.value = "";
};

const runSearch = useDebounceFn(async (q: string) => {
  const seq = ++searchSeq;
  if (q.length < MIN_QUERY || !canSearchRecords.value) {
    clearResults();
    searching.value = false;
    return;
  }
  searching.value = true;
  try {
    const found = props.searchFn
      ? { groups: await props.searchFn(q), answers: [] as Answer[], passages: [] as Passage[] }
      : await $fetch<{ groups: SearchGroupResult[]; answers?: Answer[]; passages?: Passage[] }>("/api/search", {
          query: { q, orgId: selectedOrgId.value },
        });
    // A slower response for an older query must not overwrite a newer one.
    if (seq !== searchSeq) return;
    recordGroups.value = (found.groups || []).filter((g) => g.items?.length && (!g.module || isEnabled(g.module)));
    answers.value = found.answers ?? [];
    passages.value = found.passages ?? [];
    resultsFor.value = q;
    if (openWhenFound.value && topFound.value) go(topFound.value);
  } catch {
    if (seq === searchSeq) clearResults();
  } finally {
    if (seq === searchSeq) {
      searching.value = false;
      openWhenFound.value = false;
    }
  }
}, 200);

watch(query, (q) => {
  openWhenFound.value = false;
  runSearch(q.trim());
});

const matchingDestinations = computed(() => {
  const q = query.value.trim().toLowerCase();
  const list = allDestinations.value;
  if (!q) return list.slice(0, 8);
  return rankDestinations(list, q);
});

// Off for the /ui-kit demo (its sources are sample data, not this session).
const matchingVerbs = computed(() =>
  props.destinations || props.searchFn ? [] : createVerbs.matching(query.value),
);

// Empty field: the caller's suggested prompts (core/shared/ai/prompts). Not in
// the /ui-kit demo, whose sources are sample data.
const { prompts, load: loadPrompts, run: runPrompt } = useAiPrompts();
const showPrompts = computed(() => !query.value.trim() && canSearchRecords.value && !props.searchFn && prompts.value.length > 0);
const pickPrompt = (p: AiPrompt) =>
  runPrompt(p, {
    model: canAsk.value ? "assistant" : null,
    ask: canAsk.value
      ? (text) => {
          close();
          aiAssistant.openWith(text);
        }
      : undefined,
    // Stay in this box: the words go into the field and the search runs.
    search: (q) => (query.value = q),
    leave: close,
  });

const askText = computed(() => query.value.trim());
const showAsk = computed(() => canAsk.value && askText.value.length >= MIN_QUERY);
const isQuestion = computed(() => looksLikeQuestion(askText.value));
const askFirst = computed(() => showAsk.value && isQuestion.value);
// The top answer, else the top passage.
const topFound = computed(() => answers.value[0]?.to ?? passages.value[0]?.to);
// A question reads its answers first; a name or a section reads "Go to" first.
const foundFirst = computed(() => isQuestion.value);
// Without the assistant, Enter on a question opens what was found.
const enterFound = computed(() => !canAsk.value && isQuestion.value);
const ask = () => {
  if (!showAsk.value) return;
  const text = askText.value;
  close();
  aiAssistant.openWith(text);
};

const nothingFound = computed(
  () =>
    query.value.trim().length >= MIN_QUERY &&
    !searching.value &&
    !matchingDestinations.value.length &&
    !matchingVerbs.value.length &&
    !answers.value.length &&
    !passages.value.length &&
    !recordGroups.value.some((g) => g.items.length),
);

watch(isOpen, (open) => {
  if (open) {
    // ⌘N opens on "new " (useSpotlight().openWith); every other way opens empty.
    query.value = seed.value;
    seed.value = "";
    openWhenFound.value = false;
    clearResults();
    if (canSearchRecords.value && !props.searchFn) void loadPrompts();
    // Opened already holding a question: the field did not "change", so search it.
    if (query.value.trim()) runSearch(query.value.trim());
  }
});

// Enter before any row is highlighted (you typed and hit return) opens the
// first result. Reka's Listbox only selects a HIGHLIGHTED row, and nothing is
// highlighted until an arrow key or the pointer moves — so without this the
// most natural ⌘K → type → Enter did nothing.
const firstResultTo = computed(
  () => matchingDestinations.value[0]?.to ?? topFound.value ?? recordGroups.value.find((g) => g.items.length)?.items[0]?.to,
);
const onEnter = (e: KeyboardEvent) => {
  const list = (e.target as HTMLElement).closest('[data-slot="command"]');
  if (list?.querySelector("[data-highlighted]")) return;
  // Empty field: the first row is the first suggested prompt.
  if (showPrompts.value) {
    e.preventDefault();
    pickPrompt(prompts.value[0]!);
    return;
  }
  // A question goes to the assistant; so does anything that found nothing.
  if (askFirst.value || (showAsk.value && nothingFound.value)) {
    e.preventDefault();
    ask();
    return;
  }
  if (enterFound.value && canSearchRecords.value) {
    // Typed and hit return before the search answered: open it when it does.
    if (resultsFor.value !== askText.value) {
      e.preventDefault();
      openWhenFound.value = true;
      return;
    }
    if (topFound.value) {
      e.preventDefault();
      go(topFound.value);
      return;
    }
  }
  // Groups render Go to → Create → found → records, and Enter takes the first row.
  const firstVerb = !matchingDestinations.value.length ? matchingVerbs.value[0] : undefined;
  if (firstVerb) {
    e.preventDefault();
    runVerb(firstVerb.id);
    return;
  }
  if (!firstResultTo.value) return;
  e.preventDefault();
  go(firstResultTo.value);
};

// "Message …" — a member hit with a login becomes a direct message (Phase 7.3).
// Offered only where channels are on, and never for yourself; the server
// refuses anyone who isn't an admin / board member.
const { user: currentUser } = useDirectusAuth();
const { startDirectMessage } = useDirectMessages();
const messageHits = computed(() =>
  isEnabled("channels")
    ? (recordGroups.value.find((g) => g.key === "members")?.items ?? [])
        .filter((h) => h.userId && h.userId !== currentUser.value?.id)
        .slice(0, 3)
    : [],
);
const messageMember = (userId: string) => {
  close();
  void startDirectMessage(userId);
};

const runVerb = (id: VerbId) => {
  close();
  createVerbs.run(id);
};

const go = (to: string) => {
  close();
  router.push(props.destinations || props.searchFn ? to : buildOrgPath(to));
};

// ⌘K is a row in the shortcut registry (App/KeyboardShortcuts.vue), which
// fires from inside a text field too: "search from anywhere".

const placeholder = computed(() =>
  canAsk.value
    ? "Search, go to, or ask the assistant…"
    : canSearchRecords.value
      ? "Search your community or ask a question…"
      : "Go to…",
);
</script>

<template>
  <Dialog v-model:open="isOpen">
    <!-- The Command sits transparent on the glass DialogContent; its own
         bg-popover would paint an opaque slab over the material. Esc closes,
         so the corner X is dropped (it collided with the search row). -->
    <AppDialogContent class="overflow-hidden p-0" :show-close-button="false">
      <DialogHeader class="sr-only">
        <DialogTitle>Search</DialogTitle>
        <DialogDescription>
          {{ canAsk ? 'Search records, jump to any part of the workspace, or ask the assistant.' : 'Search records and jump to any part of the workspace.' }}
        </DialogDescription>
      </DialogHeader>
      <Command class="rounded-none bg-transparent">
        <div data-slot="command-input-wrapper" class="flex h-12 items-center gap-2.5 border-b border-border/60 px-4">
          <Icon name="lucide:search" class="size-4 shrink-0 text-muted-foreground" />
          <ListboxFilter
            v-model="query"
            auto-focus
            data-spotlight-input
            :placeholder="placeholder"
            @keydown.enter="onEnter"
            class="h-full w-full bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
          />
          <kbd class="type-micro rounded-md px-1.5 py-0.5 glass-field">esc</kbd>
        </div>

        <CommandList class="max-h-[min(60vh,420px)] p-1.5">
          <CommandGroup v-if="showAsk && askFirst" heading="Ask" data-spotlight-group="ask">
            <CommandItem
              value="ask"
              class="gap-3 rounded-lg px-2.5 py-2"
              data-spotlight-ask
              @select="ask"
            >
              <Icon name="lucide:sparkles" class="size-4 shrink-0 text-primary" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium">Ask the assistant <AiSpendMark inert /></span>
                <span class="block truncate text-xs text-muted-foreground">“{{ askText }}”</span>
              </span>
              <kbd v-if="askFirst" class="type-micro rounded-md px-1.5 py-0.5 glass-field">↵</kbd>
            </CommandItem>
          </CommandGroup>
          <AppSpotlightFound
            v-if="foundFirst"
            :answers="answers"
            :passages="passages"
            :enter-to="enterFound ? topFound : undefined"
            @open="go"
          />

          <CommandGroup v-if="showPrompts" heading="Try asking" data-spotlight-group="prompts">
            <CommandItem
              v-for="p in prompts"
              :key="p.id"
              :value="`prompt:${p.id}`"
              class="gap-3 rounded-lg px-2.5 py-2"
              data-spotlight-prompt
              @select="pickPrompt(p)"
            >
              <Icon name="lucide:message-circle-question" class="size-4 shrink-0 text-muted-foreground" />
              <span class="min-w-0 flex-1 truncate text-sm">{{ p.text }}</span>
              <!-- Only a prompt that goes to the assistant spends; a page, a fact or a search is free. -->
              <AiSpendMark v-if="canAsk && promptSpends(p, 'assistant')" inert />
            </CommandItem>
          </CommandGroup>

          <CommandGroup v-if="matchingDestinations.length" heading="Go to">
            <CommandItem
              v-for="d in matchingDestinations"
              :key="d.key"
              :value="d.key"
              class="gap-3 rounded-lg px-2.5 py-2"
              @select="go(d.to)"
            >
              <Icon :name="d.icon" class="size-4 shrink-0 text-muted-foreground" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium">{{ d.label }}</span>
                <span v-if="d.description" class="block truncate text-xs text-muted-foreground">{{ d.description }}</span>
              </span>
            </CommandItem>
          </CommandGroup>

          <CommandGroup v-if="matchingVerbs.length" heading="Create" data-spotlight-group="create">
            <CommandItem
              v-for="v in matchingVerbs"
              :key="v.id"
              :value="`verb:${v.id}`"
              class="gap-3 rounded-lg px-2.5 py-2"
              :data-spotlight-verb="v.id"
              @select="runVerb(v.id)"
            >
              <Icon :name="v.icon" class="size-4 shrink-0 text-muted-foreground" />
              <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ v.label }}</span>
            </CommandItem>
          </CommandGroup>

          <CommandGroup v-if="messageHits.length" heading="Message" data-spotlight-group="message">
            <CommandItem
              v-for="hit in messageHits"
              :key="`message:${hit.id}`"
              :value="`message:${hit.id}`"
              class="gap-3 rounded-lg px-2.5 py-2"
              data-spotlight-message
              @select="messageMember(hit.userId!)"
            >
              <Icon name="lucide:message-circle" class="size-4 shrink-0 text-muted-foreground" />
              <span class="min-w-0 flex-1 truncate text-sm font-medium">Message {{ hit.name }}</span>
            </CommandItem>
          </CommandGroup>

          <AppSpotlightFound v-if="!foundFirst" :answers="answers" :passages="passages" @open="go" />

          <CommandGroup v-for="g in recordGroups" :key="g.key" :heading="g.label" :data-spotlight-group="g.key">
            <CommandItem
              v-for="hit in g.items"
              :key="`${g.key}:${hit.id}`"
              :value="`${g.key}:${hit.id}`"
              class="gap-3 rounded-lg px-2.5 py-2"
              data-spotlight-hit
              @select="go(hit.to)"
            >
              <Icon :name="g.icon" class="size-4 shrink-0 text-muted-foreground" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium">{{ hit.name }}</span>
                <span v-if="hit.description" class="block truncate text-xs text-muted-foreground">{{ hit.description }}</span>
              </span>
            </CommandItem>
          </CommandGroup>

          <CommandGroup v-if="showAsk && !askFirst" heading="Ask" data-spotlight-group="ask">
            <CommandItem
              value="ask"
              class="gap-3 rounded-lg px-2.5 py-2"
              data-spotlight-ask
              @select="ask"
            >
              <Icon name="lucide:sparkles" class="size-4 shrink-0 text-primary" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium">Ask the assistant <AiSpendMark inert /></span>
                <span class="block truncate text-xs text-muted-foreground">“{{ askText }}”</span>
              </span>
              <kbd v-if="nothingFound" class="type-micro rounded-md px-1.5 py-0.5 glass-field">↵</kbd>
            </CommandItem>
          </CommandGroup>

          <p v-if="searching" class="helper-text px-3 py-2">Searching records…</p>
          <p v-else-if="nothingFound && !showAsk" class="helper-text px-3 py-6 text-center">
            Nothing matches “{{ query.trim() }}”.
          </p>
          <p v-else-if="query.trim().length === 1" class="helper-text px-3 py-6 text-center">Keep typing…</p>
        </CommandList>
      </Command>
    </AppDialogContent>
  </Dialog>
</template>
