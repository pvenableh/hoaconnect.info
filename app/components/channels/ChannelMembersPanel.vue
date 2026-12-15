<script setup lang="ts">
import { fullName } from "#core/shared/members/display-name";
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  channelId: string;
  organizationId: string;
  isPrivate?: boolean;
  canManage?: boolean;
}>();

const isOpen = defineModel<boolean>("open", { default: false });

const { list: listChannelMembers } = useDirectusItems("hoa_channel_members");
const { list: listMembers } = useDirectusItems("hoa_members");
const { user } = useDirectusAuth();

const members = ref<any[]>([]);
const orgMembers = ref<any[]>([]);
const loading = ref(true);
/** Only an opening draws the spinner: the reread after a change keeps the rows. */
const firstLoad = useFirstLoad(loading, () => `${props.channelId}:${isOpen.value}`);
const query = ref("");
/** Keyed by the person, so two rows can save side by side; `mute` is the switch. */
const saving = useSaving({ rows: true });

/**
 * The caller's own notification setting for this channel.
 *
 * `notifications_enabled` has been honoured by `channel-unread.ts` since Phase 3
 * — a muted channel reports its own count but is left out of the total — and
 * until now nothing in the app could set it.
 *
 * Defaults to unmuted when there is no membership row, which is the honest
 * reading: an admin who sees this channel org-wide has no row until they
 * interact with it, and no row has never meant "muted". The endpoint creates
 * the row on the first toggle.
 */
const muted = ref(false);
const unread = useChannelUnread();

const loadMembers = async () => {
  loading.value = true;
  try {
    members.value = (await listChannelMembers({
      fields: [
        "id",
        "role",
        "hoa_member",
        "notifications_enabled",
        "user.id",
        "user.first_name",
        "user.last_name",
        "user.email",
        "user.avatar",
      ],
      filter: { channel: { _eq: props.channelId } },
      sort: ["role", "date_created"],
      limit: -1,
    })) as any[];
    const mine = members.value.find((m) => m.user?.id && m.user.id === user.value?.id);
    // `!== false` rather than a truthy test: the column is nullable, and a null
    // there means "never set", which is not muted.
    muted.value = mine ? mine.notifications_enabled === false : false;
  } catch (e) {
    console.error("Error loading channel members:", e);
  } finally {
    loading.value = false;
  }
};

const loadOrgMembers = async () => {
  if (!props.canManage) return;
  try {
    orgMembers.value = (await listMembers({
      fields: [
        "id",
        "first_name",
        "last_name",
        "user.id",
        "user.first_name",
        "user.last_name",
        "user.email",
        "user.avatar",
      ],
      filter: {
        _and: [
          { organization: { _eq: props.organizationId } },
          { status: { _eq: "active" } },
        ],
      },
      sort: ["first_name"],
      limit: -1,
    })) as any[];
  } catch (e) {
    console.error("Error loading org members:", e);
  }
};

const memberUserIds = computed(
  () => new Set(members.value.map((m) => m.user?.id).filter(Boolean))
);

// Org members not already in the channel, filtered by the search query.
const invitable = computed(() => {
  const q = query.value.trim().toLowerCase();
  return orgMembers.value
    .filter((m) => m.user && !memberUserIds.value.has(m.user.id))
    .filter((m) => {
      if (!q) return true;
      const name = `${orgMemberName(m)} ${m.user.email || ""}`.toLowerCase();
      return name.includes(q);
    })
    .slice(0, 25);
});

// Other people by the community's name for them, not their login's
// (core/shared/members/display-name.ts).
const { nameOf } = useMemberNames();
const displayName = (u: any) => (u ? nameOf(u, u.email || "Unknown") : "Unknown");
/** A picker row is the membership itself: its own name first. */
const orgMemberName = (om: any) => fullName(om) || displayName(om.user);

const invite = async (orgMember: any) => {
  if (!orgMember.user?.id) return;
  await saving.run(orgMember.user.id, async () => {
    try {
      await $fetch("/api/hoa/channels/invite", {
        method: "POST",
        body: {
          channel: props.channelId,
          user: orgMember.user.id,
          hoa_member: orgMember.id,
        },
      });
      toast.success(`Added ${displayName(orgMember.user)}`);
      await loadMembers();
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to add member"));
    }
  });
};

const toggleMute = async (next: boolean) => {
  await saving.run("mute", async () => {
    const previous = muted.value;
    muted.value = next; // optimistic — the switch should not lag the tap
    try {
      await $fetch(`/api/hoa/channels/${props.channelId}/mute`, {
        method: "POST",
        body: { muted: next },
      });
      toast.success(next ? "Notifications muted" : "Notifications on");
      // The roster's Mute / Unmute reads the shared unread state (W2.1).
      unread.setMuted(props.channelId, next);
      await loadMembers();
    } catch (e: any) {
      muted.value = previous;
      toast.error(failureReason(e, "Couldn't change notifications"));
    }
  });
};

const removeMember = async (member: any) => {
  await saving.run(member.user?.id || member.id, async () => {
    try {
      await $fetch("/api/hoa/channels/remove-member", {
        method: "POST",
        body: { id: member.id },
      });
      toast.success("Removed from channel");
      await loadMembers();
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to remove member"));
    }
  });
};

