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
import { sanitizeRichText } from "#core/shared/rich-text";
import { closeTargetOf } from "#core/shared/requests/managed";
import type { RequestAssignee } from "#core/app/composables/useRequestQueueActions";
import { REQUEST_KEYS } from "#core/shared/shortcuts";
import { failureReason } from "#core/shared/failure-reason";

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
const description = computed(() => photosInHtml(sanitizeRichText(local.value.description)));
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
/** The details sheet. */
const savingMeta = useSaving();
/** A status move: its state is the key. */
const moving = useSaving();
/** Channel, task and project, one at a time. */
const making = useSaving();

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

/** True once the move is written. */
const doTransition = (to: string, label: string) =>
  moving.run(to, async () => {
    try {
      if (area.value) await inquiries.transition(local.value.id, to);
      else await applyTransition(local.value, to, label);
      // The new state shows while the host rereads the request.
      local.value = { ...local.value, metadata: { ...(local.value.metadata || {}), workflow_state: to } };
      emit("updated");
      return true;
    } catch (e: any) {
      toast.error(failureReason(e, "Could not change the status"));
      return false;
    }
  });

// ── Staff: status and assignee as sheets, details edited in a sheet, Reply
// (docs/plan-ux-rollout.md W7.2). Assign and Close write through the inquiries
// routes on both staff pages, as the queue does (useRequestQueueActions).
const actions = useRequestQueueActions({ orgId: () => props.organizationId, onCommitted: () => emit("updated") });
const statusOpen = ref(false);
const assignOpen = ref(false);
const detailsOpen = ref(false);
const assignedId = computed(() => idOf(local.value.assigned_to));
const closeTarget = computed(() => closeTargetOf(local.value));
// Close is offered when no workflow move already lands on the closed state.
const canClose = computed(() => props.isBoard && !!closeTarget.value && !transitions.value.some((t) => t.to === closeTarget.value));
// Closed inside the Undo window: the record already says so.
const closing = computed(() => actions.held.value.has(local.value.id));
const shownStateLabel = computed(() => (closing.value ? getStateMeta(local.value.type, closeTarget.value).label : stateMeta.value.label));
const shownStateTone = computed(() => (closing.value ? requestStateTone(local.value.type, closeTarget.value) : stateTone.value));
const filledMeta = computed(() => metaFields.value.filter((f) => hasMetaValue(local.value.metadata?.[f.key])));

async function pickStatus(to: string, label: string) {
  if (await doTransition(to, label)) statusOpen.value = false;
}
/** Close (the status sheet's row, the `c` key): instant, written after the Undo window. */
function closeRequest() {
  statusOpen.value = false;
  if (!canClose.value || closing.value) return;
  actions.close(local.value);
}
const assigning = useSaving();
async function onAssign(p: RequestAssignee | null) {
  await assigning.run(
    async () => {
      // The new name stays while the host rereads the request.
      if (await actions.assign([local.value], p))
        local.value = { ...local.value, assigned_to: (p ? { id: p.id, first_name: p.name } : null) as RequestRow["assigned_to"] };
    },
    { choice: p?.name ?? null },
  );
}
const saveDetailsSheet = () =>
  savingMeta.run(async () => {
    try {
      if (area.value) await inquiries.saveDetails(local.value.id, metaEdit.value);
      else
        await updateRequest(local.value.id, {
          metadata: { ...(local.value.metadata || {}), ...metaEdit.value },
        } as Partial<RequestRow>);
      emit("updated");
      detailsOpen.value = false;
      toast.success("Details saved");
    } catch (e: any) {
      toast.error(failureReason(e, "Could not save the details"));
    }
  });

// Reply: the pinned composer. The record's `r` key and its verb land here (W7.5).
const thread = ref<{ focusComposer: (internal?: boolean) => void } | null>(null);
function focusReply(internal?: boolean) {
  thread.value?.focusComposer(internal);
}
function openAssign() {
  if (props.isBoard) assignOpen.value = true;
}
defineExpose({ focusReply, openAssign, closeRequest });

// The desk's keys in a request (W7.5): r Reply, a Assign, c Close. Staff only,
// never while typing (bare keys), and not while one of this record's sheets or the ⌘/ list is up.
const shortcutsSheet = useShortcutsSheet();
const keysLive = () =>
  props.isBoard && !statusOpen.value && !assignOpen.value && !detailsOpen.value && !shortcutsSheet.isOpen.value;
useShortcuts([
  { ...REQUEST_KEYS.reply, when: keysLive, run: () => focusReply() },
  { ...REQUEST_KEYS.assign, when: keysLive, run: openAssign },
  { ...REQUEST_KEYS.close, when: () => keysLive() && canClose.value && !closing.value, run: closeRequest },
]);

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

