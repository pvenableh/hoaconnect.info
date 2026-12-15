<script setup lang="ts">
/**
 * Profile changes waiting on a reviewer (admin / PM-directory): names,
 * phones, mailing addresses, vehicles, pets and owners' leases.
 *
 * Phone-first (docs/plan-ux-rollout.md W6.2, §2.3, §2.9 Queues):
 * - Each row says who and what changed ("Mailing address → 12 Elm St").
 * - Phones: swipe right Approve (instant, written after the 6 s Undo
 *   window, so Undo writes nothing), swipe left Decline (opens the sheet
 *   for the reason). Both are in the row's ⋯. A tap opens the change in a
 *   sheet with Approve and Decline. `Select` (header ⋯) or a long press
 *   enters selection; `Approve selected` confirms with the count.
 * - The desk (768 px up): a table with a checkbox column and the change's
 *   before → after beside it; j / k move, Enter opens, x selects.
 *
 * Light middleware so Property Managers (not just admins) can reach it; the
 * server gates the data to reviewers and answers 403 otherwise, shown as a
 * clean "not authorized" state.
 */
import type { SwipeAction } from "#core/app/composables/useSwipeRow";
import type { DataTableColumn } from "~/components/App/DataTable.vue";
import type { SelectionAction } from "~/components/App/selection";
import { useLongPress } from "#core/app/composables/useLongPress";
import { LIST_KEYS, stepRow } from "#core/shared/shortcuts";
import { approvalAge } from "#core/shared/money/approval-order";
import {
  changeLabel,
  changeLine,
  memberName,
  type ChangeRequestRow,
} from "#core/shared/units/profile-change-summary";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

type Row = ChangeRequestRow & { id: string };

const { selectedOrgId } = await useSelectedOrg();
const { listRequests, requestDocumentUrl } = useChangeRequests();

