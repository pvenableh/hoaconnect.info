<script setup lang="ts">
/**
 * ChannelsWorkspace — the one channels surface, laid out as Earnest's Channels
 * page: a 280px roster (the way back, title, New and the ⋯ menu, then search
 * across every channel and the list) beside the open thread, which carries its own
 * header. With no channel open the right pane says so.
 *
 * Two hosts, one component:
 *   - `/admin/channels` and `/admin/channels/:channel` (the Messages app) render
 *     it full height as an IMMERSIVE page (auth layout with `meta.immersive`:
 *     the page is h-dvh). At 1024px and up the app pill slides off by default
 *     and the roster's ⋯ menu brings it back (useChannelsRail); below that it
 *     stays on the roster and slides off inside a thread. The back control at
 *     the head of the roster, and Esc, return to the page you came from.
 *   - `/admin/communications/channels` renders it `embedded` in the
 *     Communications hub at a fixed height; picking a channel there opens the
 *     full-height page.
 *
 * Before this, each host carried its own copy of the list, the search and the
 * create modal, and the full-height pages rode a separate `channels` layout that
 * dropped the dock — the one surface people leave open longest was the one with
 * no way across to the rest of the app.
 */
import type { HoaChannel } from "#core/types/directus";
import { activePage } from "#core/shared/nav/shell";
import { escapeClaimed } from "#core/shared/escape-passthrough";

const props = defineProps<{
  organizationId: string;
  isAdmin: boolean;
  canManage?: boolean;
  /** The open channel; omit for the list + search view. */
  channelSlug?: string | null;
  highlightMessageId?: string;
  /** Hosted inside a page (the Communications hub) rather than full height. */
  embedded?: boolean;
}>();

const router = useRouter();
const { buildOrgPath } = useOrgNavigation();

const showCreateModal = ref(false);

// ── The Messages page's own way out ────────────────────────────────────────
// "Back to {place}" returns to the page you came from: remembered on the way
// in, since moving between channels pushes history of its own. A direct load
// has nowhere to go back to, so the community's home.
const { widthClass, measured } = useWidthClass();
const wide = computed(() => measured.value && widthClass.value === "wide");
const { railHidden, toggleRail } = useChannelsRail();
const exitTo = useState<string | null>("channels-exit-to", () => null);
if (import.meta.client && !props.embedded) {
  const back = window.history.state?.back;
  const here = buildOrgPath("/admin/channels");
  if (typeof back === "string" && back !== here && !back.startsWith(`${here}/`) && !back.startsWith(`${here}?`)) {
    exitTo.value = back;
  }
}
const close = () => router.push(exitTo.value || buildOrgPath("/"));

// What that place is called, for the control's label and name. A page no app
// lists has none, and the control says just "Back".
const navContext = useNavContext();
const place = computed(() => {
  if (!exitTo.value) return "Home";
  const to = router.resolve(exitTo.value);
  if (to.path === buildOrgPath("/")) return "Home";
  const lists = navContext.appPages.value;
  const at = activePage(lists, { path: to.path, query: to.query }, buildOrgPath);
  const list = lists.find((a) => a.app.id === at?.app);
  const entries = list ? [...list.ungrouped, ...list.groups.flatMap((g) => g.entries)] : [];
  return entries.find((e) => e.id === at?.entry)?.label ?? null;
});
const backLabel = computed(() => (place.value ? `Back to ${place.value}` : "Back"));

const rosterMenu = computed(() =>
  wide.value
    ? [
        {
          label: railHidden.value ? "Show app bar" : "Hide app bar",
          icon: railHidden.value ? "lucide:panel-bottom-open" : "lucide:panel-bottom-close",
          onSelect: toggleRail,
          testid: "rail-toggle",
        },
      ]
    : []
);

// Esc is the back control: from a thread on a narrow screen to the roster (its
// "‹ Messages"), else out of Messages. It waits its turn behind anything open,
// and never leaves a draft. Read in the capture phase, before the layer that
// takes the key has closed itself.
let layerOpen = false;
const openLayer = () =>
  Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .mentions-menu')
  ).some((el) => el.getClientRects().length > 0);
const composerHasDraft = () =>
  !!document.querySelector('[data-testid="channel-composer"] .ProseMirror')?.textContent?.trim() ||
  !!document.querySelector('[data-testid="channel-composer"] [data-testid="channel-composer-attachments"]');
