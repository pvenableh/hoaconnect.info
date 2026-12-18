<script setup lang="ts">
import { toast } from "vue-sonner";
import { normalizeActsAs, normalizeUnitLinkType, REPRESENTATIVE, residencyFor, residencyLabel } from "#core/shared/members/residency";
import type { RosterSortKey } from "#core/shared/members/roster-sort";
import { DEFAULT_ROSTER_FILTER, rosterView, type PortalFilter, type StatusFilter } from "#core/shared/members/roster-filters";
import { navEntry } from "#core/shared/nav/registry";
import { isCurrentBoardTerm } from "#core/shared/roles/role-context";
import { HELPER_AREA_KEYS } from "#core/shared/roles/area-grants";
import { HELPER_AREA_COPY } from "#core/shared/roles/helper-area-copy";
import {
  ONBOARDING_INVITATION_FIELDS,
  isOutstandingInvitation,
  onboardingIndexFor,
  type MemberOnboarding,
} from "#core/shared/members/onboarding";
import { failureReason } from "#core/shared/failure-reason";

const { confirm } = useConfirm();

const {
  list: listMembers,
  create: createMember,
  update: updateMember,
  remove: removeMember,
} = useDirectusItems("hoa_members");
const { list: listInvitations, update: updateInvitation } = useDirectusItems("hoa_invitations");
const { list: listUnits } = useDirectusItems("hoa_units");

// Secured API function for member-unit assignment (admin-only)
const assignMemberUnit = async (
  memberId: string,
  unitId: string,
  isPrimaryUnit = true,
  memberType?: string | null,
  representative?: { actsAs: string; authorizedBy: string; authorizedOn: string; endsOn: string; canVote: boolean; canManageBilling: boolean }
) => {
  return await $fetch("/api/hoa/member-units/assign", {
    method: "POST",
    body: { memberId, unitId, isPrimaryUnit, memberType, representative },
  });
};
const { buildOrgPath, navigateToOrg } = useOrgNavigation();

// The selected view lives in `?tab=` so it is linkable and survives a refresh,
// but via router.replace — Back leaves the page rather than stepping backwards
// through tabs. Declared BEFORE the await below: composables should not be
// called after a top-level await in setup.
const activeTab = useTabQuery({
  values: ["members", "invite", "pending", "board"],
  fallback: "members",
});
// Read by the `?member=` deep link below (after the await, so taken here).
const memberRoute = useRoute();
const memberRouter = useRouter();

// Await to ensure org is loaded during SSR
const { currentOrg, selectedOrgId, isLoading } = await useSelectedOrg();

// Computed organization from the composable
const organization = computed(() => currentOrg.value?.organization || null);

// Use selectedOrgId directly (primitive value) for immediate reactivity
const orgId = computed(() => selectedOrgId.value);

// "Helps with" (docs/spec-delegation.md): the areas each member holds as a
// helper, from the admin-only GET /api/org/area-grants. Committee areas show on
// the team page, not here. Empty before the schema script (the read fails).
const { data: helperOpen, refresh: refreshHelpers } = await useAsyncData(
  () => `member-helper-areas-${orgId.value}`,
  () =>
    orgId.value
      ? $fetch<{ open: Array<{ area: string; member: string | null }> }>("/api/org/area-grants", { query: { orgId: orgId.value } })
          .then((r) => r.open)
          .catch(() => [])
      : Promise.resolve([]),
  { server: false, watch: [orgId], default: () => [] },
);
const helperAreasOf = (memberId: string) => {
  const held = new Set((helperOpen.value ?? []).filter((r) => r.member === memberId).map((r) => r.area));
  return HELPER_AREA_KEYS.filter((k) => held.has(k)).map((k) => HELPER_AREA_COPY[k].label);
};

// "Posting paused" (docs/spec-member-restrictions.md): pauses in force, from
// the admin-only GET /api/org/member-restrictions (anyone else gets nothing).
const { data: pausedOpen, refresh: refreshPaused } = await useAsyncData(
  () => `member-posting-paused-${orgId.value}`,
  () =>
    orgId.value
      ? $fetch<{ open: Array<{ member: string | null }> }>("/api/org/member-restrictions", { query: { orgId: orgId.value } })
          .then((r) => r.open)
          .catch(() => [])
      : Promise.resolve([]),
  { server: false, watch: [orgId], default: () => [] },
);
const isPostingPaused = (memberId: string) => (pausedOpen.value ?? []).some((r) => r.member === memberId);

