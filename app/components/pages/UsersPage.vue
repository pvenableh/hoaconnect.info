<script setup lang="ts">
/**
 * Users & roles: login accounts, join requests, and linking a login to a member
 * record.
 *
 * Phone-first (docs/plan-ux-rollout.md W8.5, §2.2, §2.3, §2.9):
 * - Below 768 px, Accounts is the shared lookup list (`AppAzList`: sticky
 *   search, A–Z by last name); each row keeps its ⋯ (Activate, Deactivate,
 *   Edit member). The desk keeps its grouped list and search as before.
 * - Join requests are a queue at every width: oldest first (what waited
 *   longest leads). On phones a row says who and how long ("3 d") and opens
 *   the request in a sheet. Approve opens the approve sheet, which writes only
 *   on its confirm (it grants access to the community); Decline opens a sheet
 *   with an optional reason. Never one tap, never a swipe: these are people
 *   records (§2.3).
 * - Linking a login to a member is a sheet with a search (`UsersLinkAccountSheet`).
 *
 * No reads were added: every list here is the one the page already read.
 */
import { toast } from "vue-sonner";
import { lastSeen } from "#core/shared/members/last-seen";
import { azGroups, matchesQuery } from "#core/shared/people/az-groups";
import { approvalAge } from "#core/shared/money/approval-order";

const { list: listMembers, update: updateMember } = useDirectusItems("hoa_members");
const { list: listUnits } = useDirectusItems("hoa_units");
const { navigateToOrg } = useOrgNavigation();

// Declared before the await below: composables should not be called after a
// top-level await in setup.
const activeTab = useTabQuery({
  values: ["users", "requests", "connect"],
  fallback: "users",
});
const phone = useMediaQuery("(max-width: 767.98px)");

// Awaited so the org is loaded during SSR.
const { currentOrg, selectedOrgId, isLoading } = await useSelectedOrg();

// Computed organization from the composable
const organization = computed(() => currentOrg.value?.organization || null);

// Use selectedOrgId directly (primitive value) for immediate reactivity
const orgId = computed(() => selectedOrgId.value);

// Role configuration
const config = useRuntimeConfig();
const roleOptions = [
  { value: config.public.directusRoleHoaAdmin, label: "HOA Admin" },
  { value: config.public.directusRoleMember, label: "Member" },
];

// Get role display name
const getRoleDisplay = (roleId: string | null | undefined): string => {
  if (!roleId) return "—";
  const role = roleOptions.find((r) => r.value === roleId);
  return role?.label || "Member";
};

// Fetch members with linked user accounts
const { data: membersWithAccounts, refresh: refreshMembers } = await useAsyncData(
  `hoa-members-with-accounts-${orgId.value}`,
  async () => {
    if (!orgId.value) return [];

    try {
      const result = (await listMembers({
        fields: [
          "id",
          "first_name",
          "last_name",
          "email",
          "phone",
          "member_type",
          "role",
          "status",
          "date_created",
          "user.id",
          "user.email",
          "user.first_name",
          "user.last_name",
          "user.status",
          "units.id",
          "units.is_primary_unit",
          "units.unit_id.id",
          "units.unit_id.unit_number",
        ],
        filter: {
          organization: { _eq: orgId.value },
          user: { _nnull: true },
          status: { _in: ["active", "inactive", "pending"] },
        },
        sort: ["last_name"],
      })) as any[];

      return result || [];
    } catch (error) {
      console.error("Error fetching members with accounts:", error);
      return [];
    }
  },
  {
    watch: [orgId],
    server: false,
  }
);

// Fetch members WITHOUT linked user accounts (for connect tab)
const { data: membersWithoutAccounts, refresh: refreshMembersWithoutAccounts } = await useAsyncData(
  `hoa-members-without-accounts-${orgId.value}`,
  async () => {
    if (!orgId.value) return [];

    try {
      const result = (await listMembers({
        fields: [
          "id",
          "first_name",
          "last_name",
          "email",
          "phone",
          "member_type",
          "role",
          "status",
          "date_created",
        ],
        filter: {
          organization: { _eq: orgId.value },
          user: { _null: true },
          status: { _in: ["active", "inactive", "pending"] },
        },
        sort: ["last_name"],
      })) as any[];

      return result || [];
    } catch (error) {
      console.error("Error fetching members without accounts:", error);
      return [];
    }
  },
  {
    watch: [orgId],
    server: false,
  }
);

