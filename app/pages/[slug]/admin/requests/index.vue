<script setup lang="ts">
/**
 * Requests, the staff queue (docs/plan-ux-rollout.md W7.1, 2.9 Queues).
 * - `Open · Mine · Waiting` with counts; what has waited longest past its SLA first.
 * - Phones: swipe right Assign (the person sheet), left Close (instant, written
 *   after the 6 s Undo window, so Undo writes nothing); both in the row's ⋯.
 *   `Select` (header ⋯) or a long press → the selection bar with Assign and
 *   Close (its confirm names the count). Filters and status in a sheet, with chips.
 *   A row opens the request's page.
 * - The desk: rows open the slide-over, a checkbox per row with a bulk bar,
 *   inline filters, and the board with its drag-to-person strip at 1024 px up.
 */
import type { RequestRow } from "#core/app/composables/useRequests";
import type { RequestAssignee } from "#core/app/composables/useRequestQueueActions";
import type { SelectionAction } from "~/components/App/selection";
import { useLongPress } from "#core/app/composables/useLongPress";
import { getWorkflow, requestTypeList } from "#core/app/config/requestWorkflows";
import { closeTargetOf } from "#core/shared/requests/managed";
import { idOf, inTab, isFinished, orderQueue, tabCounts, type QueueTab } from "#core/shared/requests/queue";

definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});

const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { list } = useRequests();

const basePath = computed(() => buildOrgPath("/admin/requests"));

// List or board: remembered per person (D4); the list is the default, and the
// board shows from 1024 px only.
const view = ref<string>("table");
onMounted(() => {
  try {
    const saved = localStorage.getItem("requests-view-v1");
    if (saved === "board" || saved === "table") view.value = saved;
  } catch {
    /* private mode: stay on the table */
  }
});
watch(view, (v) => {
  try {
    localStorage.setItem("requests-view-v1", v);
  } catch {
    /* not saved */
  }
});

const typeFilter = ref<string>("all");
const statusFilter = ref<string>("open");
const showNew = ref(false);
// "+ New → New Request" and Spotlight land here with ?new=request.
useCreateIntent("request", () => {
  showNew.value = true;
});

