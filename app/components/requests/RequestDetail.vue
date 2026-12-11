<script setup lang="ts">
import type { RequestRow } from "#core/app/composables/useRequests";
import { toast } from "vue-sonner";
import {
  getWorkflow,
  getStateMeta,
  availableTransitions,
  requestStateTone,
} from "#core/app/config/requestWorkflows";
import { photosInHtml } from "#core/shared/html-photos";

const props = withDefaults(
  defineProps<{
    request: RequestRow;
    organizationId: string | null;
    isBoard?: boolean;
    isSubmitter?: boolean;
    isAssignee?: boolean;
    /**
     * "area": the manage pages (/manage/inquiries), read and written through
     * the inquiries routes (useInquiries) so a helper or committee holding the
     * area works it with the app's token (docs/spec-delegation.md). The page
     * passes the linked channel it read with the request.
     */
    via?: "directus" | "area";
    channel?: { id: string; name: string; slug: string } | null;
  }>(),
  { isBoard: false, isSubmitter: false, isAssignee: false, via: "directus", channel: null }
);

const emit = defineEmits<{ (e: "updated"): void }>();

const { applyTransition, updateRequest, currentState, createRequest } = useRequests();
const inquiries = useInquiries();
const { buildOrgPath } = useOrgNavigation();
const { isEnabled } = useModules();
const { list: listChannels } = useDirectusItems("hoa_channels");
const access = useCurrentDomainAccess();

const area = computed(() => props.via === "area");
const channelsEnabled = computed(() => isEnabled("channels"));
// On the manage pages a channel is started and read by admins and board
// seats only (/api/hoa/channels/create); a helper or manager who is neither
// keeps the ticket, its task and its thread. Promoting needs the Projects area.
const channelsAllowed = computed(
  () => !area.value || access.isAdminOfCurrentDomain.value || access.isBoardMemberOfCurrentDomain.value
);
const canPromote = computed(() => !area.value || access.canWorkArea("projects"));
// The thread's staff view (moderation, and internal notes from Directus): a
// helper reads it as the member they are; admins, board seats and managers as staff.
const threadAsBoard = computed(
  () => props.isBoard && (!area.value || channelsAllowed.value || access.isPropertyManagerOfCurrentDomain.value)
);
// That helper still keeps the ticket's internal notes: read and posted through
// /api/org/inquiries/:id/notes, behind the request's own gate.
const internalNotesUrl = computed(() =>
  props.isBoard && area.value && !threadAsBoard.value ? `/api/org/inquiries/${props.request.id}/notes` : null
);

const local = ref<RequestRow>({ ...props.request });
watch(
  () => props.request,
  (r) => (local.value = { ...r }),
  { deep: true }
);

const workflow = computed(() => getWorkflow(local.value.type));
const state = computed(() => currentState(local.value));
const stateMeta = computed(() => getStateMeta(local.value.type, state.value));

// The dot follows the state (as the list's does), not the type's colour.
const stateTone = computed(() => requestStateTone(local.value.type, state.value));

// The description's photos open one at a time in a sheet (docs/plan-ux-rollout.md
// W1.4); each <img> becomes a button that names the photo it opens.
const description = computed(() => photosInHtml(local.value.description));
const photoOpen = ref(false);
const photoIndex = ref(0);
const openPhotoFrom = (e: Event) => {
  const el = (e.target as HTMLElement | null)?.closest?.("[data-photo-index]") as HTMLElement | null;
  if (!el) return;
  if (e instanceof KeyboardEvent) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
  }
  photoIndex.value = Number(el.dataset.photoIndex) || 0;
  photoOpen.value = true;
};

const accentClass: Record<string, string> = {
  amber: "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/20 dark:text-amber-200",
  violet: "bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-500/20 dark:text-violet-200",
  red: "bg-red-50 text-red-700 ring-red-200 dark:bg-red-500/20 dark:text-red-200",
  orange: "bg-orange-50 text-orange-700 ring-orange-200 dark:bg-orange-500/20 dark:text-orange-200",
  sky: "bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/20 dark:text-sky-200",
};