// Last access per sign-in: Directus refuses that field to every role policy, so a
// server route reads it. Best effort: a failed read shows nothing, not "Never".
const { data: lastAccess, status: lastAccessStatus } = await useAsyncData(
  `hoa-accounts-last-access-${orgId.value}`,
  async () => {
    if (!orgId.value) return {} as Record<string, string | null>;
    return await $fetch<Record<string, string | null>>("/api/hoa/accounts-last-access", {
      query: { organizationId: orgId.value },
    }).catch(() => null);
  },
  { watch: [orgId], server: false }
);
const lastAccessLookup = computed(() =>
  lastAccessStatus.value === "idle" || lastAccessStatus.value === "pending" ? ("loading" as const) : (lastAccess.value ?? null)
);
const seenFor = (userId: string | null | undefined) => lastSeen(lastAccessLookup.value, userId);

// Fetch pending join requests
const { data: joinRequests, refresh: refreshJoinRequests } = await useAsyncData(
  `hoa-join-requests-${orgId.value}`,
  async () => {
    if (!orgId.value) return [];

    try {
      // A server route: no role policy reads hoa_join_requests.
      const result = await $fetch<any[]>("/api/hoa/join-requests", {
        query: { organizationId: orgId.value },
      });

      return result || [];
    } catch (error) {
      console.error("Error fetching join requests:", error);
      return [];
    }
  },
  {
    watch: [orgId],
    server: false,
  }
);

// Fetch available units for dropdown
const { data: units } = await useAsyncData(
  `units-dropdown-users-${orgId.value}`,
  async () => {
    if (!orgId.value) return [];
    const result = (await listUnits({
      fields: ["id", "unit_number"],
      filter: {
        organization: { _eq: orgId.value },
        status: { _eq: "active" },
      },
      sort: ["unit_number"],
    })) as any[];
    return result || [];
  },
  {
    watch: [orgId],
    server: false,
  }
);

// Join requests carry a count because they are a QUEUE — something is waiting
// for a person to act. The other two are just collections.
const tabItems = computed(() => [
  {
    value: "users",
    label: "Accounts",
    icon: "lucide:users",
    count: membersWithAccounts.value?.length ?? 0,
  },
  {
    value: "requests",
    label: "Join requests",
    icon: "lucide:user-plus",
    count: joinRequests.value?.length ?? 0,
  },
  {
    value: "connect",
    label: "Connect",
    icon: "lucide:link",
    count: membersWithoutAccounts.value?.length ?? 0,
  },
]);

// Search and filter
const searchQuery = ref("");

const filteredMembersWithAccounts = computed(() => {
  if (!membersWithAccounts.value) return [];
  if (!searchQuery.value) return membersWithAccounts.value;

  const query = searchQuery.value.toLowerCase();
  return membersWithAccounts.value.filter(
    (m: any) =>
      m.first_name?.toLowerCase().includes(query) ||
      m.last_name?.toLowerCase().includes(query) ||
      m.email?.toLowerCase().includes(query) ||
      m.user?.email?.toLowerCase().includes(query)
  );
});

// Phones: the A–Z lookup over the same rows, by last name (first name when
// there is none), searched by name, email, login email and unit.
const accountGroups = computed(() =>
  azGroups(
    (membersWithAccounts.value ?? []).filter((m: any) =>
      matchesQuery(searchQuery.value, [m.first_name, m.last_name, m.email, m.user?.email, formatUnits(m) === "N/A" ? "" : formatUnits(m)])
    ),
    (m: any) => m.last_name || m.first_name || m.email
  )
);
const dotStatus = (status: string) => (({ good: "ok", warn: "warn", bad: "bad" }) as const)[statusTone(status) as "good" | "warn" | "bad"] ?? "neutral";
const accountMeta = (m: any) =>
  [formatUnits(m) !== "N/A" ? formatUnits(m) : null, getRoleDisplay(m.role), m.status ? String(m.status).replace(/^./, (c) => c.toUpperCase()) : null]
    .filter(Boolean)
    .join(" · ");

