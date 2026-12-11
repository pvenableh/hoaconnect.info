<script setup lang="ts">
/**
 * ChannelsWorkspace — the one channels surface, laid out as Earnest's Channels
 * page: a 280px roster (title, New, the rail toggle, Close, then search across
 * every channel and the list) beside the open thread, which carries its own
 * header. With no channel open the right pane says so.
 *
 * Two hosts, one component:
 *   - `/admin/channels` and `/admin/channels/:channel` (the Messages app) render
 *     it full height as an IMMERSIVE page (auth layout with `meta.immersive`:
 *     the page is h-dvh). At 1024px and up the rail slides off by default and
 *     the roster's toggle brings it back (useChannelsRail); Close returns to
 *     the page you came from.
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

// ── The Messages page's own way out (1024px and up) ─────────────────────────
// The rail is away by default here, so the roster offers it back, and Close
// returns to the page you came from: remembered on the way in, since moving
// between channels pushes history of its own. A direct load has nowhere to go
// back to, so the community's home.
const { widthClass, measured } = useWidthClass();
const desktop = computed(() => !props.embedded && measured.value && widthClass.value === "wide");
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
        <div v-if="!embedded" class="flex items-center justify-between gap-2 mb-3">
          <h1 class="text-lg font-semibold truncate">Messages</h1>
          <div class="flex items-center gap-1 shrink-0">
            <AppButton v-if="isAdmin" size="sm" class="h-8 gap-1.5" @click="showCreateModal = true">
              <Icon name="lucide:plus" class="w-3.5 h-3.5" />
              New
            </AppButton>
            <AppButton
              v-if="desktop"
              size="icon-sm"
              variant="ghost"
              :aria-label="railHidden ? 'Show the app rail' : 'Hide the app rail'"
              :title="railHidden ? 'Show the app rail' : 'Hide the app rail'"
              :aria-pressed="!railHidden"
              data-rail-toggle
              @click="toggleRail"
            >
              <Icon :name="railHidden ? 'lucide:panel-bottom-open' : 'lucide:panel-bottom-close'" class="w-4 h-4" />
            </AppButton>
            <AppButton
              v-if="desktop"
              size="icon-sm"
              variant="ghost"
              aria-label="Close Messages"
              title="Close Messages"
              data-messages-close
              @click="close"
            >
              <Icon name="lucide:x" class="w-4 h-4" />
            </AppButton>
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
/* Embedded in the Communications hub: a fixed-height card rather than the
   viewport, so the page around it still scrolls. */
.channels-workspace--embedded {
  height: min(70vh, 40rem);
  border-radius: var(--radius-xl, 1rem);
  overflow: hidden;
}
</style>
