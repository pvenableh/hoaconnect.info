<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import { money } from "#core/shared/home/glances";
/**
 * HomePage — every role's home (docs/plan-home-hybrid.md, option D): a stack of
 * the things that need this person, their tiles, and What's new. One shape for
 * every hat; what fills it comes from the hats (ROLE_HOMES, tiles.ts).
 *
 *  - The stack: useHomeNeeds (the role's sources) → useNeeds (rank, Later,
 *    Undo, deferred instant writes) → AppCardStack. A card's verb opens its
 *    sheet (pay, vote, RSVP, sign, approve, see who, review), follows a link, or
 *    is an instant write with a 6 s Undo. Money never moves on a swipe: a right
 *    swipe on a sheet verb opens the sheet and the card springs back.
 *  - The tiles: useHomeTiles (the person's layout, per community, on app_prefs)
 *    → useHomeTileValues (only the tiles shown, shared reads) → HomeTileRow.
 *  - What's new: announcements and documents, plus the admin's Know rows.
 *
 * Every gesture has a button twin: Later and the verb on the card, See all, Edit
 * tiles and Done, Undo in the toast.
 */
import { toast } from "vue-sonner";
import { showUndoToast } from "#core/app/utils/undo-toast";
import { caughtUpLine, HAT_LABEL, hatsLine, planSuggestion, showsHatWord, type CaughtUpLine, type NeedItem } from "#core/shared/home/needs";
import type { ApprovalRowLike } from "#core/shared/home/need-sources";
import type { OwedForm } from "#core/shared/home/forms";
import type { StackItem } from "#core/app/composables/useStackItems";
import type { RoleContext } from "#core/shared/roles/role-context";
import type { TileContext, TileKey } from "#core/shared/home/tiles";
import type { WhoRow } from "./WhoSheet.vue";
import { failureReason } from "#core/shared/failure-reason";
import { showsNextMeeting } from "#core/shared/home/next-meeting";
import { headerText, stackGreeting } from "#core/shared/ai/greeting";
import { hatsFor, LENS_ITEMS, rankRows, rightNowKeys, showsLens, tileFits, type HomeLens } from "#core/shared/home/right-now";
import { TILE_CATALOG } from "#core/shared/home/tiles";

const props = withDefaults(
  defineProps<{
    /** The person's resolved context for this community. */
    roleContext: RoleContext | null | undefined;
    organizationId: string | null | undefined;
    userId?: string | null;
    /** hoa_members id here. */
    memberId?: string | null;
    capabilities?: readonly string[];
    billed?: boolean | null;
    /** "Good morning, Dana". */
    title: string;
    /** Shown under the title when the person has one hat. */
    description?: string;
    /** The residency's unit, for the hats line ("Owner, unit 214"). */
    unit?: string | null;
    /** Modules and plan features, for the tile catalog. */
    tileContext?: TileContext;
  }>(),
  { userId: null, memberId: null, capabilities: () => [], billed: null, description: undefined, unit: null, tileContext: () => ({}) },
);

const { buildOrgPath } = useOrgNavigation();
const orgId = computed(() => props.organizationId ?? null);

/* ---- The stack ---------------------------------------------------------- */
const homeNeeds = useHomeNeeds(() => ({
  orgId: orgId.value,
  roleContext: props.roleContext,
  userId: props.userId,
  memberId: props.memberId,
  capabilities: props.capabilities,
  billed: props.billed,
}));
const roles = homeNeeds.roles;
const needs = useNeeds(homeNeeds.sources, { scope: () => (orgId.value && props.userId ? `${orgId.value}:${props.userId}` : null) });

/* ---- Show: one side at a time (docs/plan-home-right-now.md §2) ----------
 * For a person with hats on both sides (runs the community and lives in it).
 * Remembered per community on this device; Everything by default. */
const lensShown = computed(() => showsLens(roles.value));
const lensKey = computed(() => (orgId.value ? `home-lens:${orgId.value}` : null));
const lensPick = ref<HomeLens>("all");
onMounted(() => {
  const saved = lensKey.value ? localStorage.getItem(lensKey.value) : null;
  if (saved === "building" || saved === "home") lensPick.value = saved;
});
const lens = computed<HomeLens>(() => (lensShown.value ? lensPick.value : "all"));
function setLens(v: string) {
  lensPick.value = v === "building" || v === "home" ? v : "all";
  if (lensKey.value) localStorage.setItem(lensKey.value, lensPick.value);
}
const lensRoles = computed(() => hatsFor(roles.value, lens.value));