const doSpawnChannel = async () => {
  await making.run("channel", async () => {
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
      toast.error(failureReason(e, "Failed to create channel"));
    }
  });
};

const spawnTask = async () => {
  await making.run("task", async () => {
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
      toast.error(failureReason(e, "Failed to create task"));
    }
  });
};

// ── Promote to project ────────────────────────────────────────────────────────
const { promoteRequest } = useProjects();
const { isEnabled: moduleEnabled } = useModules();
const projectsEnabled = computed(() => moduleEnabled("projects"));
const paymentsEnabled = computed(() => moduleEnabled("payments"));
const linkedProject = computed(() =>
  props.request.project && typeof props.request.project === "object" ? props.request.project : null
);
const doPromote = async () => {
  await making.run("project", async () => {
    try {
      const { projectId } = await promoteRequest(props.request.id, {});
      emit("updated");
      await navigateTo(buildOrgPath(`/admin/projects/${projectId}`));
    } catch {
      /* toast surfaced in composable */
    }
  });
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
            <AppStatusDot :tone="shownStateTone" :label="shownStateLabel" data-testid="request-state" />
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

      <!-- Transitions: a resident's own moves. Staff move it from the Status sheet. -->
      <div v-if="transitions.length && !isBoard" class="flex flex-wrap gap-2 mt-4 pt-4 border-t t-border">
        <AppButton
          v-for="t in transitions"
          :key="t.to"
          size="sm"
          variant="outline"
          :saving="moving.is(t.to)"
          :disabled="moving.active.value"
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
            data-testid="toggle-discussion"
            :aria-expanded="showDiscussion"
            @click="showDiscussion = !showDiscussion"
          >
            <Icon name="lucide:messages-square" class="w-3.5 h-3.5 mr-1" />
            {{ showDiscussion ? "Hide discussion" : "Discussion" }}
          </AppButton>
          <NuxtLink :to="buildOrgPath(`/admin/channels/${linkedChannel.slug}`)">
            <AppButton size="icon-sm" variant="ghost" class="t-text-muted" title="Open in Channels">
              <Icon name="lucide:external-link" class="w-3.5 h-3.5" />
              <span class="sr-only">Open in Channels</span>
            </AppButton>
          </NuxtLink>
        </template>
        <AppButton
          v-else
          size="sm"
          variant="outline"
          :disabled="making.active.value"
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
          :saving="making.is('task')"
          saving-label="Creating…"
          :disabled="making.active.value"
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
          <AppButton size="sm" variant="outline">
            <Icon name="lucide:kanban-square" class="w-3.5 h-3.5 mr-1" />
            {{ linkedProject.title || "View project" }}
          </AppButton>
        </NuxtLink>
        <AppButton
          v-else
          size="sm"
          variant="outline"
          :saving="making.is('project')"
          saving-label="Creating…"
          :disabled="making.active.value"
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
      <form id="spawn-channel-form" :ref="making.root" @submit.prevent="doSpawnChannel">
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
            @click="showSpawnDialog = false"
          >
            Cancel
          </AppButton>
          <AppButton type="submit" form="spawn-channel-form" :saving="making.is('channel')" saving-label="Creating…">
            Create channel
          </AppButton>
      </template>
    </AppBottomSheet>

    <!-- Staff (W7.2): where it stands and who has it, each a sheet; the
         request's fields as grouped rows, edited together in a sheet. -->
    <section v-if="isBoard" class="space-y-2" data-testid="request-details">
      <h2 class="type-section">Details</h2>
      <AppGroupedList as="ul" aria-label="Status and assignee">
        <li>
          <AppGroupedRow button title="Status" :trailing="shownStateLabel" data-testid="request-status-row" @click="statusOpen = true" />
        </li>
        <li>
          <AppGroupedRow
            button
            title="Assigned to"
            :trailing="assigning.choice('save', personName(local.assigned_to)) ?? 'Not assigned'"
            :disabled="assigning.is()"
            data-testid="request-assign-row"
            @click="assignOpen = true"
          >
            <template v-if="assigning.is()" #trailing><span class="spinner-ios spinner-ios--sm" role="status" aria-label="Saving" /></template>
          </AppGroupedRow>
        </li>
      </AppGroupedList>
      <AppGroupedList as="dl">
        <AppGroupedField v-if="personName(local.submitted_by)" label="From" :value="personName(local.submitted_by)" />
        <AppGroupedField v-if="local.due_date" label="Due" :value="formatDate(local.due_date)" />
        <AppGroupedField label="Sent" :value="formatDate(local.date_created)" />
        <AppGroupedField
          v-for="field in filledMeta"
          :key="field.key"
          :label="field.internal ? `${field.label} · internal` : field.label"
          :value="field.type === 'date' ? formatDate(local.metadata?.[field.key]) : local.metadata?.[field.key]"
        />
      </AppGroupedList>
      <AppGroupedList v-if="metaFields.length" as="ul">
        <li>
          <AppGroupedRow button accent icon="lucide:pencil" title="Edit details" data-testid="request-edit-details" @click="detailsOpen = true" />
        </li>
      </AppGroupedList>
    </section>

    <!-- A resident: who, when, and what the request carries, as grouped rows. -->
    <section v-else class="space-y-2" data-testid="request-details">
      <h2 class="type-section">Details</h2>
      <AppGroupedList as="dl">
        <AppGroupedField v-if="personName(local.submitted_by)" label="From" :value="personName(local.submitted_by)" />
        <AppGroupedField label="Assigned to" :value="personName(local.assigned_to) ?? 'Not assigned yet'" />
        <AppGroupedField v-if="local.due_date" label="Due" :value="formatDate(local.due_date)" />
        <AppGroupedField label="Sent" :value="formatDate(local.date_created)" />
        <AppGroupedField
          v-for="field in metaFields"
          :key="field.key"
          :label="field.label"
          :value="field.type === 'date' ? formatDate(request.metadata?.[field.key]) : request.metadata?.[field.key]"
        />
      </AppGroupedList>
    </section>

    <!-- A violation's fines (spec-payments-desk §6.2): staff only; the card hides for anyone who may not see them. -->
    <ClientOnly v-if="isBoard && local.type === 'violation' && paymentsEnabled">
      <PaymentRequestFines :org-id="organizationId" :request-id="local.id" :request-title="local.title" @added="emit('updated')" />
    </ClientOnly>

    <template v-if="isBoard">
      <!-- Status: the workflow's moves from here, and Close. -->
      <AppBottomSheet v-model:open="statusOpen" title="Status" :description="`Now: ${shownStateLabel}`" :confirm-discard="false">
        <AppGroupedList :ref="moving.root" as="ul" aria-label="Move to" data-testid="request-status-sheet">
          <li v-for="t in transitions" :key="t.to">
            <AppGroupedRow
              button
              :title="t.label"
              :meta="getStateMeta(local.type, t.to).label"
              :data-saving="moving.is(t.to) || undefined"
              @click="pickStatus(t.to, t.label)"
            >
              <template v-if="moving.is(t.to)" #trailing><span class="spinner-ios spinner-ios--sm" aria-hidden="true" /></template>
            </AppGroupedRow>
          </li>
          <li v-if="canClose">
            <AppGroupedRow button icon="lucide:circle-check" title="Close request" :meta="getStateMeta(local.type, closeTarget).label" data-testid="request-close" @click="closeRequest" />
          </li>
          <li v-if="!transitions.length && !canClose" class="px-4 py-3 type-meta t-text-muted">No moves from here.</li>
        </AppGroupedList>
      </AppBottomSheet>

      <RequestsAssignSheet
        v-model:open="assignOpen"
        :org-id="organizationId"
        :title="`Assign ${local.title || 'request'}`"
        :current="assignedId"
        @pick="onAssign"
      />

      <!-- Edit details: the workflow's fields, internal ones marked. -->
      <AppBottomSheet v-model:open="detailsOpen" title="Edit details">
        <form id="request-details-form" :ref="savingMeta.root" class="grid grid-cols-1 sm:grid-cols-2 gap-4 p-1" data-testid="request-details-form" @submit.prevent="saveDetailsSheet">
          <div v-for="field in metaFields" :key="field.key" class="space-y-1.5">
            <Label :for="`meta-${field.key}`" class="type-label t-text-muted">
              {{ field.label }}<span v-if="field.internal"> · internal</span>
            </Label>
            <AppTextarea v-if="field.type === 'textarea'" :id="`meta-${field.key}`" v-model="metaEdit[field.key]" rows="2" />
            <DateInput v-else-if="field.type === 'date'" :id="`meta-${field.key}`" v-model="metaEdit[field.key]" />
            <AppInput
              v-else
              :id="`meta-${field.key}`"
              v-model="metaEdit[field.key]"
              :type="field.type === 'number' || field.type === 'currency' ? 'number' : 'text'"
            />
          </div>
        </form>
        <template #footer>
          <AppButton type="button" variant="outline" @click="detailsOpen = false">Cancel</AppButton>
          <AppButton type="submit" form="request-details-form" :saving="savingMeta.is()" data-testid="request-details-save">
            Save details
          </AppButton>
        </template>
      </AppBottomSheet>
    </template>

    <!-- Conversation -->
    <div class="ios-card p-6">
      <CommentsCommentThread
        ref="thread"
        :reply="isBoard"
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