const denied = ref(false);
const { data, status, refresh } = await useAsyncData(
  () => `approvals-${selectedOrgId.value}`,
  async () => {
    try {
      return await listRequests("pending");
    } catch (e: any) {
      if (e?.statusCode === 403 || e?.response?.status === 403) denied.value = true;
      else throw e;
      return { scope: "pending", requests: [] };
    }
  },
  { watch: [selectedOrgId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

const decider = useProfileChangeDecide({ orgId: selectedOrgId, onCommitted: () => refresh() });
watch(data, (d) => decider.settle((d?.requests ?? []).map((r: any) => String(r.id))));
// Oldest first: what has waited longest leads (§2.9).
const requests = computed<Row[]>(() =>
  decider.view(((data.value?.requests || []) as Row[]).slice().sort((a, b) => String(a.date_created ?? "").localeCompare(String(b.date_created ?? ""))))
);

const phone = useMediaQuery("(max-width: 767.98px)");
const age = (r: Row) => approvalAge(r.date_created);

// ── Open one: a sheet on the phone, the side panel at the desk ──────────────
const openId = ref<string | null>(null);
const open = computed(() => requests.value.find((r) => r.id === openId.value) ?? null);
const previewOpen = ref(false);
function show(r: Row) {
  openId.value = r.id;
  if (phone.value) previewOpen.value = true;
}
watch(requests, (list) => {
  if (openId.value && !list.some((r) => r.id === openId.value)) {
    openId.value = null;
    previewOpen.value = false;
  }
});
// The desk shows the first change when none is picked.
const shown = computed(() => open.value ?? (phone.value ? null : requests.value[0] ?? null));

// ── Decide ──────────────────────────────────────────────────────────────────
function approve(r: Row) {
  previewOpen.value = false;
  decider.approve(r);
}
const declining = ref<Row | null>(null);
const reason = ref("");
const declineSaving = useSaving();
function askDecline(r: Row) {
  previewOpen.value = false;
  reason.value = "";
  declining.value = r;
}
async function confirmDecline() {
  const r = declining.value;
  if (!r) return;
  await declineSaving.run(async () => {
    if (await decider.decline(r, reason.value)) declining.value = null;
  });
}

const swipeLeading = (r: Row): SwipeAction[] => [{ label: "Approve", icon: "lucide:check", tone: "accent", run: () => approve(r) }];
const swipeTrailing = (r: Row): SwipeAction[] => [{ label: "Decline", icon: "lucide:x", tone: "danger", opensSheet: true, run: () => askDecline(r) }];

// ── Selection: phone bar and desk checkboxes, one set ──────────────────────
const selectedIds = ref(new Set<string>());
const selecting = ref(false);
const selectedRows = computed(() => requests.value.filter((r) => selectedIds.value.has(r.id)));
const isSelected = (r: Row) => selectedIds.value.has(r.id);
function toggle(r: Row) {
  const next = new Set(selectedIds.value);
  if (next.has(r.id)) next.delete(r.id);
  else next.add(r.id);
  selectedIds.value = next;
}
const noun = { one: "change", other: "changes" };
const bulkActions: SelectionAction[] = [
  {
    label: "Approve Selected",
    icon: "lucide:check-check",
    testid: "approve-selected",
    // Approving a lease can send its tenant an invitation: always confirmed, with the count.
    confirm: (n) => ({
      title: `Approve ${n === 1 ? "1 change" : `${n} changes`}?`,
      body: "Each is applied to the resident's record at once. An approved lease invites its tenant.",
      confirmLabel: "Approve",
    }),
    run: async () => {
      await decider.approveMany(selectedRows.value);
      leaveSelection();
    },
  },
];
const { confirm } = useConfirm();
const deskSaving = useSaving();
async function deskApproveSelected() {
  const n = selectedRows.value.length;
  if (!n || deskSaving.active.value) return;
  const ask = bulkActions[0]!.confirm!(n);
  if (!(await confirm(ask))) return;
  await deskSaving.run(async () => {
    await bulkActions[0]!.run();
  });
}
function enterSelection(r?: Row) {
  selecting.value = true;
  if (r) selectedIds.value = new Set([r.id]);
}
function leaveSelection() {
  selecting.value = false;
  selectedIds.value = new Set();
}
watch(requests, (list) => {
  const live = new Set(list.map((r) => r.id));
  if ([...selectedIds.value].some((id) => !live.has(id))) selectedIds.value = new Set([...selectedIds.value].filter((id) => live.has(id)));
});
watch(phone, (p) => !p && (selecting.value = false));
const headerMore = computed(() =>
  phone.value && !selecting.value && requests.value.length
    ? [{ label: "Select", icon: "lucide:circle-check", testid: "approvals-select", onSelect: () => enterSelection() }]
    : undefined
);
const press = useLongPress(
  (el) => {
    const r = requests.value.find((x) => x.id === el.getAttribute("data-change-id"));
    if (r) enterSelection(r);
  },
  { match: (t) => t.closest("[data-change-id]"), enabled: () => phone.value && !selecting.value }
);
function onRowTap(r: Row) {
  if (selecting.value) toggle(r);
  else show(r);
}

// ── The desk table ──────────────────────────────────────────────────────────
const columns: DataTableColumn<Row>[] = [
  { key: "__select", label: "", class: "w-10" },
  { key: "member", label: "Resident", value: (r) => memberName(r) },
  { key: "change", label: "Change", value: (r) => changeLine(r) },
  { key: "age", label: "Waiting", align: "right", value: (r) => age(r) },
];
const tableEl = ref<HTMLElement | null>(null);
const modalOpen = () => !!document.querySelector('[aria-modal="true"], [role="alertdialog"], [role="dialog"]');
const deskLive = () => import.meta.client && !phone.value && !!tableEl.value?.isConnected && !modalOpen();
const tableRows = () => [...(tableEl.value?.querySelectorAll<HTMLElement>(".data-table__row[data-flip-id]") ?? [])];
function moveRow(dir: 1 | -1) {
  const list = requests.value;
  const at = openId.value ? list.findIndex((r) => r.id === openId.value) : -1;
  const next = list[stepRow(at, list.length, dir)];
  if (!next) return;
  openId.value = next.id;
  nextTick(() => {
    const el = tableRows().find((e) => e.dataset.flipId === next.id);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest" });
  });
}
useShortcuts([
  { ...LIST_KEYS.next, when: deskLive, run: () => moveRow(1) },
  { ...LIST_KEYS.prev, when: deskLive, run: () => moveRow(-1) },
  {
    ...LIST_KEYS.select,
    when: deskLive,
    claim: () => !!shown.value,
    run: () => shown.value && toggle(shown.value),
  },
]);
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Approvals"
        description="Residents' changes to their name, phone, mailing address, vehicles and pets, and owners' leases."
        :more="headerMore"
      />

      <div v-if="denied" class="rounded-xl border border-destructive/30 bg-destructive/10 t-text px-4 py-3 text-sm">
        You don't have access to review changes for this organization.
      </div>

      <div v-else-if="pending && !requests.length" class="py-16 flex justify-center"><div class="spinner-ios" /></div>

      <AppEmptyState
        v-else-if="!requests.length"
        icon="lucide:check-check"
        title="Nothing to review"
        description="Changes that need your sign-off appear here."
      />

      <template v-else>
        <!-- Phone: swipe rows (W6.2). -->
        <div
          v-if="phone"
          @pointerdown="press.onPointerdown"
          @pointermove="press.onPointermove"
          @pointerup="press.onPointerup"
          @pointercancel="press.onPointercancel"
          @click.capture="press.onClickCapture"
          @contextmenu="press.onContextmenu"
        >
          <AppSwipeList class="ios-card overflow-hidden divide-y" aria-label="Changes to review" data-testid="approvals-phone-list">
            <AppSwipeRow
              v-for="r in requests"
              :key="r.id"
              as="li"
              :label="`${memberName(r)}: ${changeLabel(r)}`"
              :leading="swipeLeading(r)"
              :trailing="swipeTrailing(r)"
              :disabled="selecting"
              :data-change-id="r.id"
            >
              <AppGroupedRow
                button
                :title="memberName(r)"
                :meta="changeLine(r)"
                :trailing="age(r)"
                :aria-pressed="selecting ? isSelected(r) : undefined"
                data-testid="approval-row"
                @click="onRowTap(r)"
              >
                <template v-if="selecting" #trailing>
                  <Icon :name="isSelected(r) ? 'lucide:circle-check' : 'lucide:circle'" class="size-5 shrink-0" :class="isSelected(r) ? 't-text-accent' : 't-text-muted'" />
                </template>
              </AppGroupedRow>
            </AppSwipeRow>
          </AppSwipeList>
          <div v-if="selecting" class="h-20" aria-hidden="true" />
        </div>

        <!-- The desk: the table beside the change's before → after. -->
        <div v-else class="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] gap-6 items-start">
          <div ref="tableEl" class="approvals-table space-y-3 min-w-0">
            <div v-if="selectedRows.length" class="flex items-center gap-3 ios-card px-4 py-2" :ref="deskSaving.root" data-testid="approvals-bulk-bar">
              <span class="type-meta t-text-muted tabular-nums" aria-live="polite">{{ selectedRows.length }} selected</span>
              <AppButton size="sm" data-testid="approve-selected-desk" :saving="deskSaving.is()" saving-label="Approving…" @click="deskApproveSelected">Approve selected</AppButton>
              <AppButton size="sm" variant="ghost" @click="selectedIds = new Set()">Clear</AppButton>
            </div>
            <AppDataTable :columns="columns" :rows="requests" :row-class="(r: Row) => (shown?.id === r.id ? 'approvals-row--open' : undefined)" @row-click="(r: Row) => (openId = r.id)">
              <template #cell-__select="{ row }">
                <span class="inline-flex" @click.stop @keydown.stop>
                  <Checkbox
                    :model-value="isSelected(row)"
                    :aria-label="`Select ${memberName(row)}: ${changeLabel(row)}`"
                    @update:model-value="toggle(row)"
                  />
                </span>
              </template>
              <template #cell-member="{ row }">
                <span class="type-card">{{ memberName(row) }}</span>
              </template>
              <template #cell-change="{ row }">
                <span class="t-text-muted">{{ changeLine(row) }}</span>
              </template>
              <template #cell-age="{ row }">
                <span class="tabular-nums t-text-muted">{{ age(row) }}</span>
              </template>
            </AppDataTable>
          </div>

          <section v-if="shown" class="ios-card p-5 space-y-4 lg:sticky lg:top-4" aria-live="polite" data-testid="approval-diff">
            <h2 class="type-section t-text">{{ memberName(shown) }}</h2>
            <AdminProfileChangeDiff :change="shown" :document-url="shown.payload?.document ? requestDocumentUrl(shown.id) : null" />
            <div class="flex justify-end gap-2">
              <AppButton variant="ghost" data-testid="approval-decline" @click="askDecline(shown)">Decline</AppButton>
              <AppButton data-testid="approval-approve" @click="approve(shown)">Approve</AppButton>
            </div>
          </section>
        </div>
      </template>
    </PageContainer>

    <AppSelectionBar
      v-if="phone && selecting"
      :count="selectedRows.length"
      :noun="noun"
      :actions="bulkActions"
      :more="
        selectedRows.length < requests.length
          ? [{ label: 'Select All', icon: 'lucide:list-checks', onSelect: () => (selectedIds = new Set(requests.map((r) => r.id))) }]
          : [{ label: 'Deselect All', icon: 'lucide:list-x', onSelect: () => (selectedIds = new Set()) }]
      "
      @done="leaveSelection"
    />

    <!-- The change itself (phone): Approve or Decline. -->
    <AppBottomSheet
      :open="previewOpen && !!open"
      :title="open ? memberName(open) : 'Change'"
      :confirm-discard="false"
      :detents="['medium', 'large']"
      @update:open="(v: boolean) => (previewOpen = v)"
    >
      <div v-if="open" class="space-y-4 p-1" data-testid="approval-preview">
        <AdminProfileChangeDiff :change="open" :document-url="open.payload?.document ? requestDocumentUrl(open.id) : null" />
        <div class="flex flex-wrap justify-end gap-2">
          <AppButton variant="ghost" class="min-h-11" @click="askDecline(open)">Decline</AppButton>
          <AppButton class="min-h-11" data-testid="approval-preview-approve" @click="approve(open)">Approve</AppButton>
        </div>
      </div>
    </AppBottomSheet>

    <!-- Decline, with the reason the resident sees. -->
    <AppBottomSheet
      :open="!!declining"
      :title="declining ? `Decline ${memberName(declining)}'s change?` : 'Decline'"
      :description="declining ? changeLine(declining) : undefined"
      @update:open="(v: boolean) => !v && (declining = null)"
    >
      <form v-if="declining" :ref="declineSaving.root" class="space-y-4 p-1" data-testid="approval-decline-sheet" @submit.prevent="confirmDecline">
        <div class="space-y-1.5">
          <label for="decline-reason" class="text-sm font-medium t-text">Reason (optional)</label>
          <AppTextarea id="decline-reason" v-model="reason" rows="3" placeholder="Shown to the resident" data-testid="approval-decline-reason" />
        </div>
        <div class="flex flex-wrap justify-end gap-2">
          <AppButton type="button" variant="ghost" class="min-h-11" @click="declining = null">Cancel</AppButton>
          <AppButton type="submit" variant="destructive" class="min-h-11" :saving="declineSaving.is()" saving-label="Declining…" data-testid="approval-decline-confirm">
            Decline
          </AppButton>
        </div>
      </form>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
.approvals-table :deep(.approvals-row--open) {
  background: color-mix(in srgb, var(--primary) 8%, transparent);
}
</style>