const showNextMeeting = computed(() => showsNextMeeting(lensRoles.value));
const showHat = computed(() => showsHatWord(roles.value));
const groupOf = computed(() => (showHat.value ? (i: NeedItem) => (i.source === "failed" ? "" : HAT_LABEL[i.hat]) : null));
const stackItems = computed(() =>
  lens.value === "all" ? needs.cards.value : needs.cards.value.filter((i) => i.source === "failed" || lensRoles.value.includes(i.hat)),
);
const leaves = (i: NeedItem) => i.verb.kind === "instant" && i.source !== "failed";
const live = ref("");
const fanned = ref(false);

const hatsText = computed(() => hatsLine(roles.value, { unit: props.unit, managerTitle: props.roleContext?.managerTitle }) ?? props.description);

/* ---- The greeting (docs/plan-ai-companion.md §3.8 rule 1) ----------------
 * For staff who may use the assistant: a sentence built from the stack's own
 * cards, so it costs no read and no model, and it follows the stack: done,
 * put off, undone or newly arrived cards change its numbers. The template is
 * chosen from the person, the day and the kind of day (none, one, many), so it
 * changes only when the kind does. It counts exactly what the stack shows
 * (`needs.cards`, which is what the caught-up line is read from), and says
 * nothing while any source has failed: Home then shows its usual line. The day
 * is fixed when the page mounts. Not a live region: the stack has its own.
 * Anyone else's Home keeps its roles line, as before. */
const { can: canUseAi } = useAiAccess();
const visitDay = ref<string | null>(null);
const visitStart = ref(0);
onMounted(() => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  visitDay.value = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  visitStart.value = now.getTime();
});
const greeting = computed(() => {
  if (!visitDay.value || !props.userId || !orgId.value || !canUseAi("assistant")) return null;
  if (!needs.settled.value) return null;
  return stackGreeting(stackItems.value, { seed: props.userId, today: visitDay.value, nowMs: Math.max(visitStart.value, Date.now()) });
});
/** With a greeting the description is the greeting, and the roles line moves up to the kicker. */
const header = computed(() => headerText(greeting.value, hatsText.value));
const headerLine = computed(() => header.value.description);
const headerKicker = computed(() => header.value.kicker);

/* ---- Sheets the cards open ---------------------------------------------- */
const payId = ref<string | null>(null);
const voteId = ref<string | null>(null);
const rsvpId = ref<string | null>(null);
const signForm = ref<OwedForm | null>(null);
const approval = ref<ApprovalRowLike | null>(null);
const who = ref<{ title: string; people: WhoRow[]; route: string | null } | null>(null);
const proposal = ref<StackItem | null>(null);
/** The card a sheet is open for: it leaves the stack when the sheet commits. */
const sheetFor = ref<string | null>(null);
const requestPanel = useAppSlideOver("request");
const { proposeFromNotice, proposingId, proposeError } = useDirectorLayer();
const stackApi = homeNeeds.stackApi;

/** A sentence for the live region: no full stop after a title's own "?" or "!". */
const said = (t: string) => (/[.?!]$/.test(t) ? t : `${t}.`);
const idOf = (key: string) => key.slice(key.indexOf(":") + 1);
const itemOf = (key: string) => needs.all.value.find((i) => i.key === key) ?? needs.listOnly.value.find((i) => i.key === key) ?? null;

function openSheet(item: NeedItem) {
  sheetFor.value = item.key;
  switch (item.source) {
    case "dues":
      payId.value = idOf(item.key);
      return;
    case "poll":
      voteId.value = idOf(item.key);
      return;
    case "meeting":
      rsvpId.value = idOf(item.key);
      return;
    case "sign":
      signForm.value = item.ref as OwedForm;
      return;
    case "approval":
      approval.value = item.ref as ApprovalRowLike;
      return;
    case "ack-tracking":
    case "form-tracking": {
      const row = homeNeeds.rows.value[item.key] as { pending?: WhoRow[] } | undefined;
      who.value = { title: item.title, people: row?.pending ?? [], route: item.route ?? null };
      return;
    }
    case "manager-request":
      requestPanel.open(idOf(item.key));
      sheetFor.value = null;
      return;
    case "proposal":
    case "notice-proposal":
      proposal.value = item.ref as StackItem;
      return;
    default:
      if (item.route) void navigateTo(buildOrgPath(item.route));
      sheetFor.value = null;
  }
}

