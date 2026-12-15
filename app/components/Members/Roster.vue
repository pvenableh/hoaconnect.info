<script setup lang="ts">
/**
 * MembersRoster — the Members tab of the admin Members page (split out of
 * MembersPage in docs/plan-ux-rollout.md W8.1): the community at a glance, the
 * no-unit alert, the Show / Portal / Sort controls and the grouped roster.
 *
 * The page owns the rows, the filter state (v-models, so the tab count reads
 * the same list) and every write; the roster emits the verbs.
 */
import { toast } from "vue-sonner";
import type { SelectionAction } from "~/components/App/selection";
import { useLongPress } from "#core/app/composables/useLongPress";
import { azGroups, matchesQuery } from "#core/shared/people/az-groups";
import { residencyLabel } from "#core/shared/members/residency";
import { ROSTER_SORTS, type RosterSortKey } from "#core/shared/members/roster-sort";
import type { MemberOnboarding } from "#core/shared/members/onboarding";
import { onboardingCounts } from "#core/shared/members/onboarding";
import {
  PORTAL_FILTER_OPTIONS,
  STATUS_FILTER_OPTIONS,
  UNLINKED_FILTER,
  byStatus,
  formatUnits,
  invitePlan,
  inviteConfirmText,
  isUnlinked,
  keepsUnlinked,
  resendConfirmText,
  memberStatusTone,
  onboardingHint,
  onboardingTone,
  statusCounts,
  unlinkedActive,
  type PortalFilter,
  type StatusFilter,
} from "#core/shared/members/roster-filters";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  /** The rows to show: filtered and sorted by the page (rosterView). */
  members: any[];
  /** Every member of the community, for the counts and the empty state. */
  allMembers: any[];
  /** Every invitation, for the Portal counts. */
  invitations: any[];
  onboarding: Map<string, MemberOnboarding>;
  emailStatus: ReturnType<typeof useMemberEmailStatus>;
  helperAreasOf: (memberId: string) => string[];
  isPostingPaused: (memberId: string) => boolean;
  canMessage: (row: any) => boolean;
  roleLabel: (roleId: string | null | undefined) => string;
  /** For Invite selected and Resend selected. */
  organizationId: string;
}>();

const emit = defineEmits<{
  add: [];
  invite: [];
  import: [];
  edit: [row: any];
  archive: [row: any];
  restore: [row: any];
  delete: [row: any];
  message: [row: any];
  /** The member's record (a phone's row, the desk's ⋯ Open record). */
  open: [row: any];
  /** Invitations were sent or resent: the page refreshes them. */
  invited: [];
}>();

const status = defineModel<StatusFilter>("status", { default: "current" });
const portal = defineModel<PortalFilter>("portal", { default: "all" });
const sort = defineModel<RosterSortKey>("sort", { default: "name" });
const dir = defineModel<"asc" | "desc">("dir", { default: "asc" });
const unlinkedOnly = defineModel<boolean>("unlinkedOnly", { default: false });

const { buildOrgPath } = useOrgNavigation();

const counts = computed(() => statusCounts(props.allMembers));
// Counted over the Show-filtered rows, so with Show set to Current the answer
// reads "of my current members, N are not on the portal".
const portalCounts = computed(() => onboardingCounts(byStatus(props.allMembers, status.value), props.invitations));
const unlinked = computed(() => unlinkedActive(props.allMembers));

const memberOnboarding = (member: any): MemberOnboarding | null => props.onboarding.get(String(member?.id)) ?? null;
const formatDate = (date: string) => new Date(date).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
const hint = (member: any) => onboardingHint(memberOnboarding(member), formatDate);

const showUnlinkedOnly = () => {
  // Portal back to Any, or it could hide the very rows the alert offered to show.
  status.value = UNLINKED_FILTER.status;
  portal.value = UNLINKED_FILTER.portal;
  unlinkedOnly.value = true;
};
watch([status, portal], () => {
  if (!keepsUnlinked({ status: status.value, portal: portal.value })) unlinkedOnly.value = false;
});