const { data: requests, status, refresh } = await useAsyncData(
  `admin-requests-${selectedOrgId.value}`,
  () => list({}, ["-date_updated"]),
  { watch: [selectedOrgId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
// A refresh with rows already shown (the one after the panel closes) keeps them:
// swapping in the skeleton flashed the list and replaced the row focus returns to.
const pending = computed(
  () => !requests.value && (status.value === "idle" || status.value === "pending")
);

// ── The queue (docs/plan-ux-rollout.md W7.1, 2.9 Queues) ─────────────────────
const { user } = useDirectusAuth();
const me = computed(() => user.value?.id ?? null);
const phone = useMediaQuery("(max-width: 767.98px)");
// The board and its drag-to-person strip are a desk tool: 1024 px and up.
const wide = useMediaQuery("(min-width: 1024px)");
const showBoard = computed(() => wide.value && view.value === "board");

const actions = useRequestQueueActions({ orgId: selectedOrgId, onCommitted: () => refresh() });
watch(requests, (rows) => actions.settle((rows || []).filter((r) => !isFinished(r)).map((r) => r.id)));

const filtered = computed(() => {
  let rows = actions.view(requests.value || []);
  if (typeFilter.value !== "all") rows = rows.filter((r) => r.type === typeFilter.value);
  if (statusFilter.value === "open") rows = rows.filter((r) => !isFinished(r));
  else if (statusFilter.value === "resolved") rows = rows.filter((r) => isFinished(r));
  return rows;
});
const tab = ref<QueueTab>("open");
const counts = computed(() => tabCounts(filtered.value, me.value));
const TAB_LABELS: Record<QueueTab, string> = { open: "Open", mine: "Mine", waiting: "Waiting" };
const tabItems = computed(() =>
  (["open", "mine", "waiting"] as const).map((t) => ({ value: t, label: TAB_LABELS[t], count: counts.value[t] }))
);
// What has waited longest past its SLA leads.
const queue = computed(() => orderQueue(filtered.value.filter((r) => inTab(r, tab.value, me.value))));

// Filters: a sheet on the phone (with chips), inline selects at the desk.
const filterOpen = ref(false);
const STATUS_LABELS: Record<string, string> = { open: "Open", resolved: "Resolved", all: "All" };
const chips = computed(() => [
  ...(statusFilter.value !== "open" ? [{ key: "status", label: STATUS_LABELS[statusFilter.value] ?? statusFilter.value }] : []),
  ...(typeFilter.value !== "all" ? [{ key: "type", label: getWorkflow(typeFilter.value).label }] : []),
]);
function removeChip(key: string) {
  if (key === "status") statusFilter.value = "open";
  if (key === "type") typeFilter.value = "all";
}

// ── Assign (the person sheet) and Close (instant, Undo) ─────────────────────
const assignFor = ref<RequestRow[]>([]);
const assignOpen = ref(false);
const assignTitle = computed(() =>
  assignFor.value.length === 1 ? `Assign ${assignFor.value[0]!.title || "request"}` : `Assign ${assignFor.value.length} requests`
);
const assignCurrent = computed(() => (assignFor.value.length === 1 ? idOf(assignFor.value[0]!.assigned_to) : undefined));
// Set when the selection asked: a pick then leaves selection.
let assignFromSelection = false;
function askAssign(rows: RequestRow[], fromSelection = false) {
  if (!rows.length) return;
  assignFromSelection = fromSelection;
  assignFor.value = rows;
  assignOpen.value = true;
}
async function onPick(person: RequestAssignee | null) {
  await actions.assign(assignFor.value, person);
  if (assignFromSelection) leaveSelection();
}
const swipe = (r: RequestRow) => ({
  leading: [{ label: "Assign", icon: "lucide:user-plus", tone: "accent" as const, opensSheet: true, run: () => askAssign([r]) }],
  trailing: closeTargetOf(r) ? [{ label: "Close", icon: "lucide:circle-check", tone: "neutral" as const, run: () => actions.close(r) }] : [],
});

// ── Selection: the phone's bar and the desk's checkboxes, one set ──────────
const selectedIds = ref(new Set<string>());
const selecting = ref(false);
const selectedRows = computed(() => queue.value.filter((r) => selectedIds.value.has(r.id)));
function toggle(r: RequestRow) {
  const next = new Set(selectedIds.value);
  if (next.has(r.id)) next.delete(r.id);
  else next.add(r.id);
  selectedIds.value = next;
}
const noun = { one: "request", other: "requests" };
const bulkActions: SelectionAction[] = [
  { label: "Assign", icon: "lucide:user-plus", testid: "requests-assign-selected", run: () => askAssign(selectedRows.value, true) },
  {
    label: "Close",
    icon: "lucide:circle-check",
    testid: "requests-close-selected",
    confirm: (n) => ({
      title: `Close ${n === 1 ? "1 request" : `${n} requests`}?`,
      body: "Each moves to Closed at once, and residents are told their request is closed.",
      confirmLabel: "Close",
    }),
    run: async () => {
      await actions.closeMany(selectedRows.value.filter((r) => closeTargetOf(r)));
      leaveSelection();
    },
  },
];
const { confirm } = useConfirm();
async function deskBulk(a: SelectionAction) {
  const n = selectedRows.value.length;
  if (!n) return;
  const ask = a.confirm?.(n);
  if (ask && !(await confirm(ask))) return;
  await a.run();
}
function enterSelection(r?: RequestRow) {
  selecting.value = true;
  if (r) selectedIds.value = new Set([r.id]);
}
function leaveSelection() {
  selecting.value = false;
  selectedIds.value = new Set();
}
watch(queue, (list) => {
  const live = new Set(list.map((r) => r.id));
  if ([...selectedIds.value].some((id) => !live.has(id))) selectedIds.value = new Set([...selectedIds.value].filter((id) => live.has(id)));
});
watch(phone, (p) => !p && (selecting.value = false));
const press = useLongPress(
  (el) => {
    const r = queue.value.find((x) => x.id === el.getAttribute("data-request-id"));
    if (r) enterSelection(r);
  },
  { match: (t) => t.closest("[data-request-id]"), enabled: () => phone.value && !selecting.value }
);
const headerMore = computed(() => [
  ...(phone.value && !selecting.value && queue.value.length
    ? [{ label: "Select", icon: "lucide:circle-check", testid: "requests-select", onSelect: () => enterSelection() }]
    : []),
  { label: "Website leads", icon: "lucide:globe", to: buildOrgPath("/admin/leads") },
  { label: "Teams", icon: "lucide:users", to: buildOrgPath("/admin/teams") },
]);

const onCreated = async (id: string) => {
  showNew.value = false;
  await refresh();
  navigateTo(`${basePath.value}/${id}`);
};

// Rows open in the slide-over panel; re-fetch when it closes so any status
// transitions made inside the panel land back in the list.
const route = useRoute();
watch(
  () => route.query.slide,
  (now, was) => {
    if (was && !now) refresh();
  }
);
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Requests"
        :primary="{ label: 'New request', icon: 'lucide:plus', onSelect: () => (showNew = !showNew) }"
        :more="headerMore"
      />

      <!--
        Requests is where the dock now lands. The list says what is in the
        queue; this says whether the queue is being worked. Deliberately reads
        the UNFILTERED set — the health of the queue is not a property of the
        filter you happen to have on.
      -->
      <AdminRequestsGlance :requests="requests || []" :loading="pending" />

      <!-- New request inline -->
      <AppBottomSheet v-model:open="showNew" title="New request">
        <RequestsRequestForm
          staff
          :organization-id="selectedOrgId"
          :allowed-types="['maintenance','arc','violation','complaint','task']"
          @created="onCreated"
          @cancel="showNew = false"
        />
      </AppBottomSheet>

      <div class="space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <AppTabLine v-model="tab" class="flex-1 min-w-0" :items="tabItems" label="Which requests" data-testid="requests-tabs" />
          <!-- Phone: one Filter button and its chips. CSS swaps the two forms, so the
               server's render (no width) and the client's agree at hydration. -->
          <div class="contents md:hidden">
          <AppFilterSheet
            v-model:open="filterOpen"
            :chips="chips"
            @remove="removeChip"
            @clear="(statusFilter = 'open'), (typeFilter = 'all')"
          >
            <div class="space-y-1.5">
              <Label for="requests-status" class="type-label t-text-muted">Status</Label>
              <Select v-model="statusFilter">
                <AppSelectTrigger id="requests-status" class="w-full rounded-md"><SelectValue /></AppSelectTrigger>
                <AppSelectContent>
                  <SelectItem value="open">Open</SelectItem>
                  <SelectItem value="resolved">Resolved</SelectItem>
                  <SelectItem value="all">All</SelectItem>
                </AppSelectContent>
              </Select>
            </div>
            <div class="space-y-1.5">
              <Label for="requests-type" class="type-label t-text-muted">Type</Label>
              <Select v-model="typeFilter">
                <AppSelectTrigger id="requests-type" class="w-full rounded-md"><SelectValue /></AppSelectTrigger>
                <AppSelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  <SelectItem v-for="t in requestTypeList" :key="t.type" :value="t.type">{{ t.label }}</SelectItem>
                </AppSelectContent>
              </Select>
            </div>
          </AppFilterSheet>
          </div>
          <!-- The desk: inline selects, and the board from 1024 px. -->
          <div class="hidden md:flex flex-1 items-center gap-2">
            <Select v-model="statusFilter">
              <AppSelectTrigger class="w-28 shrink-0 rounded-md" aria-label="Status">
                <SelectValue />
              </AppSelectTrigger>
              <AppSelectContent>
                <SelectItem value="open">Open</SelectItem>
                <SelectItem value="resolved">Resolved</SelectItem>
                <SelectItem value="all">All</SelectItem>
              </AppSelectContent>
            </Select>
            <Select v-model="typeFilter">
              <AppSelectTrigger class="w-48 rounded-md" aria-label="Type">
                <SelectValue />
              </AppSelectTrigger>
              <AppSelectContent>
                <SelectItem value="all">All types</SelectItem>
                <SelectItem v-for="t in requestTypeList" :key="t.type" :value="t.type">{{ t.label }}</SelectItem>
              </AppSelectContent>
            </Select>
            <div class="ml-auto hidden lg:block">
              <AppTabLine
                v-model="view"
                class="shrink-0"
                label="View"
                data-testid="requests-view"
                :items="[{ value: 'table', label: 'List' }, { value: 'board', label: 'Board' }]"
              />
            </div>
          </div>
        </div>

        <!-- The desk's bulk bar. -->
        <div v-if="!phone && selectedRows.length" class="flex items-center gap-3 ios-card px-4 py-2" data-testid="requests-bulk-bar">
          <span class="type-meta t-text-muted tabular-nums" aria-live="polite">{{ selectedRows.length }} selected</span>
          <AppButton v-for="a in bulkActions" :key="a.label" size="sm" :variant="a.label === 'Assign' ? 'default' : 'outline'" @click="deskBulk(a)">{{ a.label }}</AppButton>
          <AppButton size="sm" variant="ghost" @click="selectedIds = new Set()">Clear</AppButton>
        </div>

        <RequestsRequestBoard
          v-if="showBoard && queue.length"
          :requests="queue"
          :base-path="basePath"
          :org-id="selectedOrgId"
          @moved="refresh"
          @assign="(r: RequestRow, p: RequestAssignee) => actions.assign([r], p)"
          @ask-assign="(r: RequestRow) => askAssign([r])"
        />
        <div
          v-else
          @pointerdown="press.onPointerdown"
          @pointermove="press.onPointermove"
          @pointerup="press.onPointerup"
          @pointercancel="press.onPointercancel"
          @click.capture="press.onClickCapture"
          @contextmenu="press.onContextmenu"
        >
          <RequestsRequestList
            :requests="queue"
            :base-path="basePath"
            :loading="pending"
            :filtered="!!requests?.length"
            panel
            panel-mode="board"
            queue
            :swipe="swipe"
            :selecting="selecting"
            :selected="selectedIds"
            selectable
            @toggle="toggle"
          >
            <template #empty-actions>
              <AppButton class="rounded-md" @click="showNew = true">New Request</AppButton>
            </template>
          </RequestsRequestList>
          <div v-if="selecting" class="h-20" aria-hidden="true" />
        </div>
      </div>
    </PageContainer>

    <AppSelectionBar
      v-if="phone && selecting"
      :count="selectedRows.length"
      :noun="noun"
      :actions="bulkActions"
      :more="
        selectedRows.length < queue.length
          ? [{ label: 'Select All', icon: 'lucide:list-checks', onSelect: () => (selectedIds = new Set(queue.map((r) => r.id))) }]
          : [{ label: 'Deselect All', icon: 'lucide:list-x', onSelect: () => (selectedIds = new Set()) }]
      "
      @done="leaveSelection"
    />

    <RequestsAssignSheet v-model:open="assignOpen" :org-id="selectedOrgId" :title="assignTitle" :current="assignCurrent" @pick="onPick" />
  </div>
</template>