/** RSVP can be changed while the sheet is open; the card leaves once it closes with an answer. */
const rsvpAnswered = ref(false);
function onRsvpClosed() {
  rsvpId.value = null;
  if (rsvpAnswered.value) sheetDone();
  else sheetClosed();
  rsvpAnswered.value = false;
}

/** A sheet wrote its change: the card leaves (nothing to undo here; the write is done). */
function sheetDone() {
  const key = sheetFor.value;
  sheetFor.value = null;
  if (key) {
    const item = itemOf(key);
    needs.complete(key, { committed: true });
    live.value = item ? said(`Done: ${item.title}`) : "Done.";
  }
}
function sheetClosed() {
  sheetFor.value = null;
}

function onDo(key: string) {
  const item = itemOf(key);
  if (!item) return;
  if (item.source === "failed") {
    needs.retry(String(item.ref));
    live.value = "Trying again.";
    return;
  }
  if (item.verb.kind === "link") {
    if (item.route) void navigateTo(buildOrgPath(item.route));
    return;
  }
  if (item.verb.kind === "sheet") return openSheet(item);
  const handle = needs.complete(key);
  live.value = `${said(`Done: ${item.title}`)} Undo is available.`;
  // The toast leaves when the write goes; a late Undo says so (showUndoToast).
  showUndoToast(item.title.startsWith(item.verb.label) ? item.title : `${item.verb.label}: ${item.title}`, {
    handle,
    undo: () => !!onUndo(),
    tooLate: "It was already saved.",
  });
}

function onLater(key: string) {
  const item = itemOf(key);
  needs.later(key);
  const last = needs.lastAction.value;
  const snoozed = last?.kind === "later" && last.snoozed;
  live.value = item ? `${item.title}: ${snoozed ? "hidden until tomorrow" : "moved to the bottom"}.` : "";
  if (snoozed) toast(`Hidden until tomorrow: ${item?.title ?? "card"}`, { action: { label: "Undo", onClick: () => onUndo() }, duration: 6000 });
}

function onUndo() {
  const back = needs.undo();
  live.value = back ? said(`Back: ${back.item.title}`) : "Nothing to undo.";
  return back;
}

/* Proposal review: the admin assistant's row, in a sheet. */
const saving = useSaving();
async function onProposal(kind: "approve" | "reject" | "undo" | "edit", id: string, payload: Record<string, any> = {}) {
  return saving.run(async () => {
    try {
      if (kind === "approve") await stackApi.approve(id);
      else if (kind === "reject") await stackApi.reject(id);
      else if (kind === "edit") await stackApi.edit(id, payload);
      else await stackApi.undo(id);
      if (kind === "approve" || kind === "reject") {
        proposal.value = null;
        sheetDone();
      }
      return true;
    } catch (e: any) {
      toast.error(failureReason(e, "That didn't go through. Try again."));
      return false; // a refused edit keeps its editor open
    }
  });
}
async function onDismissNotice(id: string) {
  await stackApi.dismissNotice(id);
  proposal.value = null;
  sheetDone();
}
async function onPropose(noticeId: string) {
  await saving.run(async () => {
    if (await proposeFromNotice(noticeId)) {
      proposal.value = null;
      sheetDone();
    } else if (proposeError.value) toast.error(proposeError.value);
  });
}