// ── Join requests: a queue, oldest first (§2.9: what waited longest leads) ──
// The route returns newest first; the queue turns it round here.
const orderedJoinRequests = computed(() =>
  (joinRequests.value ?? []).slice().sort((a: any, b: any) => String(a.date_created ?? "").localeCompare(String(b.date_created ?? "")))
);
const requesterName = (r: any) => [r?.user?.first_name, r?.user?.last_name].filter(Boolean).join(" ") || r?.user?.email || "Someone";
const requestMeta = (r: any) =>
  [r.unit_number ? `Unit ${r.unit_number}` : null, r.member_type ? String(r.member_type).replace(/^./, (c: string) => c.toUpperCase()) : null]
    .filter(Boolean)
    .join(" · ") || r.user?.email || "";
const requestAge = (r: any) => approvalAge(r.date_created);
const waitedLine = (r: any) => {
  const age = requestAge(r);
  return !age ? "Asked to join" : age === "today" ? "Asked to join today" : `Asked to join ${age} ago`;
};

// The request itself (phones): a sheet with who, what they asked for, and the verbs.
const openRequest = ref<any>(null);
const requestSheetOpen = ref(false);
const showRequest = (r: any) => {
  openRequest.value = r;
  requestSheetOpen.value = true;
};

// Approve join request modal
const showApproveModal = ref(false);
const selectedRequest = ref<any>(null);
const approveForm = reactive({
  roleId: config.public.directusRoleMember as string,
  unitId: null as string | null,
});
const isApproving = ref(false);

const openApproveModal = (request: any) => {
  requestSheetOpen.value = false;
  selectedRequest.value = request;
  approveForm.roleId = config.public.directusRoleMember;
  approveForm.unitId = null;
  showApproveModal.value = true;
};

const handleApproveRequest = async () => {
  if (!selectedRequest.value) return;

  isApproving.value = true;
  try {
    await $fetch("/api/hoa/approve-join-request", {
      method: "POST",
      body: {
        requestId: selectedRequest.value.id,
        roleId: approveForm.roleId,
        unitId: approveForm.unitId,
      },
    });

    toast.success("Join request approved", {
      description: `${selectedRequest.value.user?.first_name} ${selectedRequest.value.user?.last_name} is now a member.`,
    });

    showApproveModal.value = false;
    await Promise.all([refreshJoinRequests(), refreshMembers()]);
  } catch (error: any) {
    toast.error("Failed to approve request", {
      description: error?.data?.message || error?.message || "Please try again.",
    });
  } finally {
    isApproving.value = false;
  }
};

// Decline a join request: a sheet with an optional reason, at every width.
const declining = ref<any>(null);
const declineReason = ref("");
const isRejecting = ref<string | null>(null);
const askDecline = (request: any) => {
  requestSheetOpen.value = false;
  declineReason.value = "";
  declining.value = request;
};
const handleRejectRequest = async () => {
  const request = declining.value;
  if (!request) return;

  isRejecting.value = request.id;
  try {
    await $fetch("/api/hoa/reject-join-request", {
      method: "POST",
      body: {
        requestId: request.id,
        reason: declineReason.value.trim() || "Request rejected by administrator",
      },
    });

    toast.success("Join request declined");
    declining.value = null;
    await refreshJoinRequests();
  } catch (error: any) {
    toast.error("Failed to decline request", {
      description: error?.data?.message || error?.message || "Please try again.",
    });
  } finally {
    isRejecting.value = null;
  }
};

// Link a login to a member record: a sheet with a search (UsersLinkAccountSheet).
const showConnectModal = ref(false);
const selectedMemberForConnect = ref<any>(null);
const isConnecting = ref(false);

const openConnectModal = (member: any) => {
  selectedMemberForConnect.value = member;
  showConnectModal.value = true;
};

const handleConnectUser = async (userId: string) => {
  if (!selectedMemberForConnect.value || isConnecting.value) return;

  isConnecting.value = true;
  try {
    await $fetch("/api/hoa/connect-user-to-member", {
      method: "POST",
      body: {
        memberId: selectedMemberForConnect.value.id,
        userId,
      },
    });

    toast.success("User connected to member", {
      description: `Account linked to ${selectedMemberForConnect.value.first_name} ${selectedMemberForConnect.value.last_name}.`,
    });

    showConnectModal.value = false;
    await Promise.all([refreshMembers(), refreshMembersWithoutAccounts()]);
  } catch (error: any) {
    toast.error("Failed to connect user", {
      description: error?.data?.message || error?.message || "Please try again.",
    });
  } finally {
    isConnecting.value = false;
  }
};