const onEscapeSeen = (e: KeyboardEvent) => {
  if (e.key === "Escape") layerOpen = openLayer();
};
const onEscape = (e: KeyboardEvent) => {
  if (e.key !== "Escape" || e.isComposing || escapeClaimed(e) || layerOpen || composerHasDraft()) return;
  // Text in a field: the key is the field's (a search box clears itself).
  if (e.target instanceof HTMLInputElement && e.target.value) return;
  e.preventDefault();
  if (!wide.value && props.channelSlug) backToList();
  else void close();
};
onMounted(() => {
  if (props.embedded) return;
  window.addEventListener("keydown", onEscapeSeen, true);
  window.addEventListener("keydown", onEscape);
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onEscapeSeen, true);
  window.removeEventListener("keydown", onEscape);
});

const openChannel = (channel: { slug: string }) =>
  router.push(buildOrgPath(`/admin/channels/${channel.slug}`));
const backToList = () => router.push(buildOrgPath("/admin/channels"));

// Org-wide message search (Track E).
const { searchOrg } = useChannelSearch();
const searchQuery = ref("");
const searchResults = ref<Awaited<ReturnType<typeof searchOrg>>>([]);
const searching = ref(false);

const runSearch = async () => {
  if (!props.organizationId || !searchQuery.value.trim()) {
    searchResults.value = [];
    return;
  }
  searching.value = true;
  try {
    searchResults.value = await searchOrg(props.organizationId, searchQuery.value);
  } finally {
    searching.value = false;
  }
};
watch(searchQuery, runSearch);

const openResult = (r: { channel: { slug: string } | null; id: string }) => {
  if (!r.channel) return;
  router.push(buildOrgPath(`/admin/channels/${r.channel.slug}?message=${r.id}`));
};

const fmtTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";

// The create verb (`?new=channel`, useCreateIntent) lands here as well as on
// the button, so Spotlight and the Nav's "+ New" open the same modal.
useCreateIntent("channel", () => {
  if (props.isAdmin) showCreateModal.value = true;
});
</script>

