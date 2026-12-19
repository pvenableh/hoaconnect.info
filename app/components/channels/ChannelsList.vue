<script setup lang="ts">
import type { HoaChannel } from "#core/types/directus";
import { toast } from "vue-sonner";
import { isDmSlug } from "#core/shared/channels/rules";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  organizationId: string;
  selectedChannelSlug?: string;
  isAdmin?: boolean;
  /**
   * In the Messages roster (ChannelsWorkspace), whose own header carries the
   * title and New: no header here, and Earnest's quiet empty state.
   */
  bare?: boolean;
}>();

const emit = defineEmits<{
  (e: "select", channel: HoaChannel): void;
  (e: "create"): void;
}>();

// Main list shows published (non-archived) channels for the org.
const channelFilter = computed(() => ({
  organization: { _eq: props.organizationId },
  status: { _eq: "published" },
}));

const CHANNEL_FIELDS = [
  "id",
  "name",
  "slug",
  "description",
  "is_private",
  "is_default",
  "is_pinned",
  "status",
  "category",
  "date_created",
  // The entity a channel already points at doubles as its folder when no
  // explicit category is set — see entityFolder below.
  "request.id",
  "request.title",
  "project.id",
  "project.title",
  "vendor.id",
  "vendor.name",
];

// Fetch channels for the organization
const { data: channels, isLoading, error, refresh } = useRealtimeSubscription<HoaChannel>(
  "hoa_channels",
  CHANNEL_FIELDS,
  channelFilter,
  "name"
);
/** A reread keeps the list on screen; another community starts over. */
const firstLoad = useFirstLoad(isLoading, () => props.organizationId);

// Per-channel unread badges. Shared state with the thread and the dock, so the
// number on a row and the number on the app icon cannot disagree.
const unread = useChannelUnread();
unread.watchLive();
onMounted(() => unread.refresh());
// Phones: Mark read and Mute on a swipe or the row's ⋯, each with Undo (W2.1).
// A read held for its Undo window already shows as read, at every width.
const quick = useChannelQuickActions();
const unreadFor = (c: HoaChannel) => quick.countFor(c.id);
const unreadLabel = (c: HoaChannel) => {
  const n = unreadFor(c);
  return n > 99 ? "99+" : String(n);
};

// Latest-activity ordering: most-recently-active channel first (Slack-like).
// We aggregate the max message timestamp per channel; channels with no messages
// fall back to their creation date.
const { aggregate } = useDirectusItems("hoa_channel_messages");
const { list: listArchivedChannels, update: updateChannel } = useDirectusItems("hoa_channels");
const activity = ref<Record<string, string>>({});

const loadActivity = async () => {
  try {
    const rows = (await aggregate({
      aggregate: { max: ["date_created"] },
      groupBy: ["channel"],
      filter: { status: { _eq: "published" } },
    })) as any[];
    const map: Record<string, string> = {};
    for (const r of rows || []) {
      const cid = typeof r.channel === "string" ? r.channel : r.channel?.id;
      const ts = r.max?.date_created;
      if (cid && ts) map[cid] = ts;
    }
    activity.value = map;
  } catch {
    // Non-fatal: fall back to name order.
  }
};
onMounted(loadActivity);
watch(channels, loadActivity);

const lastActivity = (c: HoaChannel): string =>
  activity.value[c.id] || (c as any).date_created || "";

const byActivityDesc = (a: HoaChannel, b: HoaChannel) =>
  lastActivity(b).localeCompare(lastActivity(a));

// ── Folders ──────────────────────────────────────────────────────────────────
// A channel's folder is either the `category` someone typed, or — failing that
// — the thing it is already about. HOA channels can be spawned from a request,
// attached to a project, or opened with a vendor, and those FKs are a better
// default grouping than none: a roster of twenty channels named after tickets
// is a roster nobody scans. An explicit category always wins, so any channel
// can be filed anywhere regardless of what it links to.
const nameOf = (v: any, key: "title" | "name"): string | null =>
  v && typeof v === "object" ? (v[key] ?? null) : null;

const entityFolder = (c: any): string | null =>
  nameOf(c.project, "title") ||
  nameOf(c.request, "title") ||
  nameOf(c.vendor, "name") ||
  null;

const folderOf = (c: any): string | null => {
  const explicit = typeof c.category === "string" ? c.category.trim() : "";
  return explicit || entityFolder(c);
};

