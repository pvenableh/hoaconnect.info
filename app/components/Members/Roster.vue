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
  isUnlinked,
  keepsUnlinked,
  memberStatusTone,
  onboardingHint,
  onboardingTone,
  statusCounts,
  unlinkedActive,
  type PortalFilter,
  type StatusFilter,
} from "#core/shared/members/roster-filters";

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

// A bounced / unsubscribed chip beside the name, with Clear.
const clearEmailStatus = async (memberId: string, what: "bounced" | "opt_out") => {
  try {
    const res = await props.emailStatus.clear(memberId, what);
    if (res.recordError) toast.warning(`Cleared, but not recorded in the ledger: ${res.recordError}`);
    else toast.success(what === "bounced" ? "Email to this member resumes" : "Back on community email");
  } catch (e: any) {
    toast.error(e?.data?.message || e?.statusMessage || "Couldn't clear that");
  }
};
</script>

<template>
<div class="space-y-4">
  <!--
    People is where the dock now lands, so the first thing on it should
    be the community rather than a table. Counts + the two splits
    (people by type, homes by occupancy — different questions, see the
    component) before the list.
  -->
  <AdminPeopleGlance />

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
          <button
            type="button"
            class="underline underline-offset-2 ml-1"
            @click="showUnlinkedOnly"
          >
            Show them
          </button>
        </AlertDescription>
      </Alert>

      <div class="flex flex-wrap items-center gap-2">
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

      <AppGroupedList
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
          <div class="min-w-0 flex-1 px-4 py-3">
            <span class="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="type-card">{{ row.first_name }} {{ row.last_name }}</span>
              <MembersEmailStatusChip
                v-if="emailStatus.available.value"
                :status="emailStatus.statusFor(row.id)"
                :member-name="`${row.first_name || ''} ${row.last_name || ''}`.trim() || row.email || 'this member'"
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
  </div>
</div>
</template>
