<script setup lang="ts">
/**
 * The inbox (docs/plan-inbox-and-presence.md §2.3): Messages' one page, for
 * every role. One list: the records whose thread I follow, the board room and
 * my direct messages, newest first, muted rows last. All and Unread. A row's ⋯
 * has Mark read and Stop following. "New message" starts a direct message for
 * the people who may send one (admins and board members).
 *
 * One request on load (`/api/org/inbox`), plus who each direct message is with
 * when there is one. The badge on Messages is useMessagesUnread's.
 */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import type { InboxRow } from "#core/shared/threads/rules";
import { channelIdOf, filterInbox, followIdOf, type InboxFilter } from "#core/shared/threads/inbox-view";

definePageMeta({ middleware: ["auth", "subscription"], layout: "auth" });

const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { isAdminOfCurrentDomain, isBoardMemberOfCurrentDomain } = useCurrentDomainAccess();
const { isEnabled } = useModules();
const channelUnread = useChannelUnread();
const messagesUnread = useMessagesUnread();
const { peerFor, refreshPeers } = useDirectMessages();

const { data, status, refresh } = await useAsyncData(
  () => `inbox-${selectedOrgId.value}`,
  () =>
    selectedOrgId.value
      ? $fetch<{ rows: InboxRow[]; unread: number }>("/api/org/inbox", { query: { orgId: selectedOrgId.value } })
      : Promise.resolve({ rows: [] as InboxRow[], unread: 0 }),
  { watch: [selectedOrgId], server: false }
);
const pending = computed(() => !data.value && (status.value === "idle" || status.value === "pending"));
const rows = ref<InboxRow[]>([]);
watch(
  data,
  (d) => {
    rows.value = d?.rows ? [...d.rows] : [];
    if (rows.value.some((r) => r.kind === "dm") && selectedOrgId.value) void refreshPeers(selectedOrgId.value);
  },
  { immediate: true }
);

const filter = ref<InboxFilter>("all");
const unreadCount = computed(() => filterInbox(rows.value, "unread").length);
const tabs = computed(() => ({
  modelValue: filter.value,
  items: [
    { value: "all", label: "All" },
    { value: "unread", label: "Unread", count: unreadCount.value },
  ],
}));
const shown = computed(() => filterInbox(rows.value, filter.value));

const canMessage = computed(
  () => isEnabled("channels") && (isAdminOfCurrentDomain.value || isBoardMemberOfCurrentDomain.value)
);
const newOpen = ref(false);
const primary = computed(() =>
  canMessage.value ? { label: "New message", icon: "lucide:square-pen", onSelect: () => (newOpen.value = true), testid: "inbox-new-message" } : undefined
);

const hrefOf = (r: InboxRow) => (r.path ? buildOrgPath(r.kind === "record" ? `${r.path}#comments` : r.path) : null);
const peerOf = (r: InboxRow) => {
  if (r.kind !== "dm") return null;
  const p = peerFor(channelIdOf(r));
  return p ? { name: p.name, avatar: p.avatar } : null;
};

function patch(id: string, change: Partial<InboxRow>) {
  rows.value = rows.value.map((r) => (r.id === id ? { ...r, ...change } : r));
}

/** Opening a row reads it here at once; the record's thread (or the room) writes it. */
function opened(r: InboxRow) {
  if (!r.unread) return;
  // Reading clears "mentioned you" too (POST /api/org/threads/read does the same).
  patch(r.id, { unread: false, mentioned: false });
  const follow = followIdOf(r);
  if (follow) messagesUnread.clearFollow(follow);
}

const saving = useSaving({ rows: true });

async function markRead(r: InboxRow) {
  await saving.run(r.id, async () => {
    try {
      const channel = channelIdOf(r);
      if (channel) await channelUnread.markRead(channel);
      else
        await $fetch("/api/org/threads/read", {
          method: "POST",
          body: { orgId: selectedOrgId.value, target_collection: r.collection, target_id: r.targetId },
        });
      opened(r);
    } catch (e) {
      toast.error(failureReason(e, "Couldn't mark it read"));
    }
  });
}

async function toggleFollow(r: InboxRow) {
  const muted = !r.muted;
  await saving.run(r.id, async () => {
    try {
      const channel = channelIdOf(r);
      if (channel) {
        await $fetch(`/api/hoa/channels/${channel}/mute`, { method: "POST", body: { muted } });
        channelUnread.setMuted(channel, muted);
      } else {
        await $fetch("/api/org/threads/follow", {
          method: "POST",
          body: { orgId: selectedOrgId.value, target_collection: r.collection, target_id: r.targetId, muted },
        });
        const follow = followIdOf(r);
        if (muted && follow) messagesUnread.clearFollow(follow);
      }
      // Muting a record's thread clears what is unread in it; a room keeps its own count.
      patch(r.id, channel ? { muted } : { muted, unread: muted ? false : r.unread, mentioned: muted ? false : r.mentioned });
      toast.success(muted ? "You'll stop getting these" : "Following again");
    } catch (e) {
      toast.error(failureReason(e, muted ? "Couldn't stop following" : "Couldn't follow again"));
    }
  });
}

const onTab = (v: string) => (filter.value = v === "unread" ? "unread" : "all");
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Messages" :primary="primary" :tabs="tabs" @update:tabs="onTab" />

      <div v-if="pending" class="flex justify-center py-16"><div class="spinner-ios" /></div>

      <div v-else-if="status === 'error'" class="ios-card">
        <AppEmptyState icon="lucide:cloud-off" title="Couldn't load your messages" description="Check your connection and try again." size="sm">
          <AppButton variant="outline" @click="refresh()">Try again</AppButton>
        </AppEmptyState>
      </div>

      <AppGroupedList
        v-else
        as="ul"
        :empty="!shown.length"
        :empty-icon="filter === 'unread' ? 'lucide:check-check' : 'lucide:inbox'"
        :empty-title="filter === 'unread' ? 'All caught up' : 'Nothing yet'"
        :empty-description="
          filter === 'unread'
            ? 'Nothing unread.'
            : 'When someone replies on something you\'re part of, it shows up here.'
        "
        data-testid="inbox-list"
      >
        <li v-for="r in shown" :key="r.id">
          <InboxRow
            :row="r"
            :to="hrefOf(r)"
            :peer="peerOf(r)"
            :busy="saving.is(r.id)"
            @open="opened(r)"
            @read="markRead(r)"
            @stop="toggleFollow(r)"
          />
        </li>
      </AppGroupedList>
    </PageContainer>

    <InboxNewMessageSheet v-if="canMessage && selectedOrgId" v-model:open="newOpen" :organization-id="selectedOrgId" />
  </div>
</template>