/* ---- Caught up --------------------------------------------------------- */
const tiles = useHomeTiles(orgId, roles, () => props.tileContext, () => props.userId);
/* ---- Right now (docs/plan-home-right-now.md §1) ------------------------ */
const moduleOk = (k: TileKey) => {
  const m = TILE_CATALOG[k].needs?.module;
  return !m || props.tileContext.modules?.[m] !== false;
};
// The next-meeting card already shows (with Agenda and Join) for those it is for: no second line for it.
const rightKeys = computed(() => rightNowKeys(lensRoles.value, (k) => moduleOk(k) && !(k === "next-meeting" && showNextMeeting.value)));
const readKeys = computed(() => [...new Set([...tiles.tiles.value, ...rightKeys.value])]);
const tileValues = useHomeTileValues(
  () => readKeys.value,
  () => ({ orgId: orgId.value, userId: props.userId, memberId: props.memberId, roleContext: props.roleContext }),
);
const rightRows = computed(() => rankRows(tileValues.facts(rightKeys.value)));
// Shown once every row has answered, so "All clear" is never said early and the rows don't reshuffle.
const rightLoading = computed(() => !tileValues.settled(rightKeys.value));
/**
 * Two columns from a 900px-wide home (the container query in the styles): the
 * left column has room to read the first three needs at once, as rows.
 */
const colsEl = ref<HTMLElement | null>(null);
const { width: colsWidth } = useElementSize(colsEl);
const stackRows = computed(() => (colsWidth.value >= 900 ? 3 : 0));
/**
 * Nothing anywhere: Right now already says so, so the stack's own "all set"
 * card would only say it twice. The stack comes back the moment a card does.
 */
const quietHome = computed(
  () =>
    rightKeys.value.length > 0 &&
    !rightLoading.value &&
    rightRows.value.every((r) => r.level === "calm") &&
    needs.settled.value &&
    stackItems.value.length === 0,
);
/** The tile row: the person's layout only (Right now's extra reads are not tiles), filtered by Show unless editing. */
const shownTiles = computed(() => {
  const mine = new Set(tiles.tiles.value);
  const rows = tileValues.tiles.value.filter((t) => mine.has(t.key));
  return tiles.editing.value || lens.value === "all" ? rows : rows.filter((t) => tileFits(t.key, lens.value));
});
const caught = ref<CaughtUpLine>(caughtUpLine([]));
watch(
  () => [needs.caughtUp.value, roles.value.join("|")] as const,
  async ([isCaught]) => {
    caught.value = caughtUpLine(roles.value);
    if (!isCaught) return;
    const facts = await tileValues.caughtUpFacts(roles.value);
    caught.value = caughtUpLine(roles.value, facts);
  },
  { immediate: true },
);
const suggestion = computed(() =>
  planSuggestion(roles.value, {
    forms: props.tileContext.features?.forms,
    ai: props.tileContext.features?.ai,
    payments: props.tileContext.modules?.payments,
  }),
);

/* ---- The one-time swipe hint (owner decision iv) ------------------------ */
// Decided once per visit: the nudge runs once and is recorded on the account,
// but the line stays for the rest of this visit so it can be read.
const account = useAccountAppPrefs();
const hintThisVisit = ref<boolean | null>(null);
watch(
  () => account.settled.value && needs.settled.value && stackItems.value.length > 0,
  (ready) => {
    if (ready && hintThisVisit.value === null) hintThisVisit.value = !account.prefs.value?.home?.hinted;
  },
  { immediate: true },
);
const showHint = computed(() => hintThisVisit.value === true && stackItems.value.length > 0);
let hintRecorded = false;
function onHinted() {
  if (hintRecorded) return;
  hintRecorded = true;
  if (account.prefs.value) account.prefs.value = { ...account.prefs.value, home: { ...account.prefs.value.home, hinted: true } };
  $fetch("/api/user/app-prefs", { method: "PATCH", body: { home: { hinted: true } } }).catch(() => {});
}
onMounted(() => account.load());

/* ---- Tiles ------------------------------------------------------------- */
const catalogOpen = ref(false);
const marks = computed(() => Object.fromEntries(tileValues.tiles.value.map((t) => [t.key, t.mark ?? null])));
function onRemoveTile(key: string) {
  const label = tileValues.tiles.value.find((t) => t.key === key)?.label ?? "Tile";
  const undo = tiles.remove(key as TileKey);
  toast(`${label} removed`, { action: { label: "Undo", onClick: () => undo?.() } });
}
function onAddTile(key: TileKey) {
  tiles.add(key);
}
const barMax = (values: { value: number }[]) => Math.max(1, ...values.map((v) => v.value));