const transitions = computed(() =>
  availableTransitions(local.value.type, state.value, {
    isBoard: props.isBoard,
    isSubmitter: props.isSubmitter,
    isAssignee: props.isAssignee,
  })
);

// Metadata fields visible to this viewer (internal ones board-only). A resident
// reads, so a field with nothing in it is left out: a card of dashes ("Location —",
// "Scheduled for —") said nothing, and the card goes when every field is empty.
const metaFields = computed(() =>
  workflow.value.metadata.filter(
    (f) => (!f.internal || props.isBoard) && (props.isBoard || hasMetaValue(props.request.metadata?.[f.key])),
  )
);

const metaEdit = ref<Record<string, any>>({ ...(props.request.metadata || {}) });
watch(
  () => props.request.metadata,
  (m) => (metaEdit.value = { ...(m || {}) }),
  { deep: true }
);
const savingMeta = ref(false);
const transitioning = ref(false);

// Other people by the community's name for them, not their login's
// (core/shared/members/display-name.ts).
const { nameOf } = useMemberNames();
function hasMetaValue(v: unknown): boolean {
  return v !== null && v !== undefined && String(v).trim() !== "";
}

const personName = (p: RequestRow["assigned_to"]) => {
  if (!p || typeof p === "string") return null;
  const n = nameOf(p as any, "");
  return n || null;
};

const doTransition = async (to: string, label: string) => {
  transitioning.value = true;
  try {
    if (area.value) await inquiries.transition(local.value.id, to);
    else await applyTransition(local.value, to, label);
    emit("updated");
  } catch (e: any) {
    if (!area.value) throw e;
    toast.error(e?.data?.message || "Could not change the status");
  } finally {
    transitioning.value = false;
  }
};

const saveMetadata = async () => {
  savingMeta.value = true;
  try {
    if (area.value) await inquiries.saveDetails(local.value.id, metaEdit.value);
    else
      await updateRequest(local.value.id, {
        metadata: { ...(local.value.metadata || {}), ...metaEdit.value },
      } as Partial<RequestRow>);
    emit("updated");
  } catch (e: any) {
    if (!area.value) throw e;
    toast.error(e?.data?.message || "Could not save the details");
  } finally {
    savingMeta.value = false;
  }
};

// A bare "2026-12-10" parses as UTC midnight, the evening before west of Greenwich:
// read it as local midnight so the day shown is the day stored.
const formatDate = (s: string | null | undefined) =>
  s
    ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })
    : "—";

// ── Ticket ↔ channel / task integration (Track D) ──────────────────────────────
const idOf = (v: any): string | null =>
  v == null ? null : typeof v === "string" ? v : (v.id ?? null);

const authorUserId = computed(() => idOf(props.request.submitted_by));
const authorName = computed(() => personName(props.request.submitted_by));

// Linked discussion channel (reverse lookup hoa_channels.request === this ticket).
const linkedChannel = ref<{ id: string; name: string; slug: string } | null>(null);
const loadLinkedChannel = async () => {
  if (!channelsEnabled.value) return;
  if (area.value) {
    linkedChannel.value = props.channel ?? null;
    return;
  }
  try {
    const rows = (await listChannels({
      fields: ["id", "name", "slug"],
      filter: { request: { _eq: props.request.id } },
      limit: 1,
    })) as any[];
    linkedChannel.value = rows?.[0] || null;
  } catch {
    // `request` field may not exist yet (pre-migration) — ignore.
    linkedChannel.value = null;
  }
};
onMounted(loadLinkedChannel);
watch(() => [props.request.id, props.channel], loadLinkedChannel);

const showSpawnDialog = ref(false);
// The linked channel's thread, inline (Phase 7.5): the ticket and its
// conversation on one surface. Mounted only while open, so a closed ticket
// isn't holding a realtime subscription or a presence heartbeat.
const showDiscussion = ref(false);
const inviteAuthor = ref(true);
const spawningChannel = ref(false);
const spawningTask = ref(false);