// ── Phone: look someone up (docs/plan-ux-rollout.md W8.2, 2.9) ─────────────
// A sticky search, then the rows A–Z by last name (or one list in the order of
// another sort), the filters and sort in one Filter sheet with chips. The desk
// keeps its selects and the roster as it was.
const phone = usePhoneLayout();
const query = ref("");
const nameOf = (m: any) => `${m.first_name || ""} ${m.last_name || ""}`.trim() || m.email || "Member";
const found = computed(() =>
  props.members.filter((m) => matchesQuery(query.value, [nameOf(m), formatUnits(m), m.email, m.phone, residencyLabel(m)])),
);
const phoneGroups = computed(() => {
  if (sort.value !== "name") return [{ letter: "", rows: found.value }];
  const groups = azGroups(found.value, (m: any) => `${m.last_name || ""} ${m.first_name || ""}`.trim() || m.email);
  return dir.value === "desc" ? groups.reverse().map((g) => ({ ...g, rows: [...g.rows].reverse() })) : groups;
});
const rowMeta = (m: any) =>
  [formatUnits(m) === "N/A" ? (isUnlinked(m) ? "No unit" : "") : `Unit ${formatUnits(m)}`, residencyLabel(m)].filter(Boolean).join(" · ");
const DOT = { good: "ok", warn: "warn", neutral: "neutral" } as const;
const rowDot = (m: any) => DOT[memberStatusTone(m.status) as keyof typeof DOT];

const filterOpen = ref(false);
const sortValue = computed({
  get: () => `${sort.value}:${dir.value}`,
  set: (v: string) => {
    const [k, d] = v.split(":");
    sort.value = k as RosterSortKey;
    dir.value = d === "desc" ? "desc" : "asc";
  },
});
const sortItems = ROSTER_SORTS.flatMap((o) => [
  { value: `${o.value}:asc`, label: o.value === "name" ? "Name, A to Z" : `${o.label}, ascending` },
  { value: `${o.value}:desc`, label: o.value === "name" ? "Name, Z to A" : `${o.label}, descending` },
]);
const statusWord = (v: string) => STATUS_FILTER_OPTIONS.find((o) => o.value === v)?.label ?? v;
const portalWord = (v: string) => PORTAL_FILTER_OPTIONS.find((o) => o.value === v)?.label ?? v;
const chips = computed(() => [
  ...(status.value !== "current" && !unlinkedOnly.value ? [{ key: "status", label: statusWord(status.value) }] : []),
  ...(portal.value !== "all" ? [{ key: "portal", label: portalWord(portal.value) }] : []),
  ...(unlinkedOnly.value ? [{ key: "unlinked", label: "No unit" }] : []),
]);
function removeChip(key: string) {
  if (key === "status") status.value = "current";
  else if (key === "portal") portal.value = "all";
  else if (key === "unlinked") {
    unlinkedOnly.value = false;
    status.value = "current";
  }
}
function clearFilters() {
  unlinkedOnly.value = false;
  status.value = "current";
  portal.value = "all";
}

// ── Selection: Invite selected, Resend selected (both send email) ──────────
// Phone: Select in the page's ⋯ (exposed) or a long press, the bar above the
// tab bar. Desk: Select beside the sort, a checkbox per row and a bulk bar.
const selecting = ref(false);
const selectedIds = ref(new Set<string>());
const selectedRows = computed(() => props.members.filter((m) => selectedIds.value.has(String(m.id))));
const isSelected = (m: any) => selectedIds.value.has(String(m.id));
function toggle(m: any) {
  const next = new Set(selectedIds.value);
  const id = String(m.id);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selectedIds.value = next;
}
function enterSelection(m?: any) {
  selecting.value = true;
  selectedIds.value = m ? new Set([String(m.id)]) : new Set();
}
function leaveSelection() {
  selecting.value = false;
  selectedIds.value = new Set();
}
// Rows that leave the list (a filter, a refresh) leave the selection.
watch(
  () => props.members,
  (rows) => {
    const live = new Set(rows.map((m) => String(m.id)));
    if ([...selectedIds.value].some((id) => !live.has(id))) selectedIds.value = new Set([...selectedIds.value].filter((id) => live.has(id)));
  },
);
const noun = { one: "member", other: "members" };
const plan = computed(() => invitePlan(selectedRows.value, memberOnboarding));
const invites = useMemberInvites(() => props.organizationId);
// The bar holds still while it sends. The selection is dropped only once something went out, so a failure can be tried again.
const saving = useSaving();
const bulkActions = computed<SelectionAction[]>(() => [
  {
    label: "Invite Selected",
    icon: "lucide:mail",
    outward: true,
    testid: "members-invite-selected",
    confirm: () => inviteConfirmText(plan.value),
    run: async () => {
      if (!plan.value.invite.length) return;
      await saving.run("Invite Selected", async () => {
        if (!(await invites.inviteMany(plan.value.invite))) return;
        emit("invited");
        leaveSelection();
      });
    },
  },
  {
    label: "Resend Selected",
    icon: "lucide:send",
    outward: true,
    testid: "members-resend-selected",
    confirm: () => resendConfirmText(plan.value),
    run: async () => {
      if (!plan.value.resend.length) return;
      await saving.run("Resend Selected", async () => {
        if (!(await invites.resendMany(plan.value.resend.map((r) => r.invitationId)))) return;
        emit("invited");
        leaveSelection();
      });
    },
  },
]);
const { confirm } = useConfirm();
async function deskRun(action: SelectionAction) {
  if (!selectedRows.value.length) return;
  if (action.confirm && !(await confirm(action.confirm(selectedRows.value.length)))) return;
  await action.run();
}
const barMore = computed(() =>
  selectedRows.value.length < props.members.length
    ? [{ label: "Select All", icon: "lucide:list-checks", onSelect: () => (selectedIds.value = new Set(props.members.map((m) => String(m.id)))) }]
    : [{ label: "Deselect All", icon: "lucide:list-x", onSelect: () => (selectedIds.value = new Set()) }],
);
const press = useLongPress(
  (el) => {
    const m = props.members.find((x) => String(x.id) === el.getAttribute("data-member-id"));
    if (m) enterSelection(m);
  },
  { match: (t) => t.closest("[data-member-id]"), enabled: () => phone.value && !selecting.value },
);
function onPhoneTap(m: any) {
  if (selecting.value) toggle(m);
  else emit("open", m);
}
watch(phone, () => leaveSelection());