watch(isOpen, (open) => {
  if (open) {
    query.value = "";
    loadMembers();
    loadOrgMembers();
  }
});
</script>

<template>
  <!-- A sheet (W2.2): the large detent on a phone, a centred dialog at the desk. -->
  <AppBottomSheet
    v-model:open="isOpen"
    title="Channel members"
    :description="
      canManage ? 'Add or remove people who can see this channel.' : 'People who can see this channel.'
    "
    size="md"
  >
    <div class="space-y-4" data-testid="channel-members-sheet">
      <p v-if="isPrivate" class="type-meta inline-flex items-center gap-1">
        <Icon name="lucide:lock" class="size-3" /> Private channel
      </p>

      <!-- Your own notification setting for this channel. Above the roster on
           purpose: this row is about you, everything below it is about other
           people, and a personal setting filed under a list of names is one
           nobody finds. -->
      <div class="ios-card flex items-center justify-between gap-3 px-3 py-2.5">
        <div class="flex items-center gap-2.5 min-w-0">
          <Icon
            :name="muted ? 'lucide:bell-off' : 'lucide:bell'"
            class="w-4 h-4 shrink-0 t-text-muted"
          />
          <div class="min-w-0">
            <p class="text-sm t-text">Notifications</p>
            <p class="text-xs t-text-muted">
              {{
                muted
                  ? "Muted — new messages still show a count here, but never in your badge."
                  : "New messages count towards your unread badge."
              }}
            </p>
          </div>
        </div>
        <AppSwitch
          :model-value="!muted"
          :disabled="saving.is('mute')"
          aria-label="Channel notifications"
          @update:model-value="toggleMute(!$event)"
        />
      </div>

      <!-- Current members -->
      <div class="space-y-1 md:max-h-60 md:overflow-y-auto">
        <div v-if="firstLoad" class="py-6 flex justify-center">
          <div class="spinner-ios" />
        </div>
        <div
          v-for="m in members"
          :key="m.id"
          class="flex items-center justify-between gap-2 py-1.5"
        >
          <div class="flex items-center gap-2 min-w-0">
            <div
              class="w-8 h-8 rounded-full t-bg-subtle flex items-center justify-center text-xs font-medium shrink-0"
            >
              {{ (displayName(m.user)[0] || "?").toUpperCase() }}
            </div>
            <div class="min-w-0">
              <p class="text-sm t-text truncate">{{ displayName(m.user) }}</p>
              <p class="text-xs t-text-muted truncate">{{ m.user?.email }}</p>
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span
              class="text-xs font-medium px-2 py-0.5 rounded-md t-bg-subtle t-text-muted capitalize"
              >{{ m.role || "member" }}</span
            >
            <AppButton
              variant="ghost"
              size="icon"
              class="size-11 md:size-8 t-bg-subtle hover:opacity-80 disabled:opacity-40"
              v-if="canManage"
              :disabled="saving.is(m.user?.id || m.id)"
              title="Remove from channel"
              :aria-label="`Remove ${displayName(m.user)} from channel`"
              @click="removeMember(m)"
            >
              <span v-if="saving.is(m.user?.id || m.id)" class="spinner-ios spinner-ios--sm" aria-hidden="true" />
              <Icon v-else name="lucide:x" class="w-4 h-4" />
            </AppButton>
          </div>
        </div>
        <p v-if="!loading && !members.length" class="text-sm t-text-muted py-4 text-center">
          No members yet.
        </p>
      </div>

      <!-- Invite picker -->
      <div v-if="canManage" class="border-t t-border pt-3 space-y-2">
        <AppInput v-model="query" placeholder="Search members to add…" />
        <div class="space-y-1 md:max-h-48 md:overflow-y-auto">
          <!-- allow-shape: a member row in the invite picker -->
          <!-- allow-raw-button: a member row in the invite picker -->
          <button
            v-for="om in invitable"
            :key="om.id"
            class="w-full flex items-center justify-between gap-2 min-h-11 py-1.5 px-2 rounded-lg hover:t-bg-subtle text-left disabled:opacity-40"
            :disabled="saving.is(om.user?.id)"
            @click="invite(om)"
          >
            <div class="flex items-center gap-2 min-w-0">
              <div
                class="w-8 h-8 rounded-full t-bg-subtle flex items-center justify-center text-xs font-medium shrink-0"
              >
                {{ (orgMemberName(om)[0] || "?").toUpperCase() }}
              </div>
              <div class="min-w-0">
                <p class="text-sm t-text truncate">{{ orgMemberName(om) }}</p>
                <p class="text-xs t-text-muted truncate">{{ om.user?.email }}</p>
              </div>
            </div>
            <span v-if="saving.is(om.user?.id)" class="spinner-ios spinner-ios--sm" aria-hidden="true" />
            <Icon v-else name="lucide:plus" class="w-4 h-4 t-text-muted shrink-0" />
          </button>
          <p
            v-if="!invitable.length"
            class="text-sm t-text-muted py-3 text-center"
          >
            No members to add.
          </p>
        </div>
      </div>
    </div>
  </AppBottomSheet>
</template>