const doSpawnChannel = async () => {
  spawningChannel.value = true;
  try {
    const slug = `ticket-${props.request.id.slice(0, 8)}`;
    const invite_users =
      inviteAuthor.value && authorUserId.value ? [authorUserId.value] : [];
    const { channel } = await $fetch<{ channel: any }>(
      "/api/hoa/channels/create",
      {
        method: "POST",
        body: {
          organization: props.organizationId,
          name: props.request.title
            ? `Ticket: ${props.request.title}`.slice(0, 80)
            : slug,
          slug,
          description: `Internal discussion for ticket "${props.request.title || slug}".`,
          is_private: false,
          request: props.request.id,
          invite_users,
        },
      }
    );
    toast.success("Discussion channel created");
    showSpawnDialog.value = false;
    await navigateTo(buildOrgPath(`/admin/channels/${channel.slug}`));
  } catch (e: any) {
    toast.error(e?.data?.message || "Failed to create channel");
  } finally {
    spawningChannel.value = false;
  }
};

const spawnTask = async () => {
  spawningTask.value = true;
  try {
    if (area.value) {
      const task = await inquiries.spawnTask(props.request, {
        title: `Follow-up: ${props.request.title || "ticket"}`.slice(0, 100),
        description: props.request.description,
        member: idOf(props.request.member),
        unit: idOf(props.request.unit),
      });
      toast.success("Task created");
      await navigateTo(buildOrgPath(`/manage/inquiries/${task.id}`));
      return;
    }
    const created: any = await createRequest({
      type: "task",
      title: `Follow-up: ${props.request.title || "ticket"}`.slice(0, 100),
      description: props.request.description || undefined,
      member: idOf(props.request.member),
      unit: idOf(props.request.unit),
      parent_request: props.request.id,
    });
    toast.success("Task created");
    await navigateTo(buildOrgPath(`/admin/requests/${created.id}`));
  } catch (e: any) {
    toast.error(e?.data?.message || e?.message || "Failed to create task");
  } finally {
    spawningTask.value = false;
  }
};

// ── Promote to project ────────────────────────────────────────────────────────
const { promoteRequest } = useProjects();
const { isEnabled: moduleEnabled } = useModules();
const projectsEnabled = computed(() => moduleEnabled("projects"));
const linkedProject = computed(() =>
  props.request.project && typeof props.request.project === "object" ? props.request.project : null
);
const promoting = ref(false);
const doPromote = async () => {
  if (promoting.value) return;
  promoting.value = true;
  try {
    const { projectId } = await promoteRequest(props.request.id, {});
    emit("updated");
    await navigateTo(buildOrgPath(`/admin/projects/${projectId}`));
  } catch {
    /* toast surfaced in composable */
  } finally {
    promoting.value = false;
  }
};
</script>