/* ---- The ambient backdrop (owner decision ii, revised) ------------------ */
// Behind the home for every role; the person turns it off (or picks the other
// look) in tile edit mode, the home's one place for personal settings. Off on
// low-end devices (html.lite); under reduced motion it holds still.
const ambient = useHomeAmbient();
const lite = ref(false);
onMounted(() => (lite.value = document.documentElement.classList.contains("lite")));
const showAmbient = computed(() => ambient.on.value && !lite.value);
const ambientVariant = computed<"waves" | "orbs">(() => (ambient.style.value === "orbs" ? "orbs" : "waves"));
const ambientItems = [
  { value: "waves", label: "Waves" },
  { value: "orbs", label: "Orbs" },
  { value: "off", label: "Off" },
];

/* ---- What's new: the admin's Know rows ---------------------------------- */
const know = computed(() =>
  roles.value.includes("admin") ? (stackApi.stacks.value.know ?? []).map((k) => ({ key: k.key, title: k.title, sub: k.sub ?? null, route: k.route ?? null })) : [],
);

onBeforeUnmount(() => tiles.flush({ keepalive: true }));
</script>

<template>
  <!-- `relative isolate`: the backdrop's negative z-index paints above this
       element's ground and under every child, and never escapes to the shell. -->
  <div
    class="home-page relative isolate space-y-6"
    :class="{ 'home-page--ambient': showAmbient }"
    data-home-page
    :data-home-roles="roles.join(' ')"
  >
    <!-- Calmed for the home: half the tuned alpha and half again as slow, so it
         stays behind the springing cards rather than competing with them. -->
    <ClientOnly>
      <HomeAmbientBackground v-if="showAmbient" :variant="ambientVariant" :intensity="0.5" :pace="1.5" />
    </ClientOnly>
    <!-- allow-page-eyebrow: none; the community's name is the nav's first line. -->
    <AppPageHeader :eyebrow="headerKicker" :title="title" :description="headerLine">
      <template #actions><slot name="actions" /></template>
    </AppPageHeader>
    <!-- A phone hides the header's description, so the greeting gets its own line
         there. It is built on the device after mount, so it can't jump the first paint. -->
    <p v-if="greeting" class="type-body t-text-muted home-greeting-phone" data-home-greeting-phone>{{ greeting }}</p>

    <div v-if="lensShown" class="home-lens" data-testid="home-lens">
      <span class="type-meta t-text-secondary">Show</span>
      <AppSegmentedControl :model-value="lens" :items="LENS_ITEMS" size="sm" label="Show on your home" @update:model-value="setLens" />
    </div>

    <!-- One column on a phone and a tablet; from a wide container, the
         situation and the to-dos on the left, the numbers and the news on the
         right, so a laptop sees all four without scrolling. DOM order is the
         phone's reading order. -->
    <div ref="colsEl" class="home-cols" data-home-cols>
    <div class="home-cols__grid">
    <div class="home-main" data-home-col="main">
    <ClientOnly>
      <HomeRightNow v-if="rightKeys.length" :rows="rightRows" :loading="rightLoading" />
    </ClientOnly>

    <slot name="before" />

    <HomeNextMeeting v-if="showNextMeeting" :roles="lensRoles" :organization-id="organizationId" :role-context="roleContext" />

    <ClientOnly>
      <AppCardStack
        v-if="!quietHome"
        :items="stackItems"
        :rows="stackRows"
        id="needs-you"
        class="home-needs"
        label="Needs you"
        :loading="!needs.settled.value"
        :leaves="leaves"
        :group-of="groupOf"
        :live="live"
        :hint="showHint"
        data-home-band="needs"
        @do="onDo"
        @later="onLater"
        @undo="onUndo"
        @fan="(open: boolean) => (fanned = open)"
        @hinted="onHinted"
      >
        <template #card="{ item, doIt, later }">
          <HomeNeedCard :item="item" :show-hat="showHat" @do="doIt" @later="later" />
        </template>
        <template #peek="{ item }">
          <HomeNeedCard :item="item" :show-hat="showHat" aria-hidden="true" />
        </template>
        <template #row="{ item, doIt, later }">
          <HomeNeedCard :item="item" :show-hat="false" row @do="doIt" @later="later" />
        </template>
        <template #empty>
          <HomeCaughtUp :line="caught" :suggestion="suggestion" />
          <!-- The last card's Undo stays reachable once the stack is empty. -->
          <div v-if="needs.canUndo.value" class="mt-2 flex justify-end">
            <AppButton variant="ghost" size="sm" class="min-h-11" data-testid="home-stack-undo" @click="onUndo">
              <Icon name="lucide:undo-2" class="size-4" />
              Undo
            </AppButton>
          </div>
        </template>
        <template #hint>
          <p class="mt-2 px-1 text-xs t-text-muted" data-testid="home-swipe-hint">Swipe right to do it, left for later. The buttons do the same.</p>
        </template>
      </AppCardStack>
      <template #fallback>
        <div class="space-y-2" aria-hidden="true">
          <div class="h-11" />
          <div class="ios-card h-44 animate-pulse" />
        </div>
      </template>
    </ClientOnly>

    <!-- Tier-3 rows an admin or manager sees only in the open list. -->
    <section v-if="fanned && needs.listOnly.value.length" aria-label="Also open" class="space-y-2" data-testid="home-list-only">
      <h2 class="t-eyebrow px-1">Also open</h2>
      <div class="ios-card overflow-hidden" role="list">
        <div v-for="item in needs.listOnly.value" :key="item.key" role="listitem">
          <HomeNeedCard :item="item" row @do="onDo(item.key)" @later="onLater(item.key)" />
        </div>
      </div>
    </section>

    </div>
    <div class="home-side" data-home-col="side">
    <ClientOnly>
      <section aria-label="At a glance" data-home-band="tiles">
        <HomeTileRow
          v-model:editing="tiles.editing.value"
          :tiles="shownTiles"
          :at-cap="tiles.atCap.value"
          @update:order="(keys: string[]) => tiles.setOrder(keys as TileKey[])"
          @remove="onRemoveTile"
          @add="catalogOpen = true"
          @retry="(k: string) => tileValues.retry(k as TileKey)"
        >
          <template #mark="{ tile }">
            <template v-if="marks[tile.key]">
              <AppChartSparkline v-if="marks[tile.key]!.kind === 'sparkline'" :values="(marks[tile.key] as any).values" :width="72" :height="24" :label="tile.label" />
              <AppChartRing v-else-if="marks[tile.key]!.kind === 'ring'" :value="(marks[tile.key] as any).value" :max="(marks[tile.key] as any).max" :size="28" :label="tile.label" />
              <AppChartMeter v-else-if="marks[tile.key]!.kind === 'meter'" :value="(marks[tile.key] as any).value" :limit="(marks[tile.key] as any).limit" :label="tile.label" :format="(marks[tile.key] as any).money ? money : undefined" />
              <span v-else class="home-page__bars" aria-hidden="true">
                <span
                  v-for="b in (marks[tile.key] as any).values"
                  :key="b.label"
                  class="home-page__bar"
                  :style="{ height: `${Math.max(8, (b.value / barMax((marks[tile.key] as any).values)) * 100)}%` }"
                />
              </span>
            </template>
          </template>
        </HomeTileRow>
        <div v-if="tiles.editing.value" class="mt-4 flex flex-wrap items-center justify-between gap-3" data-testid="home-ambient-control">
          <span class="text-sm t-text-secondary">Background</span>
          <AppSegmentedControl
            :model-value="ambient.style.value"
            :items="ambientItems"
            size="sm"
            label="Home background"
            @update:model-value="(v: string) => ambient.set(v as 'waves' | 'orbs' | 'off')"
          />
        </div>
        <HomeTileCatalogSheet v-model:open="catalogOpen" :catalog="tiles.offer.value.catalog" :tiles="tiles.tiles.value" :at-cap="tiles.atCap.value" @add="onAddTile" />
      </section>
    </ClientOnly>

    <section aria-label="What's new" data-home-band="feed">
      <slot name="feed">
        <HomeWhatsNew :organization-id="organizationId" :know="know" />
      </slot>
    </section>

    <slot name="after" />
    </div>
    </div>
    </div>

    <!-- The sheets the cards open. -->
    <HomePaySheet :open="!!payId" :focus-charge-id="payId" @paid="sheetDone" @close="(payId = null), sheetClosed()" />
    <HomeVoteSheet :poll-id="voteId" @voted="sheetDone" @close="(voteId = null), sheetClosed()" />
    <AppBottomSheet :open="!!rsvpId" title="Are you coming?" @update:open="(v: boolean) => !v && onRsvpClosed()">
      <HomeRsvp v-if="rsvpId" :meeting-id="rsvpId" @answered="rsvpAnswered = true" />
    </AppBottomSheet>
    <HomeSignSheet
      :open="!!signForm"
      :form="signForm"
      :organization-id="organizationId"
      @update:open="(v: boolean) => !v && ((signForm = null), sheetClosed())"
      @signed="sheetDone"
    />
    <HomeApproveSheet
      :open="!!approval"
      :approval="approval"
      :organization-id="organizationId"
      :viewer-id="userId"
      @update:open="(v: boolean) => !v && ((approval = null), sheetClosed())"
      @decided="sheetDone"
    />
    <HomeWhoSheet
      :open="!!who"
      :title="who?.title ?? ''"
      :people="who?.people ?? []"
      :route="who?.route"
      @update:open="(v: boolean) => !v && ((who = null), sheetClosed())"
    />
    <AppBottomSheet :open="!!proposal" title="Review" @update:open="(v: boolean) => !v && ((proposal = null), sheetClosed())">
      <div v-if="proposal" :ref="saving.root">
        <HomeStackItemRow
          :item="proposal"
          big
          :busy-id="stackApi.busyId.value"
          :proposing-id="proposingId"
          @approve="(id: string) => onProposal('approve', id)"
          @reject="(id: string) => onProposal('reject', id)"
          @undo="(id: string) => onProposal('undo', id)"
          @edit="(id: string, payload: Record<string, any>) => onProposal('edit', id, payload)"
          @dismiss="(id: string) => onDismissNotice(id)"
          @propose="onPropose"
          @handled="() => ((proposal = null), sheetDone())"
        />
      </div>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