interface FolderRow {
  type: "subheader" | "channel";
  name?: string;
  ch?: HoaChannel;
}

/**
 * Split a set of channels into ungrouped rows first, then folder sub-groups —
 * flattened into one list so the template renders in a single pass instead of
 * nesting two v-fors.
 */
const foldered = (list: HoaChannel[]): FolderRow[] => {
  const top: HoaChannel[] = [];
  const folders = new Map<string, { name: string; recency: string; channels: HoaChannel[] }>();

  for (const ch of list) {
    const folder = folderOf(ch);
    if (!folder) {
      top.push(ch);
      continue;
    }
    if (!folders.has(folder)) folders.set(folder, { name: folder, recency: "", channels: [] });
    const f = folders.get(folder)!;
    f.channels.push(ch);
    const act = lastActivity(ch);
    if (act > f.recency) f.recency = act;
  }

  top.sort(byActivityDesc);
  const cats = [...folders.values()].sort(
    (a, b) => b.recency.localeCompare(a.recency) || a.name.localeCompare(b.name)
  );
  for (const c of cats) c.channels.sort(byActivityDesc);

  return [
    ...top.map((ch) => ({ type: "channel" as const, ch })),
    ...cats.flatMap((c) => [
      { type: "subheader" as const, name: c.name },
      ...c.channels.map((ch) => ({ type: "channel" as const, ch })),
    ]),
  ];
};

// ── Direct messages ──────────────────────────────────────────────────────────
// A DM is a private two-person channel (slug `dm-…`). It lives under "Direct",
// titled with the OTHER person, and never in Pinned/Public/Private.
const { peerFor, refreshPeers } = useDirectMessages();
onMounted(() => refreshPeers(props.organizationId));
watch(() => props.organizationId, (id) => refreshPeers(id));
const isDm = (c: HoaChannel) => isDmSlug(c.slug);
const dmTitle = (c: HoaChannel) => peerFor(c.id)?.name || "Direct message";
const directChannels = computed(() =>
  ((channels.value?.filter((c) => isDm(c as HoaChannel)) || []) as HoaChannel[])
    .slice()
    .sort(byActivityDesc)
);
// A new DM arrives over the realtime list before we know who it is with.
watch(
  () => directChannels.value.map((c) => c.id).join(","),
  () => {
    if (directChannels.value.some((c) => !peerFor(c.id))) void refreshPeers(props.organizationId);
  }
);
const ordinary = (c: any) => !isDmSlug(c.slug);

// Pinned channels float to the top (sorted among themselves by latest activity,
// deliberately unfoldered — a pin is a "keep this one in reach" override).
const pinnedChannels = computed(() =>
  ((channels.value?.filter((c) => (c as any).is_pinned && ordinary(c)) || []) as HoaChannel[])
    .slice()
    .sort(byActivityDesc)
);

const publicRows = computed(() =>
  foldered(
    (channels.value?.filter((c) => !c.is_private && !(c as any).is_pinned && ordinary(c)) || []) as HoaChannel[]
  )
);

const privateRows = computed(() =>
  foldered(
    (channels.value?.filter((c) => c.is_private && !(c as any).is_pinned && ordinary(c)) || []) as HoaChannel[]
  )
);

const hasAnyChannel = computed(
  () =>
    !!(
      pinnedChannels.value.length ||
      publicRows.value.length ||
      privateRows.value.length ||
      directChannels.value.length
    )
);

// ── Move to folder (admins) ──────────────────────────────────────────────────
const knownFolders = computed(() =>
  [
    ...new Set(
      (channels.value || [])
        .map((c: any) => (typeof c.category === "string" ? c.category.trim() : ""))
        .filter(Boolean)
    ),
  ].sort((a, b) => a.localeCompare(b))
);

const moveTarget = ref<HoaChannel | null>(null);
const moveValue = ref("");
const saving = useSaving();

const openMove = (ch: HoaChannel) => {
  moveTarget.value = ch;
  moveValue.value = ((ch as any).category || "").trim();
};

const saveMove = async () => {
  const ch = moveTarget.value;
  if (!ch) return;
  await saving.run(async () => {
    try {
      await updateChannel(ch.id, { category: moveValue.value.trim() || null } as any);
      await refresh();
      moveTarget.value = null;
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't move the channel"));
    }
  });
};