// Update member status
const handleUpdateStatus = async (member: any, newStatus: string) => {
  try {
    await updateMember(member.id, { status: newStatus });
    toast.success("Member status updated");
    await refreshMembers();
  } catch (error: any) {
    toast.error("Failed to update status", {
      description: error?.message || "Please try again.",
    });
  }
};

// Utility functions
const formatDate = (date: string) => {
  return new Date(date).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};


// Account status as a dot and a word (calm shell: status is never a pill).
const statusTone = (status: string): "good" | "warn" | "bad" | "neutral" =>
  ({ active: "good", pending: "warn", suspended: "bad" } as Record<string, "good" | "warn" | "bad">)[status] ?? "neutral";

const getPrimaryUnit = (member: any) => {
  if (!member.units || member.units.length === 0) return null;
  const primary = member.units.find((u: any) => u.is_primary_unit);
  return primary?.unit_id || member.units[0]?.unit_id;
};

const formatUnits = (member: any) => {
  if (!member.units || member.units.length === 0) return "N/A";
  if (member.units.length === 1) {
    return member.units[0].unit_id?.unit_number || "N/A";
  }
  const primary = getPrimaryUnit(member);
  return `${primary?.unit_number || "N/A"} (+${member.units.length - 1} more)`;
};

// Phones: Manage members moves from the desk's toolbar into the header's ⋯.
const headerMore = computed(() =>
  phone.value && activeTab.value === "users"
    ? [{ label: "Manage members", icon: "lucide:users", onSelect: () => navigateToOrg("/admin/members") }]
    : undefined
);