/*
 * Text that sits on the page ground rather than on a card. The accent and muted
 * colours clear AA on the plain ground with little to spare (4.58:1 and 4.98:1
 * in light), so any tint under them fails; with the backdrop on, they take the
 * secondary text colour (4.73:1 with every band stacked at full alpha, 6.1:1 at
 * the home's half alpha) and the two text links the primary one. Inside a card
 * nothing changes: cards are opaque.
 */
.home-page--ambient :deep(:is(.t-eyebrow, .type-micro, .t-text-muted, .page-header__description):not(.ios-card *, [role="dialog"] *)) {
  color: var(--theme-text-secondary);
}
.home-page--ambient :deep(:is([data-testid="card-stack-fan"], .tile-row__edit)) {
  color: var(--theme-text-primary);
}

.home-lens {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

/* ---- Columns ------------------------------------------------------------
   Sized by the home's own width, not the window's, so a narrow pane keeps one
   column. Below that width this is the old single column, in the same order. */
.home-cols {
  container-type: inline-size;
  container-name: home;
}
.home-cols__grid {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}
.home-main,
.home-side {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  min-width: 0;
}
@container home (min-width: 900px) {
  .home-cols__grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 340px;
    align-items: start;
    gap: 2rem;
  }
  /* The side column is narrow: tiles two to a row, never the phone's scroller. */
  .home-side :deep(.tile-row .tile-row__list--rest),
  .home-side :deep(.tile-row .tile-row__list--grid) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    overflow: visible;
  }
  .home-side :deep(.tile-row .tile-row__list--rest) {
    padding: 0;
    margin: 0;
  }
}
@container home (min-width: 1100px) {
  .home-cols__grid {
    grid-template-columns: minmax(0, 1fr) 380px;
  }
}

/* Right now's "Sign it" lands here, below the floating top bar. */
.home-needs {
  scroll-margin-top: 6rem;
}

/* The phone's greeting line: the header's own description shows from 640px up. */
.home-greeting-phone {
  margin-top: -0.25rem;
}
@media (min-width: 640px) {
  .home-greeting-phone {
    display: none;
  }
}

.home-page__bars {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 24px;
}
.home-page__bar {
  width: 6px;
  border-radius: 2px;
  background: currentColor;
  opacity: 0.55;
}
</style>