<template>
  <div
    class="channels-workspace flex min-h-0"
    :class="embedded ? 'channels-workspace--embedded' : 'h-full'"
    data-channels-workspace
  >
    <!-- Roster. On a phone it is one pane at a time (grouped swipe rows, W2.1): with no channel open the
         roster takes the whole width, and with one open the thread does, its
         own back button returning here. -->
    <aside
      class="channels-roster flex-col min-h-0 w-full md:w-[280px] md:shrink-0 md:border-r t-border"
      :class="channelSlug ? 'hidden md:flex' : 'flex'"
      data-channels-roster
    >
      <div class="px-4 pt-4 pb-2 shrink-0">
        <div v-if="!embedded" class="flex items-center gap-1.5 mb-3">
          <!-- The way out, first in the header: a labelled way back, not a ✕
               that reads as "dismiss this column". -->
          <!-- A 34px glass capsule with the header circles' rim, primary ink
               at the body size (P6). The label may shorten a long place name
               but never below the width of "Back". -->
          <AppButton
            variant="outline"
            class="messages-back h-[34px] min-w-[34px] shrink-0 gap-1 px-0 text-base font-medium sm:pl-2 sm:pr-3.5"
            :aria-label="backLabel"
            :title="backLabel"
            data-messages-close
            @click="close"
          >
            <Icon name="lucide:chevron-left" class="size-[18px] shrink-0" />
            <span class="hidden min-w-[4ch] max-w-[8rem] truncate sm:inline">{{ place ?? "Back" }}</span>
          </AppButton>
          <h1 class="min-w-0 flex-1 text-base font-semibold truncate">Messages</h1>
          <div class="flex items-center gap-1 shrink-0">
            <AppButton
              v-if="isAdmin"
              size="sm"
              class="h-8 gap-1.5 md:size-8 md:px-0"
              aria-label="New channel"
              title="New channel"
              @click="showCreateModal = true"
            >
              <Icon name="lucide:plus" class="w-3.5 h-3.5" />
              <span class="md:sr-only">New</span>
            </AppButton>
            <AppHeaderMore v-if="rosterMenu.length" :items="rosterMenu" all-widths class="size-8" />
          </div>
        </div>
        <div class="relative">
          <Icon
            name="lucide:search"
            class="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 t-text-muted pointer-events-none"
          />
          <AppInput
            v-model="searchQuery"
            type="search"
            placeholder="Search messages"
            aria-label="Search messages in every channel"
            class="pl-9 pr-3"
          />
        </div>
      </div>

      <div class="flex-1 overflow-y-auto px-4 md:px-2 pb-4 min-h-0">
        <!-- Searching: matches across every channel, in place of the list. -->
        <div v-if="searchQuery.trim()" class="pt-1" data-channels-search-results>
          <p class="px-3 pt-1.5 pb-1 type-micro t-text-muted">Messages</p>
          <div v-if="searching && !searchResults.length" class="px-3 py-2 text-xs t-text-muted">Searching…</div>
          <!-- allow-bare-empty: a search's no-match line inside the roster, not a page's empty state -->
          <p v-else-if="!searchResults.length" class="px-3 py-2 text-xs t-text-muted">No messages found.</p>
          <!-- allow-shape: a message search result row -->
          <!-- allow-raw-button: a message search result row -->
          <button
            v-for="r in searchResults"
            :key="r.id"
            type="button"
            class="w-full text-left px-3 py-2 rounded-lg hover:t-bg-subtle transition-colors"
            @click="openResult(r)"
          >
            <span class="flex items-center gap-1.5 text-xs t-text-muted">
              <Icon name="lucide:hash" class="w-3 h-3 shrink-0" />
              <span class="font-medium truncate">{{ r.channel?.name }}</span>
              <span class="ml-auto shrink-0">{{ fmtTime(r.date_created) }}</span>
            </span>
            <span class="block text-xs t-text line-clamp-2 mt-0.5">{{ r.snippet }}</span>
          </button>
        </div>
        <ChannelsList
          v-show="!searchQuery.trim()"
          bare
          :organization-id="organizationId"
          :selected-channel-slug="channelSlug || undefined"
          :is-admin="isAdmin"
          @select="(c: HoaChannel) => openChannel(c)"
          @create="showCreateModal = true"
        />
      </div>
    </aside>

    <!-- Thread, with its own header -->
    <ChannelsChannelThread
      v-if="channelSlug"
      :organization-id="organizationId"
      :channel-slug="channelSlug"
      :is-admin="isAdmin"
      :can-manage="!!canManage"
      :highlight-message-id="highlightMessageId"
      @back="backToList"
      @archived="backToList"
      @deleted="backToList"
    />

    <!-- Nothing open (wider than a phone; there the roster is the page). -->
    <section
      v-else
      class="flex-1 min-w-0 hidden md:flex flex-col items-center justify-center text-center px-6"
      data-channels-empty
    >
      <div class="w-14 h-14 rounded-2xl t-bg-subtle flex items-center justify-center mb-3">
        <Icon name="lucide:messages-square" class="w-7 h-7 t-text-muted opacity-60" />
      </div>
      <p class="text-sm font-medium t-text-muted">Select a channel</p>
      <p class="text-xs t-text-muted mt-1">Pick a conversation from the list to start chatting.</p>
    </section>

    <ChannelsCreateChannelModal
      v-model:open="showCreateModal"
      :organization-id="organizationId"
      @created="openChannel"
    />
  </div>
</template>

<style scoped>
/* The way back wears the header circles' material (theme.css .header-pill):
   the same rim, tint and accent halo on hover and focus, so it reads as
   chrome, not as a quiet secondary button. Unlayered and doubled up so it
   outranks .app-btn-soft. */
.messages-back.app-btn-soft {
  color: var(--theme-text-primary);
  background: color-mix(in srgb, var(--theme-accent-primary) 6%, var(--theme-bg-elevated));
  box-shadow: var(--glass-rim-shadow);
}
@media (hover: hover) and (pointer: fine) {
  .messages-back.app-btn-soft:hover {
    color: var(--theme-text-primary);
    background: color-mix(in srgb, var(--theme-accent-primary) 13%, var(--theme-bg-elevated));
    box-shadow:
      0 0 0 2px var(--theme-bg-elevated),
      0 0 0 3px var(--theme-accent-primary);
  }
}
.messages-back.app-btn-soft:focus-visible {
  box-shadow:
    0 0 0 2px var(--theme-bg-elevated),
    0 0 0 3px var(--theme-accent-primary);
}
/* Embedded in the Communications hub: a fixed-height card rather than the
   viewport, so the page around it still scrolls. */
.channels-workspace--embedded {
  height: min(70vh, 40rem);
  border-radius: var(--radius-xl, 1rem);
  overflow: hidden;
}
</style>