// Archived channels — lazy-loaded when the section is expanded.
const showArchived = ref(false);
const archived = ref<HoaChannel[]>([]);
const archivedLoaded = ref(false);
const loadArchived = async () => {
  try {
    archived.value = (await listArchivedChannels({
      fields: CHANNEL_FIELDS,
      filter: {
        organization: { _eq: props.organizationId },
        status: { _eq: "archived" },
      },
      sort: ["name"],
      limit: -1,
    })) as HoaChannel[];
  } catch {
    archived.value = [];
  } finally {
    archivedLoaded.value = true;
  }
};
watch(showArchived, (open) => {
  if (open && !archivedLoaded.value) loadArchived();
});

const selectChannel = (channel: HoaChannel) => {
  emit("select", channel);
};

// ── Phones (W2.1) ───────────────────────────────────────────────────────────
// Below 768 px the roster is the whole page: grouped inset lists, one per
// section and folder, each row a link that pushes into its thread. The
// two-pane roster above that keeps its compact rows.
const { isCompact } = useWidthClass();
const { buildOrgPath } = useOrgNavigation();
const hrefOf = (c: HoaChannel) => buildOrgPath(`/admin/channels/${c.slug}`);
const quickOf = (c: HoaChannel) => ({ id: c.id, name: isDm(c) ? dmTitle(c) : `#${c.name}` });

interface PhoneGroup {
  folder: string | null;
  channels: HoaChannel[];
}
interface PhoneSection {
  key: string;
  title: string;
  icon: (c: HoaChannel) => string;
  groups: PhoneGroup[];
  movable: boolean;
}

/** Folder rows back into groups: the ungrouped channels, then one group per folder. */
const groupsOf = (rows: FolderRow[]): PhoneGroup[] => {
  const groups: PhoneGroup[] = [];
  for (const row of rows) {
    if (row.type === "subheader") groups.push({ folder: row.name ?? "", channels: [] });
    else if (row.ch) {
      if (!groups.length) groups.push({ folder: null, channels: [] });
      groups[groups.length - 1]!.channels.push(row.ch);
    }
  }
  return groups.filter((g) => g.channels.length);
};

const phoneSections = computed<PhoneSection[]>(() =>
  [
    {
      key: "pinned",
      title: "Pinned",
      icon: (c: HoaChannel) => (c.is_private ? "lucide:lock" : "lucide:hash"),
      groups: [{ folder: null, channels: pinnedChannels.value }],
      movable: false,
    },
    { key: "public", title: "Channels", icon: () => "lucide:hash", groups: groupsOf(publicRows.value), movable: true },
    { key: "private", title: "Private", icon: () => "lucide:lock", groups: groupsOf(privateRows.value), movable: true },
    {
      key: "direct",
      title: "Direct messages",
      icon: () => "lucide:at-sign",
      groups: [{ folder: null, channels: directChannels.value }],
      movable: false,
    },
  ].filter((sec) => sec.groups.some((g) => g.channels.length))
);

const phoneTitle = (c: HoaChannel) => (isDm(c) ? dmTitle(c) : c.name);
const phoneMeta = (c: HoaChannel) => (c.is_default && !isDm(c) ? "Default channel" : undefined);
</script>