<template>
  <div class="space-y-6">
    <!-- Workflow header -->
    <div class="ios-card p-6">
      <div class="flex items-start gap-4">
        <div
          class="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ring-1"
          :class="accentClass[workflow.accent] || 't-bg-subtle t-text-secondary ring-[var(--theme-border-primary)]'"
        >
          <Icon :name="workflow.icon" class="w-6 h-6" />
        </div>
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-xs font-medium t-text-muted uppercase tracking-wide">
              {{ workflow.label }}
            </span>
            <AppStatusDot :tone="stateTone" :label="stateMeta.label" data-testid="request-state" />
            <AppStatusDot v-if="local.priority === 'urgent'" tone="bad" label="Urgent" />
          </div>
          <h1 class="text-xl font-semibold t-text mt-1">{{ local.title }}</h1>

        </div>
      </div>

      <!-- Description -->
      <!-- Clicks and Enter on a photo open it in the sheet (the photos are buttons). -->
      <div
        v-if="local.description"
        class="request-description prose prose-sm prose-stone dark:prose-invert max-w-none mt-4 pt-4 border-t t-border"
        data-testid="request-description"
        @click="openPhotoFrom"
        @keydown="openPhotoFrom"
        v-html="description.html"
      />

      <!-- Transitions -->
      <div v-if="transitions.length" class="flex flex-wrap gap-2 mt-4 pt-4 border-t t-border">
        <AppButton
          v-for="t in transitions"
          :key="t.to"
          size="sm"
          variant="outline"
          class="rounded-md"
          :disabled="transitioning"
          @click="doTransition(t.to, t.label)"
        >
          {{ t.label }}
        </AppButton>
      </div>

      <!-- Spawn channel / task (board + admin; on the manage pages the task for anyone working the area) -->
      <div
        v-if="isBoard && ((channelsEnabled && channelsAllowed) || area)"
        class="flex flex-wrap gap-2 mt-4 pt-4 border-t t-border"
      >
        <template v-if="channelsEnabled && channelsAllowed">
        <template v-if="linkedChannel">
          <AppButton
            size="sm"
            variant="outline"
            class="rounded-md"
            data-testid="toggle-discussion"
            :aria-expanded="showDiscussion"
            @click="showDiscussion = !showDiscussion"
          >
            <Icon name="lucide:messages-square" class="w-3.5 h-3.5 mr-1" />
            {{ showDiscussion ? "Hide discussion" : "Discussion" }}
          </AppButton>
          <NuxtLink :to="buildOrgPath(`/admin/channels/${linkedChannel.slug}`)">
            <AppButton size="sm" variant="ghost" class="rounded-md t-text-muted" title="Open in Channels">
              <Icon name="lucide:external-link" class="w-3.5 h-3.5" />
              <span class="sr-only">Open in Channels</span>
            </AppButton>
          </NuxtLink>
        </template>
        <AppButton
          v-else
          size="sm"
          variant="outline"
          class="rounded-md"
          :disabled="spawningChannel"
          data-testid="start-channel"
          @click="showSpawnDialog = true"
        >
          <Icon name="lucide:message-square-plus" class="w-3.5 h-3.5 mr-1" />
          Start a channel
        </AppButton>
        </template>
        <AppButton
          size="sm"
          variant="outline"
          class="rounded-md"
          :disabled="spawningTask"
          @click="spawnTask"
        >
          <Icon name="lucide:list-plus" class="w-3.5 h-3.5 mr-1" />
          Spawn task
        </AppButton>
      </div>

      <!-- The linked channel, inline -->
      <div
        v-if="isBoard && channelsEnabled && channelsAllowed && linkedChannel && showDiscussion && organizationId"
        class="mt-4 h-[32rem] ios-card overflow-hidden flex flex-col"
        data-testid="request-discussion"
      >
        <ClientOnly>
          <ChannelsChannelThread
            :organization-id="organizationId"
            :channel-slug="linkedChannel.slug"
            :is-admin="isBoard"
            :can-manage="isBoard"
            embedded
            @back="showDiscussion = false"
            @archived="showDiscussion = false"
            @deleted="((showDiscussion = false), loadLinkedChannel())"
          />
        </ClientOnly>
      </div>

      <!-- Promote to / view linked project (board + admin, projects module on) -->
      <div
        v-if="isBoard && projectsEnabled && canPromote"
        class="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t t-border"
      >
        <NuxtLink v-if="linkedProject" :to="buildOrgPath(`/admin/projects/${linkedProject.id}`)">
          <AppButton size="sm" variant="outline" class="rounded-md">
            <Icon name="lucide:kanban-square" class="w-3.5 h-3.5 mr-1" />
            {{ linkedProject.title || "View project" }}
          </AppButton>
        </NuxtLink>
        <AppButton
          v-else
          size="sm"
          variant="outline"
          class="rounded-md"
          :disabled="promoting"
          @click="doPromote"
        >
          <Icon name="lucide:rocket" class="w-3.5 h-3.5 mr-1" />
          Promote to project
        </AppButton>
      </div>
    </div>

    <!-- Spawn channel dialog -->
    <AppBottomSheet
      v-model:open="showSpawnDialog"
      title="Start a discussion channel"
      description="Creates an internal channel linked to this ticket. Admins and active board members are added automatically."
      size="sm"
    >
      <form id="spawn-channel-form" @submit.prevent="doSpawnChannel">
        <label
          v-if="authorUserId"
          class="flex items-center gap-2 text-sm t-text"
        >
          <input v-model="inviteAuthor" type="checkbox" class="rounded" />
          Invite the ticket author{{ authorName ? ` (${authorName})` : "" }}
        </label>
      </form>
      <template #footer>
          <AppButton
            type="button"
            variant="outline"
            :disabled="spawningChannel"
            @click="showSpawnDialog = false"
          >
            Cancel
          </AppButton>
          <AppButton type="submit" form="spawn-channel-form" :disabled="spawningChannel">
            <Icon
              v-if="spawningChannel"
              name="lucide:loader-2"
              class="w-4 h-4 mr-1 animate-spin"
            />
            Create channel
          </AppButton>
      </template>
    </AppBottomSheet>

    <!-- Details: who, when, and what the request carries, as grouped rows.
         Staff edit the request's own fields in the card under it. -->
    <section class="space-y-2" data-testid="request-details">
      <h2 class="type-section">Details</h2>
      <AppGroupedList as="dl">
        <AppGroupedField v-if="personName(local.submitted_by)" label="From" :value="personName(local.submitted_by)" />
        <AppGroupedField label="Assigned to" :value="personName(local.assigned_to) ?? 'Not assigned yet'" />
        <AppGroupedField v-if="local.due_date" label="Due" :value="formatDate(local.due_date)" />
        <AppGroupedField label="Sent" :value="formatDate(local.date_created)" />
        <template v-if="!isBoard">
          <AppGroupedField
            v-for="field in metaFields"
            :key="field.key"
            :label="field.label"
            :value="field.type === 'date' ? formatDate(request.metadata?.[field.key]) : request.metadata?.[field.key]"
          />
        </template>
      </AppGroupedList>
    </section>

    <!-- Metadata -->
    <div v-if="isBoard && metaFields.length" class="ios-card p-6">
      <h3 class="font-semibold t-text mb-3">Edit details</h3>
      <div class="grid grid-cols-2 gap-4">
        <div v-for="field in metaFields" :key="field.key">
          <label class="block text-xs font-medium t-text-muted mb-1">
            {{ field.label }}
            <span v-if="field.internal" class="text-amber-600">· internal</span>
          </label>
          <textarea
            v-if="field.type === 'textarea'"
            v-model="metaEdit[field.key]"
            rows="2"
            class="w-full px-2.5 py-1.5 border rounded-md bg-background text-sm resize-none"
          />
          <DateInput
            v-else-if="field.type === 'date'"
            v-model="metaEdit[field.key]"
          />
          <AppInput
            v-else
            v-model="metaEdit[field.key]"
            :type="field.type === 'number' || field.type === 'currency' ? 'number' : 'text'"
          />
        </div>
      </div>
      <div class="flex justify-end mt-3">
        <AppButton size="sm" class="rounded-md" :disabled="savingMeta" @click="saveMetadata">
          <Icon v-if="savingMeta" name="lucide:loader-2" class="w-3.5 h-3.5 mr-1 animate-spin" />
          Save details
        </AppButton>
      </div>
    </div>

    <!-- Conversation -->
    <div class="ios-card p-6">
      <CommentsCommentThread
        :target-collection="'hoa_requests'"
        :target-id="request.id"
        :organization-id="organizationId"
        :is-board="threadAsBoard"
        :is-member="true"
        :is-participant="isSubmitter || isAssignee || isBoard"
        :internal-notes-url="internalNotesUrl"
        title="Activity"
        pin-composer
      />
    </div>

    <AppPhotoSheet v-model:open="photoOpen" v-model:index="photoIndex" :photos="description.photos" :title="local.title" />
  </div>
</template>

<style scoped>
.request-description :deep(img[data-photo-index]) {
  cursor: zoom-in;
  border-radius: 0.75rem;
}
.request-description :deep(img[data-photo-index]:focus-visible) {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}
</style>