useSeoMeta({
  title: "User Management",
  description: "Manage user access and accounts for your HOA",
});
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer>
        <AppPageHeader
          title="Users & roles"
          description="Login accounts, join requests, and connecting people to their member record."
          :more="headerMore"
        />

        <!-- Loading State -->
        <div v-if="isLoading" class="flex flex-col items-center py-12 gap-3">
          <span class="spinner-ios" />
          <p class="type-meta">Loading your organization…</p>
        </div>

        <!-- No Organization State -->
        <div v-else-if="!organization" class="text-center py-12">
          <Alert variant="destructive" class="max-w-md mx-auto">
            <Icon name="lucide:alert-circle" class="w-4 h-4" />
            <AlertTitle>No Organization Found</AlertTitle>
            <AlertDescription>
              You are not associated with any HOA organization.
            </AlertDescription>
          </Alert>
        </div>

        <!-- Main Content -->
        <div v-else class="space-y-6">
          <!-- Organization Info -->
          <AppCard class="max-sm:hidden">
            <div class="p-6 space-y-1.5">
              <CardTitle>{{ organization.name }}</CardTitle>
              <CardDescription v-if="organization.street_address">
                {{ organization.street_address }}
              </CardDescription>
            </div>
          </AppCard>

          <AppTabLine v-model="activeTab" :items="tabItems" label="User views" />

          <AppTabPanels :value="activeTab" :items="tabItems">
            <!-- Users with Accounts Tab -->
            <!-- Phone: look someone up (AppAzList: sticky search, A–Z). -->
            <div v-if="activeTab === 'users' && phone" data-testid="accounts-phone">
              <AppAzList
                v-model:query="searchQuery"
                :groups="accountGroups"
                :row-key="(m: any) => m.id"
                search-label="Search accounts"
                :empty-title="searchQuery ? 'No matches' : 'No accounts yet'"
                :empty-description="
                  searchQuery
                    ? 'No account matches that search.'
                    : 'People who can sign in appear here once a member record is linked to a login.'
                "
              >
                <template #row="{ row }">
                  <AppGroupedRow
                    :title="`${row.first_name ?? ''} ${row.last_name ?? ''}`.trim() || row.user?.email || row.email"
                    :meta="accountMeta(row)"
                    :status="dotStatus(row.status as string)"
                    :status-label="String(row.status ?? '')"
                    data-testid="account-row"
                  >
                    <template #trailing>
                      <DropdownMenu>
                        <DropdownMenuTrigger as-child>
                          <AppButton variant="ghost" size="icon-sm" class="min-h-11 min-w-11" aria-label="Account actions">
                            <Icon name="lucide:more-horizontal" />
                          </AppButton>
                        </DropdownMenuTrigger>
                        <AppDropdownMenuContent align="end">
                          <DropdownMenuItem v-if="row.status !== 'active'" @click="handleUpdateStatus(row, 'active')">
                            <Icon name="lucide:check" class="w-4 h-4 mr-2" />
                            Activate
                          </DropdownMenuItem>
                          <DropdownMenuItem v-if="row.status !== 'inactive'" @click="handleUpdateStatus(row, 'inactive')">
                            <Icon name="lucide:pause" class="w-4 h-4 mr-2" />
                            Deactivate
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem @click="navigateToOrg('/admin/members')">
                            <Icon name="lucide:edit" class="w-4 h-4 mr-2" />
                            Edit Member
                          </DropdownMenuItem>
                        </AppDropdownMenuContent>
                      </DropdownMenu>
                    </template>
                  </AppGroupedRow>
                </template>
              </AppAzList>
            </div>

            <!-- The desk: search and the grouped list, as before. -->
            <div v-else-if="activeTab === 'users'" class="space-y-4" data-testid="accounts-desk">
              <!-- Search -->
              <div class="flex flex-wrap justify-between items-center gap-3">
                <div class="relative">
                  <Icon
                    name="lucide:search"
                    class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 t-text-muted"
                  />
                  <AppInput
                    v-model="searchQuery"
                    placeholder="Search users..."
                    class="pl-10 w-64"
                  />
                </div>
                <AppButton @click="navigateToOrg('/admin/members')" variant="outline">
                  <Icon name="lucide:users" class="w-4 h-4 mr-2" />
                  Manage Members
                </AppButton>
              </div>

              <!-- Accounts: one grouped list -->
              <AppGroupedList
                :empty="!filteredMembersWithAccounts.length"
                empty-icon="lucide:users"
                :empty-title="searchQuery ? 'No matches' : 'No accounts yet'"
                :empty-description="
                  searchQuery
                    ? 'No account matches that search.'
                    : 'People who can sign in appear here once a member record is linked to a login.'
                "
              >
                <template #empty-actions>
                  <AppButton v-if="searchQuery" variant="outline" @click="searchQuery = ''">
                    Clear search
                  </AppButton>
                </template>
                <div
                  v-for="row in filteredMembersWithAccounts"
                  :key="row.id"
                  data-record-row
                  class="flex items-center gap-3 px-4 py-3"
                >
                  <div class="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center text-sm font-medium text-primary shrink-0">
                    {{ row.first_name?.[0] || "" }}{{ row.last_name?.[0] || "" }}
                  </div>
                  <div class="min-w-0 flex-1">
                    <p class="type-card truncate">{{ row.first_name }} {{ row.last_name }}</p>
                    <p class="type-meta truncate">
                      {{ row.user?.email || row.email }}<template v-if="formatUnits(row) !== 'N/A'"> · {{ formatUnits(row) }}</template>
                    </p>
                    <p class="type-meta mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span class="font-medium t-text-secondary">{{ getRoleDisplay(row.role) }}</span>
                      <AppStatusDot :tone="statusTone(row.status as string)" :label="String(row.status ?? '')" class="capitalize" />
                      <template v-for="seen in [seenFor(row.user?.id)]" :key="seen.kind">
                        <span v-if="seen.kind === 'loading'" class="inline-block h-3 w-20 rounded bg-muted animate-pulse" aria-hidden="true" />
                        <time v-else-if="seen.kind === 'seen'" :datetime="seen.iso" :title="new Date(seen.iso).toLocaleString()">{{ seen.label }}</time>
                        <span v-else-if="seen.kind === 'never'">{{ seen.label }}</span>
                      </template>
                    </p>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger as-child>
                      <AppButton variant="ghost" size="icon-sm" aria-label="Account actions">
                        <Icon name="lucide:more-horizontal" />
                      </AppButton>
                    </DropdownMenuTrigger>
                    <AppDropdownMenuContent align="end">
                      <DropdownMenuItem v-if="row.status !== 'active'" @click="handleUpdateStatus(row, 'active')">
                        <Icon name="lucide:check" class="w-4 h-4 mr-2" />
                        Activate
                      </DropdownMenuItem>
                      <DropdownMenuItem v-if="row.status !== 'inactive'" @click="handleUpdateStatus(row, 'inactive')">
                        <Icon name="lucide:pause" class="w-4 h-4 mr-2" />
                        Deactivate
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem @click="navigateToOrg('/admin/members')">
                        <Icon name="lucide:edit" class="w-4 h-4 mr-2" />
                        Edit Member
                      </DropdownMenuItem>
                    </AppDropdownMenuContent>
                  </DropdownMenu>
                </div>
              </AppGroupedList>
            </div>

            <!-- Join Requests Tab -->
            <div v-if="activeTab === 'requests'" class="space-y-4">
              <!-- Phone: the queue, oldest first; a row opens the request in a sheet. -->
              <AppGroupedList
                v-if="phone"
                as="ul"
                aria-label="Join requests, oldest first"
                :empty="!orderedJoinRequests.length"
                empty-icon="lucide:inbox"
                empty-title="Nothing waiting"
                empty-description="Residents asking to join this community land here for your review."
                data-testid="join-requests-phone"
              >
                <li v-for="request in orderedJoinRequests" :key="request.id" data-record-row>
                  <AppGroupedRow
                    button
                    :title="requesterName(request)"
                    :meta="requestMeta(request)"
                    :trailing="requestAge(request)"
                    data-testid="join-request-row"
                    @click="showRequest(request)"
                  />
                </li>
              </AppGroupedList>

              <template v-else>
              <!-- Info Box -->
              <p class="rounded-xl bg-info/10 p-4 text-sm t-text">
                    <strong>Join Requests:</strong>
                    Users who have registered and requested to join your HOA will appear here.
                    Review their details and approve or reject their request.
                  </p>

              <!-- Requests List -->
              <section class="space-y-2">
                <div>
                  <h2 class="type-section">Pending Join Requests</h2>
                  <p class="type-meta">Review and process requests from users who want to join your HOA</p>
                </div>
                <AppGroupedList
                  :empty="!orderedJoinRequests.length"
                  empty-icon="lucide:inbox"
                  empty-title="Nothing waiting"
                  empty-description="Residents asking to join this community land here for your review."
                >
                    <div
                      v-for="request in orderedJoinRequests"
                      :key="request.id"
                      class="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between"
                      data-testid="join-request-desk-row"
                    >
                      <div class="flex-1">
                        <div class="flex items-center gap-3 mb-2">
                          <div
                            class="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-sm font-semibold text-primary"
                          >
                            {{ request.user?.first_name?.[0] || '' }}{{ request.user?.last_name?.[0] || '' }}
                          </div>
                          <div>
                            <p class="font-medium">
                              {{ request.user?.first_name }} {{ request.user?.last_name }}
                            </p>
                            <p class="text-sm t-text-secondary">{{ request.user?.email }}</p>
                          </div>
                        </div>
                        <div class="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm mt-3">
                          <div>
                            <span class="t-text-muted">Unit:</span>
                            <span class="ml-2 font-medium">{{ request.unit_number || 'Not specified' }}</span>
                          </div>
                          <div>
                            <span class="t-text-muted">Type:</span>
                            <span class="ml-2 font-medium capitalize">{{ request.member_type || 'Not specified' }}</span>
                          </div>
                          <div>
                            <span class="t-text-muted">Requested:</span>
                            <span class="ml-2">{{ formatDate(request.date_created) }}</span>
                          </div>
                        </div>
                        <p v-if="request.message" class="text-sm t-text-secondary mt-2 italic">
                          "{{ request.message }}"
                        </p>
                      </div>
                      <div class="flex gap-2 sm:ml-4">
                        <AppButton
                          @click="openApproveModal(request)"
                          size="sm"
                          variant="default"
                        >
                          <Icon name="lucide:check" class="w-4 h-4 mr-1" />
                          Approve
                        </AppButton>
                        <AppButton
                          @click="askDecline(request)"
                          size="sm"
                          variant="destructive"
                          :disabled="isRejecting === request.id"
                        >
                          <Icon name="lucide:x" class="w-4 h-4 mr-1" />
                          Decline
                        </AppButton>
                      </div>
                    </div>
                </AppGroupedList>
              </section>
              </template>
            </div>

            <!-- Connect Users Tab -->
            <div v-if="activeTab === 'connect'" class="space-y-4">
              <!-- Info Box -->
              <p class="rounded-xl bg-info/10 p-4 text-sm t-text">
                    <strong>Connect Users:</strong>
                    These are member records that don't have a linked user account.
                    You can connect them to existing user accounts so members can log in.
                  </p>

              <!-- Members without accounts list -->
              <section class="space-y-2">
                <div>
                  <h2 class="type-section">Members Without Accounts</h2>
                  <p class="type-meta">Connect these members to existing user accounts to give them login access</p>
                </div>
                <!-- Phone: a row opens the link-account sheet. -->
                <AppGroupedList
                  v-if="phone"
                  as="ul"
                  :empty="!membersWithoutAccounts?.length"
                  empty-icon="lucide:check-circle"
                  empty-title="Everyone is connected"
                  empty-description="Every member record is already linked to a login."
                  data-testid="connect-phone"
                >
                  <li v-for="member in membersWithoutAccounts" :key="member.id" data-record-row>
                    <AppGroupedRow
                      button
                      :title="`${member.first_name ?? ''} ${member.last_name ?? ''}`.trim() || member.email || 'Member'"
                      :meta="member.email || 'No email'"
                      :status="dotStatus(member.status)"
                      :status-label="String(member.status ?? '')"
                      data-testid="connect-row"
                      @click="openConnectModal(member)"
                    />
                  </li>
                </AppGroupedList>
                <AppGroupedList
                  v-else
                  :empty="!membersWithoutAccounts?.length"
                  empty-icon="lucide:check-circle"
                  empty-title="Everyone is connected"
                  empty-description="Every member record is already linked to a login."
                >
                  <div
                    v-for="member in membersWithoutAccounts"
                    :key="member.id"
                    class="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div class="flex items-center gap-3 min-w-0">
                      <div
                        class="w-10 h-10 shrink-0 rounded-full t-bg-alt flex items-center justify-center text-sm font-semibold t-text-secondary"
                      >
                        {{ member.first_name?.[0] || '' }}{{ member.last_name?.[0] || '' }}
                      </div>
                      <div class="min-w-0">
                        <p class="type-card truncate">
                          {{ member.first_name }} {{ member.last_name }}
                        </p>
                        <p class="type-meta truncate">{{ member.email || 'No email' }}</p>
                      </div>
                    </div>
                    <div class="flex items-center gap-4">
                      <AppStatusDot :tone="statusTone(member.status)" :label="String(member.status ?? '')" class="capitalize" />
                      <AppButton @click="openConnectModal(member)" size="sm" variant="outline" data-testid="connect-open">
                        <Icon name="lucide:link" class="w-4 h-4 mr-1" />
                        Connect Account
                      </AppButton>
                    </div>
                  </div>
                </AppGroupedList>
              </section>
            </div>
          </AppTabPanels>

          <!-- Approve Join Request Modal -->
          <AppBottomSheet
            v-model:open="showApproveModal"
            title="Approve Join Request"
            description="Approve this request and create a member record for the user."
            size="md"
            :persistent="isApproving"
          >
              <form v-if="selectedRequest" id="approve-join-request-form" class="grid gap-4 py-4" data-testid="approve-sheet" @submit.prevent="handleApproveRequest">
                <!-- User Info -->
                <div class="flex items-center gap-4 p-4 t-bg-subtle rounded-lg">
                  <div
                    class="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center text-lg font-semibold text-primary"
                  >
                    {{ selectedRequest.user?.first_name?.[0] || '' }}{{ selectedRequest.user?.last_name?.[0] || '' }}
                  </div>
                  <div>
                    <p class="font-medium">
                      {{ selectedRequest.user?.first_name }} {{ selectedRequest.user?.last_name }}
                    </p>
                    <p class="text-sm t-text-secondary">{{ selectedRequest.user?.email }}</p>
                  </div>
                </div>

                <!-- Request Details -->
                <div v-if="selectedRequest.unit_number || selectedRequest.member_type" class="grid grid-cols-2 gap-4 text-sm">
                  <div v-if="selectedRequest.unit_number">
                    <span class="t-text-muted">Requested Unit:</span>
                    <span class="ml-2 font-medium">{{ selectedRequest.unit_number }}</span>
                  </div>
                  <div v-if="selectedRequest.member_type">
                    <span class="t-text-muted">Member Type:</span>
                    <span class="ml-2 font-medium capitalize">{{ selectedRequest.member_type }}</span>
                  </div>
                </div>

                <!-- Role Selection -->
                <div class="grid gap-2">
                  <Label for="approve-role">Assign Role</Label>
                  <select
                    id="approve-role"
                    v-model="approveForm.roleId"
                    class="w-full p-2 border rounded"
                  >
                    <option
                      v-for="role in roleOptions"
                      :key="role.value"
                      :value="role.value"
                    >
                      {{ role.label }}
                    </option>
                  </select>
                  <p class="text-xs t-text-muted">
                    HOA Admins can manage members, documents, and settings
                  </p>
                </div>

                <!-- Unit Selection -->
                <div class="grid gap-2">
                  <Label for="approve-unit">Assign to Unit (Optional)</Label>
                  <select
                    id="approve-unit"
                    v-model="approveForm.unitId"
                    class="w-full p-2 border rounded"
                  >
                    <option :value="null">No Unit</option>
                    <option
                      v-for="unit in units"
                      :key="unit.id"
                      :value="unit.id"
                    >
                      {{ unit.unit_number }}
                    </option>
                  </select>
                </div>

                <p class="type-meta" data-testid="approve-grants">
                  Approving gives {{ requesterName(selectedRequest) }} access to {{ organization?.name || "this community" }}.
                </p>
              </form>
              <template #footer>
                <AppButton
                  type="button"
                  @click="showApproveModal = false"
                  variant="outline"
                  :disabled="isApproving"
                >
                  Cancel
                </AppButton>
                <AppButton type="submit" form="approve-join-request-form" :disabled="isApproving" data-testid="approve-confirm">
                  <Icon
                    v-if="isApproving"
                    name="lucide:loader-2"
                    class="w-4 h-4 mr-2 animate-spin"
                  />
                  Approve & Create Member
                </AppButton>
              </template>
          </AppBottomSheet>

          <!-- The request itself (phones): who, what they asked for, Approve or Decline. -->
          <AppBottomSheet
            :open="requestSheetOpen && !!openRequest"
            :title="openRequest ? requesterName(openRequest) : 'Join request'"
            :description="openRequest ? waitedLine(openRequest) : undefined"
            :confirm-discard="false"
            :detents="['medium', 'large']"
            @update:open="(v: boolean) => (requestSheetOpen = v)"
          >
            <div v-if="openRequest" class="space-y-4 p-1" data-testid="join-request-sheet">
              <AppGroupedList as="dl">
                <AppGroupedField label="Email" :value="openRequest.user?.email || '—'" />
                <AppGroupedField label="Unit" :value="openRequest.unit_number || 'Not specified'" />
                <AppGroupedField label="Type" :value="openRequest.member_type ? String(openRequest.member_type).replace(/^./, (c: string) => c.toUpperCase()) : 'Not specified'" />
                <AppGroupedField label="Requested" :value="formatDate(openRequest.date_created)" />
              </AppGroupedList>
              <p v-if="openRequest.message" class="type-meta italic">“{{ openRequest.message }}”</p>
              <div class="flex flex-wrap justify-end gap-2">
                <AppButton variant="ghost" class="min-h-11" data-testid="join-request-decline" @click="askDecline(openRequest)">Decline</AppButton>
                <AppButton class="min-h-11" data-testid="join-request-approve" @click="openApproveModal(openRequest)">Approve…</AppButton>
              </div>
            </div>
          </AppBottomSheet>

          <!-- Decline, with an optional reason kept on the request. -->
          <AppBottomSheet
            :open="!!declining"
            :title="declining ? `Decline ${requesterName(declining)}'s request?` : 'Decline'"
            :description="declining ? 'They will not be added to this community.' : undefined"
            :persistent="!!isRejecting"
            @update:open="(v: boolean) => !v && (declining = null)"
          >
            <form v-if="declining" class="space-y-4 p-1" data-testid="decline-sheet" @submit.prevent="handleRejectRequest">
              <div class="space-y-1.5">
                <label for="decline-join-reason" class="text-sm font-medium t-text">Reason (optional)</label>
                <AppTextarea id="decline-join-reason" v-model="declineReason" rows="3" data-testid="decline-reason" />
              </div>
              <div class="flex flex-wrap justify-end gap-2">
                <AppButton type="button" variant="ghost" class="min-h-11" @click="declining = null">Cancel</AppButton>
                <AppButton type="submit" variant="destructive" class="min-h-11" :disabled="!!isRejecting" data-testid="decline-confirm">
                  {{ isRejecting ? "Declining…" : "Decline" }}
                </AppButton>
              </div>
            </form>
          </AppBottomSheet>

          <!-- Link a login to a member record: a person picker with a search. -->
          <UsersLinkAccountSheet
            v-model:open="showConnectModal"
            :member="selectedMemberForConnect"
            :busy="isConnecting"
            @pick="handleConnectUser"
          />
        </div>
      </PageContainer>
  </div>
</template>