// Phase 3a: a bounced / unsubscribed chip beside the name (cleared in the roster).
const emailStatus = useMemberEmailStatus(orgId);
// Fetch members list
// Role configuration
const config = useRuntimeConfig();
const roleOptions = [
  { value: config.public.directusRoleHoaAdmin, label: "HOA Admin" },
  { value: config.public.directusRoleMember, label: "Member" },
];

// Get role display name
const getRoleDisplay = (roleId: string | null | undefined): string => {
  if (!roleId) return "—";
  const role = roleOptions.find(r => r.value === roleId);
  return role?.label || "Member";
};

const { data: allMembers, refresh: refreshMembers } = await useAsyncData(
  `hoa-members-list-${orgId.value}`,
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
          "company",
          "member_type",
          "role",
          "user.id",
          "user.first_name",
          "user.last_name",
          "status",
          "date_created",
          "units.id",
          "units.is_primary_unit",
          "units.member_type",
          "units.end_date",
          "units.acts_as",
          "units.can_vote",
          "units.can_manage_billing",
          "units.authorized_by",
          "units.authorized_on",
          "units.unit_id.id",
          "units.unit_id.unit_number",
        ],
        filter: {
          // No status filter. This used to hard-filter to
          // ["active","inactive","pending"], which made `archived` a one-way
          // trapdoor: 27 former residents at 1033 Lenox were invisible AND
          // unreachable, with no way to see or restore them. The status control
          // below decides what is shown; the query no longer decides FOR it.
          organization: { _eq: orgId.value },
        },
        sort: ["sort", "last_name"],
        // Directus defaults to 100. 1033 Lenox already holds 86 members, and
        // the status and onboarding counts below are derived from THIS list —
        // a silent truncation would under-report them, not just hide rows.
        limit: -1,
      })) as any[];

      return result || [];
    } catch (error) {
      console.error("Error fetching members:", error);
      return [];
    }
  },
  {
    watch: [orgId],
    server: false,
  }
);

// Fetch this org's invitations — ALL of them, in every status.
//
// This used to hard-filter to ["pending","expired"], which was enough for the
// Pending tab but not for the onboarding column: a member whose only invitation
// was ACCEPTED or CANCELED would have looked identical to one who was never
// asked. The Pending tab now derives its own rows from the same list, so the
// two cannot disagree about what "outstanding" means.
const { data: allInvitations, refresh: refreshInvitations } = await useAsyncData(
  `hoa-invitations-list-${orgId.value}`,
  async () => {
    if (!orgId.value) return [];
    const result = (await listInvitations({
      fields: [
        ...ONBOARDING_INVITATION_FIELDS,
        "invited_by.first_name",
        "invited_by.last_name",
        "role",
      ],
      filter: {
        organization: { _eq: orgId.value },
      },
      sort: ["-date_created"],
      // The onboarding join needs every row, and the 1033 Lenox batch alone is
      // 58 — comfortably under Directus's default 100 today, over it after two.
      limit: -1,
    })) as any[];
    return result || [];
  },
  {
    watch: [orgId],
    server: false,
  }
);

// What the Pending tab shows: invitations nobody has accepted or canceled —
// which is exactly what that tab already said it was for. Expired ones stay,
// because the fix for an expired invitation is the Resend button next to it.
const invitations = computed(() =>
  (allInvitations.value || []).filter((i: any) => isOutstandingInvitation(i))
);