defineExpose({ enterSelection, selecting });

// A bounced / unsubscribed chip beside the name, with Clear.
const clearing = useSaving({ rows: true });
const clearEmailStatus = (memberId: string, what: "bounced" | "opt_out") => clearing.run(memberId, async () => {
  try {
    const res = await props.emailStatus.clear(memberId, what);
    if (res.recordError) toast.warning(`Cleared, but not recorded in the ledger: ${res.recordError}`);
    else toast.success(what === "bounced" ? "Email to this member resumes" : "Back on community email");
  } catch (e: any) {
    toast.error(failureReason(e, "Couldn't clear that"));
  }
});
</script>

<template>
<div class="space-y-4">
  <!--
    People is where the dock now lands, so the first thing on it should
    be the community rather than a table. Counts + the two splits
    (people by type, homes by occupancy — different questions, see the
    component) before the list.
  -->
  <AdminPeopleGlance v-if="!phone" />

  <!-- Members: filters, then one grouped list -->
  <div class="space-y-4">
      <!--
        Archived used to be unreachable from this page entirely. The
        counts sit on the options so an admin can see that former
        residents EXIST without having to go looking for them.
      -->
      <!--
        The roster gap, stated rather than left to be discovered. It
        disappears on its own as links get filled in — that is the
        point of it being a count and not a permanent banner.
      -->
      <Alert v-if="unlinked.length" class="t-bg-accent/10 t-border-accent">
        <Icon name="lucide:alert-triangle" class="w-4 h-4" />
        <AlertTitle>
          {{ unlinked.length }}
          active
          {{ unlinked.length === 1 ? "member has" : "members have" }}
          no unit
        </AlertTitle>
        <AppButton
          variant="link"
          class="sm:hidden col-start-2 justify-self-start min-h-11 px-0 text-sm"
          @click="showUnlinkedOnly"
        >
          Show them
        </AppButton>
        <AlertDescription class="max-sm:hidden">
          Until a member is linked to a unit, their owner/tenant status
          falls back to the value on their own record. Edit a member to
          link them, or
          <NuxtLink :to="buildOrgPath('/admin/units')" class="text-primary underline"
            >add units first</NuxtLink
          >.
          <!-- allow-raw-button: a link inside the alert's sentence -->
          <button
            type="button"
            class="underline underline-offset-2 ml-1"
            @click="showUnlinkedOnly"
          >
            Show them
          </button>
        </AlertDescription>
      </Alert>

      <div v-if="!phone" class="flex flex-wrap items-center gap-2">
        <Label for="member-status-filter" class="text-sm t-text-secondary max-sm:sr-only">Show</Label>
        <select
          id="member-status-filter"
          v-model="status"
          class="p-2 border rounded text-sm max-sm:min-w-0 max-sm:flex-1"
        >
          <option
            v-for="option in STATUS_FILTER_OPTIONS"
            :key="option.value"
            :value="option.value"
          >
            {{ option.label }} ({{ counts[option.value] ?? 0 }})
          </option>
        </select>
        <!--
          A SECOND, independent filter. It narrows the same rows by
          where they stand on the portal, and it never touches
          membership status — "Not invited" is a to-do list, not a
          demotion.
        -->
        <Label for="member-portal-filter" class="text-sm t-text-secondary ml-2 max-sm:sr-only">
          Portal
        </Label>
        <select
          id="member-portal-filter"
          v-model="portal"
          class="p-2 border rounded text-sm max-sm:min-w-0 max-sm:flex-1"
        >
          <option
            v-for="option in PORTAL_FILTER_OPTIONS"
            :key="option.value"
            :value="option.value"
          >
            {{ option.label }} ({{ portalCounts[option.value] ?? 0 }})
          </option>
        </select>
        <Label for="member-sort" class="text-sm t-text-secondary ml-2 max-sm:sr-only">Sort</Label>
        <div class="flex items-center gap-1 max-sm:min-w-0 max-sm:flex-1">
          <select
            id="member-sort"
            v-model="sort"
            class="p-2 border rounded text-sm max-sm:min-w-0 max-sm:flex-1"
          >
            <option v-for="o in ROSTER_SORTS" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
          <AppButton
            variant="outline"
            size="icon"
            :aria-label="dir === 'asc' ? 'Ascending, switch to descending' : 'Descending, switch to ascending'"
            @click="dir = dir === 'asc' ? 'desc' : 'asc'"
          >
            <Icon :name="dir === 'asc' ? 'lucide:arrow-up' : 'lucide:arrow-down'" />
          </AppButton>
        </div>
        <!-- Invite selected and Resend selected: a checkbox per row while selecting. -->
        <AppButton
          v-if="members.length"
          variant="outline"
          size="sm"
          :aria-pressed="selecting"
          data-testid="members-select-desk"
          @click="selecting ? leaveSelection() : enterSelection()"
        >
          <Icon name="lucide:circle-check" />
          {{ selecting ? "Done" : "Select" }}
        </AppButton>
        <p v-if="unlinkedOnly" class="text-xs t-text-muted flex items-center gap-1">
          Showing the active members with no unit.
          <AppButton variant="link" size="sm" class="h-auto px-1 py-0" @click="unlinkedOnly = false">Show all</AppButton>
        </p>
        <p v-else-if="status === 'archived'" class="text-xs t-text-muted">
          Former residents. Restore anyone who has moved back.
        </p>
        <p
          v-else-if="portal === 'not_invited'"
          class="text-xs t-text-muted"
        >
          On the roster, not on the portal yet — these are who an invitation is for.
        </p>
      </div>

      <div v-if="!phone && selecting && selectedRows.length" :ref="saving.root" class="flex flex-wrap items-center gap-3 ios-card px-4 py-2" data-testid="members-bulk-bar">
        <span class="type-meta t-text-muted tabular-nums" aria-live="polite">{{ selectedRows.length }} selected</span>
        <AppButton
          v-for="a in bulkActions"
          :key="a.label"
          size="sm"
          variant="outline"
          :saving="saving.is(a.label)"
          saving-label="Sending…"
          :data-testid="`${a.testid}-desk`"
          @click="deskRun(a)"
        >
          {{ a.label.replace(" Selected", " selected") }}
        </AppButton>
        <AppButton size="sm" variant="ghost" @click="selectedIds = new Set()">Clear</AppButton>
      </div>

      <AppGroupedList
        v-if="!phone"
        :empty="!(members || []).length"
        empty-icon="lucide:users"
        :empty-title="!allMembers?.length ? 'No members yet' : 'No members match these filters'"
        :empty-description="
          !allMembers?.length
            ? 'Add members directly, or invite them to create their own login.'
            : 'Try a different Show or portal setting.'
        "
      >
        <template #empty-actions>
          <!-- First run = no members at all; a filter that excludes
               everyone is a different event and says so. -->
          <template v-if="!allMembers?.length">
            <AppButton @click="emit('add')">
              <Icon name="lucide:user-plus" />
              Add Member
            </AppButton>
            <AppButton variant="outline" @click="emit('invite')">
              <Icon name="lucide:mail" />
              Invite Member
            </AppButton>
            <AppButton variant="outline" @click="emit('import')">
              <Icon name="lucide:file-up" />
              Import
            </AppButton>
          </template>
        </template>
        <div
          v-for="row in members || []"
          :key="row.id"
          data-record-row
          class="flex items-center gap-2 pr-2"
        >
          <span v-if="selecting" class="inline-flex pl-4" @click.stop>
            <Checkbox
              :model-value="isSelected(row)"
              :aria-label="`Select ${row.first_name || ''} ${row.last_name || ''}`.trim()"
              @update:model-value="toggle(row)"
            />
          </span>
          <div class="min-w-0 flex-1 px-4 py-3">
            <span class="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="type-card">{{ row.first_name }} {{ row.last_name }}</span>
              <MembersEmailStatusChip
                v-if="emailStatus.available.value"
                :status="emailStatus.statusFor(row.id)"
                :member-name="`${row.first_name || ''} ${row.last_name || ''}`.trim() || row.email || 'this member'"
                :inert="clearing.is(row.id) || undefined"
                @clear="(what) => clearEmailStatus(row.id, what)"
              />
            </span>
            <p class="type-meta truncate">
              <!-- Each part with a " · " only after something: no "— · No unit" when residency is unknown. -->
              <span v-if="residencyLabel(row)">{{ residencyLabel(row) }}</span>
              <template v-if="isUnlinked(row)">
                <template v-if="residencyLabel(row)"> · </template>
                <span class="inline-flex items-center gap-1 t-text-accent">
                  <Icon name="lucide:alert-triangle" class="w-3.5 h-3.5" />
                  <!-- allow-raw-button: an inline link-styled action inside a row's meta line -->
                  <button
                    type="button"
                    class="underline underline-offset-2"
                    title="This active member has no unit. Edit them to link one."
                    @click="emit('edit', row)"
                  >
                    No unit
                  </button>
                </span>
              </template>
              <template v-else-if="formatUnits(row)"><template v-if="residencyLabel(row)"> · </template>{{ formatUnits(row) }}</template>
              <template v-if="row.email"><template v-if="residencyLabel(row) || isUnlinked(row) || formatUnits(row)"> · </template>{{ row.email }}</template>
            </p>
            <p class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 type-meta">
              <span class="font-medium t-text-secondary">{{ roleLabel(row.role) }}</span>
              <span
                v-if="helperAreasOf(row.id).length"
                class="t-text-secondary"
                :title="`Helps with ${helperAreasOf(row.id).join(', ')}`"
                data-helper-chip
              >
                Helps · {{ helperAreasOf(row.id).join(", ") }}
              </span>
              <AppStatusDot v-if="isPostingPaused(row.id)" tone="warn" label="Posting paused" data-posting-paused-chip />
              <AppStatusDot :tone="memberStatusTone(row.status)" :label="row.status" class="capitalize" />
              <!--
                Three states, never two: "has an account", "invited, not
                accepted" and "not yet invited" are different situations
                with different next actions.
              -->
              <AppStatusDot
                :tone="onboardingTone(memberOnboarding(row)?.state)"
                :label="(memberOnboarding(row)?.label || '—') + (memberOnboarding(row)?.expired ? ' · expired' : '')"
                :title="hint(row)"
              />
            </p>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <AppButton
                variant="ghost"
                size="icon-sm"
                :aria-label="`More actions for ${row.first_name} ${row.last_name}`"
              >
                <Icon name="lucide:ellipsis" />
              </AppButton>
            </DropdownMenuTrigger>
            <AppDropdownMenuContent align="end">
              <!-- A direct message (Phase 7.3): members with a login, not yourself. -->
              <DropdownMenuItem
                v-if="canMessage(row)"
                data-testid="member-message"
                @select="emit('message', row)"
              >
                <Icon name="lucide:message-circle" class="w-4 h-4 mr-2" /> Message
              </DropdownMenuItem>
              <DropdownMenuItem data-testid="member-open-record" @select="emit('open', row)">
                <Icon name="lucide:user-round" class="w-4 h-4 mr-2" /> Open record
              </DropdownMenuItem>
              <DropdownMenuItem @select="emit('edit', row)">
                <Icon name="lucide:pencil" class="w-4 h-4 mr-2" /> Edit
              </DropdownMenuItem>
              <!--
                Archive is the reversible answer and Delete is not, so an
                archived row offers Restore where the others offer Archive.
              -->
              <DropdownMenuItem v-if="row.status === 'archived'" @select="emit('restore', row)">
                <Icon name="lucide:undo-2" class="w-4 h-4 mr-2" /> Restore
              </DropdownMenuItem>
              <DropdownMenuItem v-else @select="emit('archive', row)">
                <Icon name="lucide:archive" class="w-4 h-4 mr-2" /> Archive
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem class="text-destructive" @select="emit('delete', row)">
                <Icon name="lucide:trash-2" class="w-4 h-4 mr-2" /> Delete
              </DropdownMenuItem>
            </AppDropdownMenuContent>
          </DropdownMenu>
        </div>
      </AppGroupedList>

      <!-- Phone: look someone up. -->
      <div
        v-if="phone"
        @pointerdown="press.onPointerdown"
        @pointermove="press.onPointermove"
        @pointerup="press.onPointerup"
        @pointercancel="press.onPointercancel"
        @click.capture="press.onClickCapture"
        @contextmenu="press.onContextmenu"
      >
        <AppGroupedList
          v-if="!allMembers.length"
          :empty="true"
          empty-icon="lucide:users"
          empty-title="No members yet"
          empty-description="Add members directly, or invite them to create their own login."
        >
          <template #empty-actions>
            <AppButton @click="emit('add')">
              <Icon name="lucide:user-plus" />
              Add Member
            </AppButton>
            <AppButton variant="outline" @click="emit('invite')">
              <Icon name="lucide:mail" />
              Invite Member
            </AppButton>
          </template>
        </AppGroupedList>
        <AppAzList
          v-else
          v-model:query="query"
          :groups="phoneGroups"
          :row-key="(m: any) => m.id"
          search-label="Search members"
          :empty-title="query ? 'No one matches' : 'No members match these filters'"
          :empty-description="query ? 'Try part of a name, a unit or an email.' : 'Try a different filter.'"
          data-testid="members-phone-list"
        >
          <template #toolbar>
            <AppFilterSheet
              v-model:open="filterOpen"
              v-model:sort="sortValue"
              title="Filter members"
              :chips="chips"
              :sort-items="sortItems"
              @remove="removeChip"
              @clear="clearFilters"
            >
              <div class="grid gap-2">
                <Label for="member-status-filter-sheet">Show</Label>
                <select id="member-status-filter-sheet" v-model="status" class="p-2 border rounded text-sm min-h-11">
                  <option v-for="option in STATUS_FILTER_OPTIONS" :key="option.value" :value="option.value">
                    {{ option.label }} ({{ counts[option.value] ?? 0 }})
                  </option>
                </select>
              </div>
              <div class="grid gap-2">
                <Label for="member-portal-filter-sheet">Portal</Label>
                <select id="member-portal-filter-sheet" v-model="portal" class="p-2 border rounded text-sm min-h-11">
                  <option v-for="option in PORTAL_FILTER_OPTIONS" :key="option.value" :value="option.value">
                    {{ option.label }} ({{ portalCounts[option.value] ?? 0 }})
                  </option>
                </select>
              </div>
              <div class="flex items-center justify-between gap-4">
                <Label for="member-unlinked-sheet">Only active members with no unit</Label>
                <AppSwitch id="member-unlinked-sheet" :model-value="unlinkedOnly" @update:model-value="(v: boolean) => (v ? showUnlinkedOnly() : (unlinkedOnly = false))" />
              </div>
            </AppFilterSheet>
          </template>
          <template #row="{ row }">
            <AppGroupedRow
              button
              :title="nameOf(row)"
              :meta="rowMeta(row)"
              :status="rowDot(row)"
              :status-label="row.status"
              :aria-pressed="selecting ? isSelected(row) : undefined"
              :data-member-id="row.id"
              data-testid="member-phone-row"
              @click="onPhoneTap(row)"
            >
              <template v-if="selecting" #trailing>
                <Icon :name="isSelected(row) ? 'lucide:circle-check' : 'lucide:circle'" class="size-5 shrink-0" :class="isSelected(row) ? 't-text-accent' : 't-text-muted'" />
              </template>
            </AppGroupedRow>
          </template>
        </AppAzList>
        <div v-if="selecting" class="h-20" aria-hidden="true" />
      </div>

      <AppSelectionBar
        v-if="phone && selecting"
        :ref="saving.root"
        :count="selectedRows.length"
        :noun="noun"
        :actions="bulkActions"
        :more="barMore"
        @done="leaveSelection"
      />
  </div>
</div>
</template>