<template>
  <div class="channels-list">
    <!-- Header -->
    <div v-if="!bare" class="flex items-center justify-between px-3 py-2">
      <h2 class="text-sm font-semibold t-text-muted uppercase tracking-wide">
        Channels
      </h2>
      <AppButton
        v-if="props.isAdmin"
        variant="ghost"
        size="sm"
        class="h-6 w-6 p-0"
        @click="emit('create')"
      >
        <Icon name="lucide:plus" class="w-4 h-4" />
      </AppButton>
    </div>

    <!-- Loading State -->
    <div v-if="firstLoad" class="px-3 space-y-2">
      <div
        v-for="n in 4"
        :key="n"
        class="h-8 t-bg-subtle rounded animate-pulse"
      />
    </div>

    <!-- Error State -->
    <div v-else-if="error" class="px-3 py-4 text-center">
      <p class="text-sm text-destructive mb-2">Failed to load channels</p>
      <p class="text-xs t-text-muted mb-3">{{ error }}</p>
      <AppButton variant="outline" size="sm" @click="refresh">
        <Icon name="lucide:refresh-cw" class="w-4 h-4 mr-1" />
        Retry
      </AppButton>
    </div>

    <!-- Channels List -->
    <div v-else :class="isCompact ? 'space-y-5' : 'space-y-4'">
      <!-- Phones: grouped lists with swipe rows (W2.1) -->
      <template v-if="isCompact">
        <section
          v-for="sec in phoneSections"
          :key="sec.key"
          class="space-y-2"
          :data-testid="`channels-phone-${sec.key}`"
        >
          <h3 class="type-meta px-4">{{ sec.title }}</h3>
          <template v-for="(g, gi) in sec.groups" :key="g.folder ?? `top-${gi}`">
            <p v-if="g.folder" class="type-meta flex items-center gap-1.5 px-4 pt-1">
              <Icon name="lucide:folder" class="size-3 shrink-0" />
              <span class="truncate">{{ g.folder }}</span>
            </p>
            <AppSwipeList class="ios-card overflow-hidden divide-y">
              <ChannelsChannelPhoneRow
                v-for="ch in g.channels"
                :key="ch.id"
                :title="phoneTitle(ch)"
                :icon="sec.icon(ch)"
                :meta="phoneMeta(ch)"
                :to="hrefOf(ch)"
                :unread="unreadFor(ch)"
                :muted="quick.isMuted(ch.id)"
                :selected="selectedChannelSlug === ch.slug"
                :can-move="sec.movable && !!props.isAdmin"
                @read="quick.markRead(quickOf(ch))"
                @mute="quick.toggleMute(quickOf(ch))"
                @move="openMove(ch)"
              />
            </AppSwipeList>
          </template>
        </section>
      </template>

      <template v-else>
        <!-- Pinned Channels -->
        <div v-if="pinnedChannels.length">
          <div class="flex items-center gap-2 px-3 py-1 text-xs font-medium t-text-muted uppercase">
            <Icon name="lucide:pin" class="w-3 h-3" />
            Pinned
          </div>
          <div class="space-y-0.5">
            <div
              v-for="channel in pinnedChannels"
              :key="channel.id"
              class="channel-row group"
            >
              <!-- allow-shape: a channel row in the roster -->
              <!-- allow-raw-button: a channel row in the roster -->
              <button
                class="w-full flex items-center gap-2 px-3 py-1.5 text-left rounded-md transition-colors"
                :class="[
                  selectedChannelSlug === channel.slug
                    ? 'bg-primary/10 text-primary font-medium'
                    : 't-text-secondary hover:t-bg-subtle',
                ]"
                @click="selectChannel(channel)"
              >
                <Icon
                  :name="channel.is_private ? 'lucide:lock' : 'lucide:hash'"
                  class="w-4 h-4 shrink-0 opacity-50"
                />
                <span class="truncate text-sm" :class="unreadFor(channel) ? 'font-semibold t-text' : ''">
                  {{ channel.name }}
                </span>
                <span v-if="unreadFor(channel)" class="channel-badge ml-auto">{{ unreadLabel(channel) }}</span>
                <Icon v-else name="lucide:pin" class="w-3 h-3 ml-auto shrink-0 opacity-40" />
              </button>
            </div>
          </div>
        </div>

        <!-- Public Channels (ungrouped first, then folders) -->
        <div v-if="publicRows.length" class="space-y-0.5">
          <template v-for="(row, i) in publicRows" :key="row.ch?.id || `h-${i}`">
            <div
              v-if="row.type === 'subheader'"
              class="flex items-center gap-1.5 px-3 pt-2 pb-1 text-[11px] font-medium t-text-muted"
            >
              <Icon name="lucide:folder" class="w-3 h-3 shrink-0" />
              <span class="truncate">{{ row.name }}</span>
            </div>
            <div v-else-if="row.ch" class="channel-row group">
              <!-- allow-shape: a channel row in the roster -->
              <!-- allow-raw-button: a channel row in the roster -->
              <button
                class="w-full flex items-center gap-2 px-3 py-1.5 text-left rounded-md transition-colors"
                :class="[
                  selectedChannelSlug === row.ch.slug
                    ? 'bg-primary/10 text-primary font-medium'
                    : 't-text-secondary hover:t-bg-subtle',
                ]"
                @click="selectChannel(row.ch)"
              >
                <Icon name="lucide:hash" class="w-4 h-4 shrink-0 opacity-50" />
                <span class="truncate text-sm" :class="unreadFor(row.ch) ? 'font-semibold t-text' : ''">
                  {{ row.ch.name }}
                </span>
                <span v-if="unreadFor(row.ch)" class="channel-badge ml-auto">{{ unreadLabel(row.ch) }}</span>
                <span v-else-if="row.ch.is_default" class="ml-auto type-meta t-text-muted">default</span>
              </button>
              <!-- allow-raw-button: a hover action inside a channel row -->
              <button
                v-if="props.isAdmin"
                class="channel-row__action"
                title="Move to folder"
                @click.stop="openMove(row.ch)"
              >
                <Icon name="lucide:folder-input" class="w-3.5 h-3.5" />
              </button>
            </div>
          </template>
        </div>

        <!-- Private Channels -->
        <div v-if="privateRows.length">
          <div class="flex items-center gap-2 px-3 py-1 text-xs font-medium t-text-muted uppercase">
            <Icon name="lucide:lock" class="w-3 h-3" />
            Private
          </div>
          <div class="space-y-0.5">
            <template v-for="(row, i) in privateRows" :key="row.ch?.id || `ph-${i}`">
              <div
                v-if="row.type === 'subheader'"
                class="flex items-center gap-1.5 px-3 pt-2 pb-1 text-[11px] font-medium t-text-muted"
              >
                <Icon name="lucide:folder" class="w-3 h-3 shrink-0" />
                <span class="truncate">{{ row.name }}</span>
              </div>
              <div v-else-if="row.ch" class="channel-row group">
                <!-- allow-shape: a channel row in the roster -->
                <!-- allow-raw-button: a channel row in the roster -->
                <button
                  class="w-full flex items-center gap-2 px-3 py-1.5 text-left rounded-md transition-colors"
                  :class="[
                    selectedChannelSlug === row.ch.slug
                      ? 'bg-primary/10 text-primary font-medium'
                      : 't-text-secondary hover:t-bg-subtle',
                  ]"
                  @click="selectChannel(row.ch)"
                >
                  <Icon name="lucide:lock" class="w-4 h-4 shrink-0 opacity-50" />
                  <span class="truncate text-sm" :class="unreadFor(row.ch) ? 'font-semibold t-text' : ''">
                    {{ row.ch.name }}
                  </span>
                  <span v-if="unreadFor(row.ch)" class="channel-badge ml-auto">{{ unreadLabel(row.ch) }}</span>
                </button>
                <!-- allow-raw-button: a hover action inside a channel row -->
                <button
                  v-if="props.isAdmin"
                  class="channel-row__action"
                  title="Move to folder"
                  @click.stop="openMove(row.ch)"
                >
                  <Icon name="lucide:folder-input" class="w-3.5 h-3.5" />
                </button>
              </div>
            </template>
          </div>
        </div>

        <!-- Direct messages -->
        <div v-if="directChannels.length" data-testid="channels-direct">
          <div class="flex items-center gap-2 px-3 py-1 text-xs font-medium t-text-muted uppercase">
            <Icon name="lucide:message-circle" class="w-3 h-3" />
            Direct
          </div>
          <div class="space-y-0.5">
            <div v-for="channel in directChannels" :key="channel.id" class="channel-row group">
              <!-- allow-shape: a channel row in the roster -->
              <!-- allow-raw-button: a channel row in the roster -->
              <button
                class="w-full flex items-center gap-2 px-3 py-1.5 text-left rounded-md transition-colors"
                :class="[
                  selectedChannelSlug === channel.slug
                    ? 'bg-primary/10 text-primary font-medium'
                    : 't-text-secondary hover:t-bg-subtle',
                ]"
                @click="selectChannel(channel)"
              >
                <Icon name="lucide:at-sign" class="w-4 h-4 shrink-0 opacity-50" />
                <span class="truncate text-sm" :class="unreadFor(channel) ? 'font-semibold t-text' : ''">
                  {{ dmTitle(channel) }}
                </span>
                <span v-if="unreadFor(channel)" class="channel-badge ml-auto">{{ unreadLabel(channel) }}</span>
              </button>
            </div>
          </div>
        </div>

      </template>

      <!-- Empty State -->
      <div v-if="!hasAnyChannel && bare">
        <AppEmptyState icon="lucide:hash" title="No channels yet" size="sm">
          <template v-if="props.isAdmin" #actions>
            <AppButton size="sm" variant="outline" @click="emit('create')">
              <Icon name="lucide:plus" />
              New Channel
            </AppButton>
          </template>
        </AppEmptyState>
      </div>
      <div v-else-if="!hasAnyChannel">
        <AppEmptyState
          icon="lucide:message-square-plus"
          title="Start your community's channels"
          :steps="[
            'Create a channel for each topic',
            'Invite members to join',
            'Post updates and answer questions',
          ]"
          size="sm"
        >
          <template v-if="props.isAdmin" #actions>
            <AppButton @click="emit('create')">
              <Icon name="lucide:plus" />
              Create Channel
            </AppButton>
          </template>
        </AppEmptyState>
      </div>

      <!-- Archived (collapsible) -->
      <div class="pt-1">
        <!-- allow-raw-button: the Archived disclosure heading -->
        <button
          class="w-full flex items-center gap-2 px-3 py-1.5 text-xs font-medium t-text-muted uppercase hover:t-text"
          @click="showArchived = !showArchived"
        >
          <Icon
            :name="showArchived ? 'lucide:chevron-down' : 'lucide:chevron-right'"
            class="w-3.5 h-3.5"
          />
          Archived
          <span v-if="archivedLoaded && archived.length" class="ml-1 normal-case">({{ archived.length }})</span>
        </button>
        <div v-if="showArchived" class="space-y-0.5">
          <!-- allow-shape: a channel row in the roster -->
          <!-- allow-raw-button: a channel row in the roster -->
          <button
            v-for="channel in archived"
            :key="channel.id"
            class="w-full flex items-center gap-2 px-3 py-1.5 text-left rounded-md transition-colors"
            :class="selectedChannelSlug === channel.slug ? 'bg-primary/10 text-primary font-medium' : 't-text-muted hover:t-bg-subtle'"
            @click="selectChannel(channel)"
          >
            <Icon name="lucide:archive" class="w-4 h-4 shrink-0 opacity-50" />
            <span class="truncate text-sm">{{ channel.name }}</span>
          </button>
          <p
            v-if="archivedLoaded && !archived.length"
            class="px-3 py-2 text-xs t-text-muted"
          >
            No archived channels.
          </p>
        </div>
      </div>
    </div>

    <!-- Move to folder -->
    <AppBottomSheet
      :open="!!moveTarget"
      :title="`Move #${moveTarget?.name ?? ''}`"
      description="Group this channel under a folder in the sidebar. Leave it empty to ungroup it."
      size="sm"
      @update:open="(v: boolean) => { if (!v) moveTarget = null; }"
    >
      <form id="move-channel-form" :ref="saving.root" @submit.prevent="saveMove">
        <AppInput v-model="moveValue" list="channel-folders" placeholder="Folder name" />
        <datalist id="channel-folders">
          <option v-for="f in knownFolders" :key="f" :value="f" />
        </datalist>
      </form>
      <template #footer>
        <AppButton type="button" variant="outline" @click="moveTarget = null">Cancel</AppButton>
        <AppButton type="submit" form="move-channel-form" :saving="saving.is()">Move</AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
@reference "#core/app/assets/css/tailwind.css";

.channel-row {
  position: relative;
}
/* The folder action sits over the row's trailing edge and only appears on
   hover/focus, so the roster stays a list of names rather than a list of
   controls. Hidden entirely on touch, where there is no hover to reveal it —
   the channel header's menu is the path there. */
.channel-row__action {
  position: absolute;
  top: 50%;
  right: 0.35rem;
  transform: translateY(-50%);
  display: none;
  align-items: center;
  justify-content: center;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 9999px;
  color: var(--theme-text-muted);
  background: var(--theme-bg-elevated, transparent);
}
@media (hover: hover) {
  .channel-row:hover .channel-row__action,
  .channel-row__action:focus-visible {
    display: inline-flex;
  }
  .channel-row__action:hover {
    color: var(--theme-text);
  }
}

.channel-badge {
  flex-shrink: 0;
  min-width: 1.25rem;
  padding: 0 0.3rem;
  border-radius: 9999px;
  background: hsl(var(--primary));
  color: hsl(var(--primary-foreground));
  font-size: 0.625rem;
  font-weight: 700;
  line-height: 1.25rem;
  text-align: center;
}
</style>