// Fetch available units for dropdown
const { data: units } = await useAsyncData(
  `units-dropdown-${orgId.value}`,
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

// Board terms: only the count rides here (the tab badge). The Board tab itself is
// components/Members/BoardTerms.vue, which reads the same rows under the same key.
const { data: boardTerms } = await useBoardTerms(orgId);
const activeBoardTerms = computed(() =>
  (boardTerms.value || []).filter((term: any) => isCurrentBoardTerm(term, new Date().toLocaleDateString("en-CA")))
);

// ── Membership status: what is shown, and how it is changed ────────────────
//
// ⚠️ `status` answers "is this person a current member of the community?" — a
// current owner or tenant. It does NOT mean "uses the app". Whether someone has
// ever signed in is a SEPARATE axis (`hoa_members.user`), surfaced as the
// Account column. An active member who has never logged in is normal and
// correct: 58 of 1033 Lenox's 59 active members are exactly that. Never demote
// someone's status because they have no account.
// Direct message from the roster: only for a member who has a login, never for
// yourself, and only where channels are on. The server still decides who may.
const { startDirectMessage } = useDirectMessages();
const { isEnabled: moduleEnabled } = useModules();
const { user: me } = useDirectusAuth();
const canMessage = (row: any) =>
  moduleEnabled("channels") && !!row?.user?.id && row.user.id !== me.value?.id;

// The roster's filters (core/shared/members/roster-filters): Show (membership
// status) and Portal (onboarding) are two independent axes; see the comment at
// the top of that file. The state lives here so the tab count reads the same rows.
const statusFilter = ref<StatusFilter>(DEFAULT_ROSTER_FILTER.status);
const onboardingFilter = ref<PortalFilter>(DEFAULT_ROSTER_FILTER.portal);
// The roster is a grouped list, so its column headers became this control.
const rosterSort = ref<RosterSortKey>("name");
const rosterDir = ref<"asc" | "desc">("asc");
// The no-unit alert's "Show them": the roster narrowed to exactly the members it counted.
const unlinkedOnly = ref(DEFAULT_ROSTER_FILTER.unlinkedOnly);

const onboarding = computed<Map<string, MemberOnboarding>>(() =>
  onboardingIndexFor(allMembers.value || [], allInvitations.value || [])
);

const members = computed(() =>
  rosterView(
    (allMembers.value || []) as any[],
    { status: statusFilter.value, portal: onboardingFilter.value, unlinkedOnly: unlinkedOnly.value },
    { key: rosterSort.value, dir: rosterDir.value },
    {
      stateOf: (m) => onboarding.value.get(String(m?.id))?.state,
      typeOf: (m) => residencyLabel(m)?.toLowerCase() || "",
    },
  )
);

// Archive, restore and delete act on one person; a second press waits for the first.
const rows = useSaving({ rows: true });
const setMemberStatus = async (member: any, status: string, message: string) => {
  await rows.run(member.id, async () => {
    try {
      await updateMember(member.id, { status });
      toast.success(message);
      await refreshMembers();
      // Archiving changes who counts as a member, so the org's denormalized
      // member_count has to follow.
      await recomputeCount();
    } catch (error: any) {
      console.error("Status change error:", error);
      toast.error(failureReason(error, "Failed to update member status"));
    }
  });
};

const handleArchive = async (member: any) => {
  const name = `${member.first_name || ""} ${member.last_name || ""}`.trim() || "this member";
  if (!(await confirm({ title: `Archive ${name}?`, body: "They stay on record as a former resident and can be restored.", confirmLabel: "Archive", destructive: true }))) return;
  return setMemberStatus(member, "archived", "Member archived");
};

const handleRestore = (member: any) => {
  return setMemberStatus(member, "active", "Member restored");
};

// Counts ride on the tabs so the page says how much is behind each one without
// making anyone open it. A zero count renders as no badge rather than "(0)".
// On a phone the views are two, Members · Pending (docs/plan-ux-rollout.md
// W8.2, 2.9): Invite is a sheet from the header, and the board's terms are in
// the header's ⋯ (shown as a third tab only while open).
const phone = usePhoneLayout();
const showInvite = ref(false);
const tabItems = computed(() =>
  [
    { value: "members", label: "Members", icon: "lucide:users-round", count: members.value?.length ?? 0 },
    { value: "invite", label: "Invite", icon: "lucide:user-plus" },
    { value: "pending", label: "Pending", icon: "lucide:clock", count: invitations.value?.length ?? 0 },
    { value: "board", label: "Board", icon: "lucide:award", count: activeBoardTerms.value?.length ?? 0 },
  ].filter((t) => !phone.value || t.value === "members" || t.value === "pending" || (t.value === "board" && activeTab.value === "board"))
);
// A phone that lands on ?tab=invite gets the sheet over the roster instead.
watch(
  [phone, activeTab],
  ([p, tab]) => {
    if (p && tab === "invite") {
      activeTab.value = "members";
      showInvite.value = true;
    }
  },
  { immediate: true },
);

// The header's one primary is a split: a record for residents who don't need
// system access, or an email invitation for those who do (replaces the old
// "Two ways to add members" card).
const addItems = [
  {
    label: "Add member",
    icon: "lucide:user-plus",
    description: "A record for a resident who doesn't need to log in",
    testid: "members-add",
    onSelect: () => handleAddMember(),
  },
  {
    label: "Invite by email",
    icon: "lucide:mail",
    description: "An invitation for a resident who needs system access",
    testid: "members-invite",
    onSelect: () => openInvite(),
  },
];
const roster = ref<{ enterSelection: (row?: any) => void; selecting: boolean } | null>(null);
const headerMore = computed(() =>
  phone.value
    ? [
        ...(activeTab.value === "members" && members.value.length && !roster.value?.selecting
          ? [{ label: "Select", icon: "lucide:circle-check", testid: "members-select", onSelect: () => roster.value?.enterSelection() }]
          : []),
        { label: "Board positions", icon: "lucide:award", testid: "members-board-more", onSelect: () => (activeTab.value = "board") },
        // Import is a desk tool (docs/plan-ux-rollout.md 2.8): the phone copies the link.
        { label: "Import from a computer", icon: "lucide:monitor", testid: "members-import-more", onSelect: () => importOnComputer() },
        { label: "Manage units", icon: "lucide:building", onSelect: () => navigateToOrg("/admin/units") },
      ]
    : [
        { label: "Import", icon: "lucide:file-up", testid: "members-import-more", onSelect: () => (showImport.value = true) },
        { label: "Manage units", icon: "lucide:building", onSelect: () => navigateToOrg("/admin/units") },
      ]
);

// Invite: the tab at the desk, a sheet on a phone.
const openInvite = () => {
  if (phone.value) showInvite.value = true;
  else activeTab.value = "invite";
};
const { copyDeskLink } = useDeskLink();
const importOnComputer = () =>
  copyDeskLink("Import members from a computer", "Open it on a computer to import members from a spreadsheet.", `${buildOrgPath("/admin/members")}?import=1`);

// Add member modal (for non-account members)
const showAddModal = ref(false);
const editingId = ref<string | null>(null);
const form = reactive({
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  company: "",
  member_type: "owner",
  role: config.public.directusRoleMember as string,
  unit: null as string | null,
  status: "active",
  // An owner's representative's authority, saved on the unit link.
  authorized_by: "",
  authorized_on: "",
  ends_on: "",
  can_vote: false,
  can_manage_billing: false,
  acts_as: "",
});
const saving = useSaving();
const isRepForm = computed(() => form.member_type === REPRESENTATIVE);
// "Representative" belongs to the unit, never to the person's own row.
const ownMemberType = () => (isRepForm.value ? null : form.member_type);
const assignFormUnit = (memberId: string) =>
  assignMemberUnit(
    memberId,
    form.unit!,
    true,
    form.member_type,
    isRepForm.value
      ? {
          actsAs: form.acts_as,
          authorizedBy: form.authorized_by,
          authorizedOn: form.authorized_on,
          endsOn: form.ends_on,
          canVote: form.can_vote,
          canManageBilling: form.can_manage_billing,
        }
      : undefined
  );

const resetForm = () => {
  form.first_name = "";
  form.last_name = "";
  form.email = "";
  form.phone = "";
  form.company = "";
  form.member_type = "owner";
  form.role = config.public.directusRoleMember;
  form.unit = null;
  form.status = "active";
  form.authorized_by = "";
  form.authorized_on = "";
  form.ends_on = "";
  form.can_vote = false;
  form.can_manage_billing = false;
  form.acts_as = "";
  editingId.value = null;
};

const handleAddMember = () => {
  resetForm();
  showAddModal.value = true;
};

const handleEdit = (member: any) => {
  form.first_name = member.first_name;
  form.last_name = member.last_name;
  form.email = member.email;
  form.phone = member.phone;
  form.company = member.company || "";
  // Residency comes from the unit link when it has one, so opening the form
  // shows the value the rest of the app actually resolves — not the member's
  // older fallback value, which would then be re-saved over the link's.
  const link = member.units?.find((u: any) => u.is_primary_unit) ?? member.units?.[0];
  const isRep = normalizeUnitLinkType(link?.member_type) === REPRESENTATIVE;
  form.member_type = isRep ? REPRESENTATIVE : residencyFor(member) || member.member_type || "owner";
  form.authorized_by = isRep ? link.authorized_by || "" : "";
  form.authorized_on = isRep ? String(link.authorized_on || "").slice(0, 10) : "";
  form.ends_on = isRep ? String(link.end_date || "").slice(0, 10) : "";
  form.can_vote = isRep && link.can_vote === true;
  form.can_manage_billing = isRep && link.can_manage_billing === true;
  form.acts_as = (isRep && normalizeActsAs(link.acts_as)) || "";
  form.role = member.role || config.public.directusRoleMember;
  form.status = member.status;

  const primaryUnit = member.units?.find((u: any) => u.is_primary_unit);
  const firstUnit = member.units?.[0];
  form.unit = primaryUnit?.unit_id?.id || firstUnit?.unit_id?.id || null;

  editingId.value = member.id;
  showAddModal.value = true;
};

// `?member=<id>` opens that member — the deep link Spotlight's member hits use
// (core/shared/search). The param is consumed with router.replace so a refresh
// or Back does not reopen the form the user already closed.
watch(
  [() => memberRoute.query.member, allMembers],
  ([id, rows]) => {
    if (!import.meta.client || !id || !rows) return;
    const member = (rows as any[]).find((m) => String(m.id) === String(id));
    if (!member) return;
    handleEdit(member);
    const { member: _consumed, ...rest } = memberRoute.query;
    memberRouter.replace({ query: rest });
  },
  { immediate: true },
);

// Anchor the AI assistant to the member being viewed/edited while the modal is
// open, so the assistant answers about THIS member (and keeps their own thread).
const { setContext: setAiFocus, clearContext: clearAiFocus } = useAiContext();
watch(showAddModal, (open) => {
  if (open && editingId.value) {
    setAiFocus({
      entityType: "member",
      entityId: editingId.value,
      label: `${form.first_name} ${form.last_name}`.trim() || "Member",
    });
  } else {
    clearAiFocus();
  }
});

// Keep the org's denormalized member_count in sync after member changes.
const recomputeCount = async () => {
  if (!organization.value?.id) return;
  try {
    await $fetch("/api/hoa/recompute-member-count", {
      method: "POST",
      body: { organizationId: organization.value.id },
    });
  } catch {
    /* non-fatal */
  }
};

const handleSubmit = async () => {
  if (!organization.value?.id) {
    toast.error("No organization selected");
    return;
  }
  if (isRepForm.value && !form.unit) {
    toast.error("Pick the unit they represent the owner of");
    return;
  }

  const organizationId = organization.value.id;
  await saving.run(async () => {
    let createdId: string | null = null;
    try {
      if (editingId.value) {
        await updateMember(editingId.value, {
          first_name: form.first_name,
          last_name: form.last_name,
          email: form.email,
          phone: form.phone,
          company: form.company || null,
          member_type: ownMemberType(),
          role: form.role,
          status: form.status,
        });

        // The unit select used to be write-only on CREATE — editing a member and
        // picking a unit silently did nothing. It now writes on update too, and
        // carries the residency onto the link, which is what residencyFor() reads
        // first. The endpoint is idempotent per (member, unit), so re-saving an
        // unchanged form updates that link instead of duplicating it.
        if (form.unit) {
          await assignFormUnit(editingId.value);
        }

        toast.success("Member updated");
      } else {
        const newMember = (await createMember({
          first_name: form.first_name,
          last_name: form.last_name,
          email: form.email,
          phone: form.phone,
          company: form.company || null,
          member_type: ownMemberType(),
          role: form.role,
          organization: organizationId,
          status: form.status,
        })) as any;

        createdId = newMember?.id ?? null;
        if (form.unit && createdId) {
          await assignFormUnit(createdId);
        }

        toast.success("Member added");
      }

      await refreshMembers();
      await recomputeCount();
      showAddModal.value = false;
      resetForm();
    } catch (error: any) {
      console.error("Save error:", error);
      toast.error(failureReason(error, "Failed to save member"));
      // The person was added and only their home failed: go on as an edit, so
      // pressing Save again never adds them twice.
      if (createdId) {
        editingId.value = createdId;
        await refreshMembers();
      }
    }
  });
};

const handleDelete = async (id: string) => {
  if (
    !(await confirm({
      title: "Delete this member?",
      body: "This will also remove their unit assignments.",
      confirmLabel: "Delete",
      destructive: true,
    }))
  )
    return;

  await rows.run(id, async () => {
    try {
      await removeMember(id);
      await refreshMembers();
      await recomputeCount();
      toast.success("Member deleted");
    } catch {
      toast.error("Failed to delete member");
    }
  });
};

const handleInviteSuccess = () => {
  toast.success("Invitation sent successfully!");
  refreshInvitations();
  showInvite.value = false;
  activeTab.value = "pending";
};

// Import many at once (Session 4). The setup checklist's Members step lands
// here with ?import=1; the param is consumed so Back or a refresh opens the
// page only. Only invitations still pending and unexpired block an email,
// as on the server.
const showImport = ref(false);
const openImportFromQuery = async () => {
  if (memberRoute.query.import !== "1") return;
  // On a phone the link is kept for a computer: the import is a desk tool (2.8).
  if (phone.value) {
    toast("Import members from a computer", { description: "Open this page on a computer to import from a spreadsheet." });
  } else showImport.value = true;
  const { import: _consumed, ...rest } = memberRoute.query;
  await memberRouter.replace({ query: rest });
};
onMounted(openImportFromQuery);
watch(() => memberRoute.query.import, openImportFromQuery);
const importPendingEmails = computed(() =>
  (allInvitations.value || [])
    .filter((i: any) => i.invitation_status === "pending" && (!i.expires_at || Date.parse(i.expires_at) > Date.now()))
    .map((i: any) => i.email as string | null)
);
const handleImportCreated = async (count: number) => {
  if (count > 0) await refreshInvitations();
};

// An invitation was refused because the email belongs to a member who is not a
// current, un-onboarded resident — most often one of 1033 Lenox's 27 archived
// former residents.
//
// ⚠️ The restore happens HERE, behind a confirm, because a human chose it. The
// endpoint deliberately refuses to do it: a typo'd email must never silently
// reactivate someone who moved out. This is the same status write the Restore
// button on an archived row performs, so the two paths cannot drift.
const handleInviteRestore = async (target: {
  memberId: string;
  name: string;
  currentStatus: string;
}) => {
  const verb = target.currentStatus === "archived" ? "Restore" : "Set active";
  if (
    !(await confirm({
      title: `${verb} ${target.name}?`,
      body:
        `They are currently "${target.currentStatus}". ` +
        `This only changes their membership — you still have to send the invitation afterwards.`,
      confirmLabel: verb,
    }))
  )
    return;
  await setMemberStatus(
    { id: target.memberId },
    "active",
    `${target.name} is active again — you can send the invitation now`
  );
};

useSeoMeta({
  title: "Manage Members",
  description: "Invite and manage members of your HOA",
});
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer>
        <AppPageHeader
          :eyebrow="navEntry('people')?.label"
          title="Members"
          description="Invite new members and manage existing memberships."
          :primary="organization?.id ? addItems : undefined"
          :more="organization?.id ? headerMore : undefined"
        >
        </AppPageHeader>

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
        <AppTabLine v-model="activeTab" :items="tabItems" label="Members views" />

        <AppTabPanels :value="activeTab" :items="tabItems">
          <!-- Members Tab: the roster (components/Members/Roster.vue) -->
          <MembersRoster
            v-if="activeTab === 'members'"
            ref="roster"
            v-model:status="statusFilter"
            v-model:portal="onboardingFilter"
            v-model:sort="rosterSort"
            v-model:dir="rosterDir"
            v-model:unlinked-only="unlinkedOnly"
            :members="members"
            :all-members="(allMembers || []) as any[]"
            :invitations="(allInvitations || []) as any[]"
            :onboarding="onboarding"
            :email-status="emailStatus"
            :helper-areas-of="helperAreasOf"
            :is-posting-paused="isPostingPaused"
            :can-message="canMessage"
            :role-label="getRoleDisplay"
            :organization-id="organization.id"
            @add="handleAddMember"
            @invite="openInvite"
            @import="showImport = true"
            @open="(row) => navigateTo(buildOrgPath(`/admin/members/${row.id}`))"
            @invited="refreshInvitations()"
            @edit="handleEdit"
            @archive="handleArchive"
            @restore="handleRestore"
            @delete="(row) => handleDelete(row.id)"
            @message="(row) => startDirectMessage(row.user.id)"
          />

          <!-- Invite Tab -->
          <div v-if="activeTab === 'invite'">
            <InviteMemberForm
              v-if="organization?.id"
              :organization-id="organization.id"
              @success="handleInviteSuccess"
              @restore="handleInviteRestore"
            />
          </div>

          <!-- Pending Invitations Tab (components/Members/PendingInvites.vue) -->
          <MembersPendingInvites
            v-if="activeTab === 'pending'"
            :invitations="invitations"
            :role-label="getRoleDisplay"
            @invite="openInvite"
            @changed="refreshInvitations()"
          />

          <!-- Board Tab -->
          <MembersBoardTerms v-if="activeTab === 'board' && orgId" :org-id="orgId" />
        </AppTabPanels>

        <!-- Invite by email on a phone (the desk has the Invite tab). -->
        <AppBottomSheet
          v-if="phone"
          v-model:open="showInvite"
          title="Invite by email"
          description="An invitation for a resident who needs system access."
          size="md"
          data-testid="members-invite-sheet"
        >
          <InviteMemberForm
            v-if="organization?.id && showInvite"
            :organization-id="organization.id"
            @success="handleInviteSuccess"
            @restore="handleInviteRestore"
          />
        </AppBottomSheet>

        <MembersImportSheet
          v-if="organization?.id"
          v-model:open="showImport"
          :organization-id="organization.id"
          :units="(units || []) as any[]"
          :members="(allMembers || []) as any[]"
          :pending-emails="importPendingEmails"
          @created="handleImportCreated"
        />

        <!-- Add/Edit Member Modal -->
        <AppBottomSheet
          v-model:open="showAddModal"
          :title="`${editingId ? 'Edit' : 'Add'} Member`"
          :description="
            editingId
              ? 'Save keeps the member’s details. The sections below them save as you change them.'
              : 'Adding a member without sending an invitation. They won\'t have system access.'
          "
          size="md"
        >
          <div class="grid gap-4 py-4">
            <!-- The member's own fields. The sections below save themselves and
                 stay outside it, so Enter or ⌘↩ in them never saves the member.
                 novalidate: Save has never required an email. -->
            <form id="member-form" :ref="saving.root" class="grid gap-4" novalidate @submit.prevent="handleSubmit">
              <div class="grid grid-cols-2 gap-4">
                <div class="grid gap-2">
                  <Label for="first-name">First Name</Label>
                  <AppInput id="first-name" v-model="form.first_name" required />
                </div>
                <div class="grid gap-2">
                  <Label for="last-name">Last Name</Label>
                  <AppInput id="last-name" v-model="form.last_name" required />
                </div>
              </div>

              <div class="grid gap-2">
                <Label for="email">Email</Label>
                <AppInput id="email" v-model="form.email" type="email" required />
              </div>

              <div class="grid gap-2">
                <Label for="phone">Phone</Label>
                <AppInput id="phone" v-model="form.phone" type="tel" />
              </div>

              <div class="grid gap-2">
                <Label for="company">Company</Label>
                <AppInput id="company" v-model="form.company" placeholder="Optional - for property managers" />
              </div>

              <div class="grid grid-cols-2 gap-4">
                <div class="grid gap-2">
                  <Label for="member-type">Type</Label>
                  <select
                    id="member-type"
                    v-model="form.member_type"
                    class="w-full p-2 border rounded"
                  >
                    <option value="owner">Owner</option>
                    <option value="tenant">Tenant</option>
                    <option value="representative">Owner's representative</option>
                    <option value="property_manager">Property Manager</option>
                  </select>
                </div>
                <div class="grid gap-2">
                  <Label for="member-role">Role</Label>
                  <select
                    id="member-role"
                    v-model="form.role"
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
              </div>

              <div class="grid gap-2">
                <Label for="primary-unit">Primary Unit</Label>
                <select id="primary-unit" v-model="form.unit" class="w-full p-2 border rounded">
                  <option :value="null">No Unit</option>
                  <option
                    v-for="unit in units"
                    :key="unit.id"
                    :value="unit.id"
                  >
                    {{ unit.unit_number }}
                  </option>
                </select>
                <p v-if="!units?.length" class="text-xs t-text-muted">
                  No units available.
                  <NuxtLink :to="buildOrgPath('/admin/units')" class="text-primary underline"
                    >Add units first</NuxtLink
                  >
                </p>
              </div>

              <fieldset v-if="isRepForm" class="grid gap-4 rounded-lg border t-border p-4" data-testid="representative-fields">
                <legend class="px-1 type-card">Acting for the owner</legend>
                <p class="text-xs t-text-muted">
                  They see what this unit's owner sees. They are not listed, counted or billed as an owner.
                </p>
                <div class="grid gap-2">
                  <Label for="acts-as">They are the owner's</Label>
                  <select id="acts-as" v-model="form.acts_as" class="w-full p-2 border rounded">
                    <option value="">Representative</option>
                    <option value="property_manager">Property manager</option>
                    <option value="family">Family member</option>
                    <option value="attorney">Attorney</option>
                  </select>
                  <p class="text-xs t-text-muted">Shown beside their name. It doesn't give access to the community's management.</p>
                </div>
                <div class="grid gap-2">
                  <Label for="authorized-by">Authorized by</Label>
                  <AppInput id="authorized-by" v-model="form.authorized_by" placeholder="The owner's name" />
                </div>
                <div class="grid grid-cols-2 gap-4">
                  <div class="grid gap-2">
                    <Label for="authorized-on">Authorized on</Label>
                    <DateInput id="authorized-on" v-model="form.authorized_on" />
                  </div>
                  <div class="grid gap-2">
                    <Label for="ends-on">Ends on (optional)</Label>
                    <DateInput id="ends-on" v-model="form.ends_on" />
                  </div>
                </div>
                <div class="flex items-start justify-between gap-4">
                  <div class="min-w-0">
                    <Label for="rep-can-vote">Can vote for this unit</Label>
                    <p class="text-xs t-text-muted mt-1">
                      The unit still has one vote. An owner can change what they cast; they can't change an owner's.
                    </p>
                  </div>
                  <AppSwitch id="rep-can-vote" v-model="form.can_vote" />
                </div>
                <div class="flex items-start justify-between gap-4">
                  <div class="min-w-0">
                    <Label for="rep-can-manage-billing">Can see and pay this unit's charges</Label>
                    <p class="text-xs t-text-muted mt-1">
                      Charges stay in the owner's name. They can't see the owner's saved payment methods or other units.
                    </p>
                  </div>
                  <AppSwitch id="rep-can-manage-billing" v-model="form.can_manage_billing" />
                </div>
              </fieldset>

              <div class="grid gap-2">
                <Label for="status">Status</Label>
                <select id="status" v-model="form.status" class="w-full p-2 border rounded">
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="pending">Pending</option>
                  <option value="archived">Archived</option>
                </select>
                <p class="text-xs t-text-muted">
                  Standing in the community, not app usage. A member who has
                  never signed in is still active.
                </p>
              </div>
            </form>

            <!-- Offices and jobs held, with dates: editors and the board only (the route says no to anyone else). -->
            <MembersServiceHistory v-if="editingId && orgId" :org-id="orgId" :member-id="editingId" />

            <!-- Areas this member works as a helper: admin only (the route refuses anyone else). -->
            <DelegationHelperAreaSwitches v-if="editingId && orgId" :org-id="orgId" :member="editingId" @changed="refreshHelpers()" />

            <!-- Who may use the assistant: admin or account owner only (the route refuses anyone else). -->
            <MembersAiAccess v-if="editingId && orgId" :key="editingId" class="border-t t-border pt-4" :org-id="orgId" :member="editingId" />

            <!-- Pause this member's posting: admin only (the route refuses anyone else). -->
            <RestrictionsPostingPause v-if="editingId && orgId" :org-id="orgId" :member="editingId" @changed="refreshPaused()" />
          </div>
          <template #footer>
            <AppButton
              type="button"
              @click="
                showAddModal = false;
                resetForm();
              "
              variant="outline"
            >
              Cancel
            </AppButton>
            <AppButton type="submit" form="member-form" :saving="saving.is()">Save</AppButton>
          </template>
        </AppBottomSheet>

        </div>
      </PageContainer>
  </div>
</template>
