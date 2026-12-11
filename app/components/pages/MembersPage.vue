<script setup lang="ts">
import { useDirectusAuth, useDirectusItems } from "#imports";
import { toast } from "vue-sonner";
import { normalizeActsAs, normalizeUnitLinkType, REPRESENTATIVE, residencyFor, residencyLabel } from "#core/shared/members/residency";
import { ROSTER_SORTS, sortRoster, type RosterSortKey } from "#core/shared/members/roster-sort";
import { navEntry } from "#core/shared/nav/registry";
import { isCurrentBoardTerm } from "#core/shared/roles/role-context";
import { endReasonLabel, officeLabel } from "#core/shared/responsibilities/config";
import { HELPER_AREA_KEYS } from "#core/shared/roles/area-grants";
import { HELPER_AREA_COPY } from "#core/shared/roles/helper-area-copy";
import type { BoardTermAction, BoardTermForSheet } from "~/components/Members/BoardTermSheets.vue";
import {
  ONBOARDING_INVITATION_FIELDS,
  isOutstandingInvitation,
  onboardingCounts,
  onboardingIndexFor,
  type MemberOnboarding,
  type OnboardingState,
} from "#core/shared/members/onboarding";

const { confirm } = useConfirm();

const {
  list: listMembers,
  create: createMember,
  update: updateMember,
  remove: removeMember,
} = useDirectusItems("hoa_members");
const { list: listInvitations, update: updateInvitation } = useDirectusItems("hoa_invitations");
const { list: listUnits } = useDirectusItems("hoa_units");
const { list: listBoardTerms } = useDirectusItems("hoa_board_members");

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

// Phase 3a: a bounced / unsubscribed chip beside the name, with Clear.
const emailStatus = useMemberEmailStatus(orgId);
const clearEmailStatus = async (memberId: string, what: "bounced" | "opt_out") => {
  try {
    const res = await emailStatus.clear(memberId, what);
    if (res.recordError) toast.warning(`Cleared, but not recorded in the ledger: ${res.recordError}`);
    else toast.success(what === "bounced" ? "Email to this member resumes" : "Back on community email");
  } catch (e: any) {
    toast.error(e?.data?.message || e?.statusMessage || "Couldn't clear that");
  }
};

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

// Fetch board member terms
const { data: boardTerms, refresh: refreshBoardTerms } = await useAsyncData(
  `board-terms-${orgId.value}`,
  async () => {
    if (!orgId.value) return [];
    try {
      const result = (await listBoardTerms({
        fields: [
          "id",
          "title",
          "term_start",
          "term_end",
          "message",
          "status",
          "end_reason",
          "holder_name",
          "hoa_member.id",
          "hoa_member.first_name",
          "hoa_member.last_name",
          "hoa_member.email",
        ],
        filter: {
          hoa_member: {
            organization: { _eq: orgId.value },
          },
        },
        sort: ["-term_start", "title"],
      })) as any[];
      return result || [];
    } catch (error) {
      console.error("Error fetching board terms:", error);
      return [];
    }
  },
  {
    watch: [orgId],
    server: false,
  }
);

// Board title options
const boardTitleOptions = [
  { value: "president", label: "President" },
  { value: "vice_president", label: "Vice President" },
  { value: "secretary", label: "Secretary" },
  { value: "treasurer", label: "Treasurer" },
  { value: "director", label: "Director" },
];

// The Board tab shows the board as it stood on a day (plan §3.4, "As of").
// Today by default. "In office" is the one definition the rest of the app
// uses, `isCurrentBoardTerm` (a published term whose dates include the day).
const localToday = () => new Date().toLocaleDateString("en-CA");
const boardAsOf = ref(localToday());
const boardAsOfIsToday = computed(() => !boardAsOf.value || boardAsOf.value === localToday());
const boardDay = computed(() => boardAsOf.value || localToday());

const activeBoardTerms = computed(() =>
  (boardTerms.value || []).filter((term: any) => isCurrentBoardTerm(term, boardDay.value))
);

const pastBoardTerms = computed(() =>
  (boardTerms.value || []).filter((term: any) => !isCurrentBoardTerm(term, boardDay.value))
);

// A term can still be ended or moved to another office while it has not ended:
// no recorded reason, and no end date already behind us.
const isOpenTerm = (term: any) =>
  !term.end_reason && (!term.term_end || String(term.term_end).slice(0, 10) >= localToday());

const termPerson = (term: any): string =>
  [term.hoa_member?.first_name, term.hoa_member?.last_name].filter(Boolean).join(" ") ||
  term.holder_name ||
  "Former member";

const termInitials = (term: any): string =>
  term.hoa_member
    ? `${term.hoa_member.first_name?.[0] || ""}${term.hoa_member.last_name?.[0] || ""}`
    : (termPerson(term)[0] ?? "");

// The three actions on a term, each a sheet (components/Members/BoardTermSheets.vue).
const termAction = ref<BoardTermAction | null>(null);
const termForAction = ref<BoardTermForSheet | null>(null);
const startTermAction = (action: BoardTermAction, term: any) => {
  termForAction.value = term;
  termAction.value = action;
};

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

const MEMBER_STATUSES = ["active", "inactive", "pending", "archived"] as const;

// "Current" is the default because it is what this page showed before there was
// a control at all — the filter adds reach, it does not change what an admin
// sees on arrival.
const CURRENT_STATUSES = ["active", "inactive", "pending"];

const statusFilter = ref<"current" | "all" | (typeof MEMBER_STATUSES)[number]>("current");

const statusFilterOptions = [
  { value: "current", label: "Current" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "pending", label: "Pending" },
  { value: "archived", label: "Archived" },
  { value: "all", label: "All" },
];

const statusFilteredMembers = computed(() => {
  const rows = allMembers.value || [];
  if (statusFilter.value === "all") return rows;
  if (statusFilter.value === "current") {
    return rows.filter((m: any) => CURRENT_STATUSES.includes(m.status));
  }
  return rows.filter((m: any) => m.status === statusFilter.value);
});

// How many people sit behind each option, so an admin can see that there ARE
// archived records without first switching to them.
const statusCounts = computed(() => {
  const rows = allMembers.value || [];
  const counts: Record<string, number> = {
    all: rows.length,
    current: rows.filter((m: any) => CURRENT_STATUSES.includes(m.status)).length,
  };
  for (const st of MEMBER_STATUSES) {
    counts[st] = rows.filter((m: any) => m.status === st).length;
  }
  return counts;
});

// ── Portal onboarding: the OTHER axis ──────────────────────────────────────
//
// ⚠️ Read the comment on MEMBER_STATUSES above first. This block answers a
// completely different question from `status`, and the whole point of keeping
// them side by side is that neither is ever expressed as the other. Nothing
// here reads or writes `hoa_members.status`; the filter below narrows what is
// SHOWN and never what anyone IS.
//
// It replaces a column that answered only "does a user row exist" with Yes/No.
// The missing middle was the expensive one: with the 58-invitation batch about
// to go out at 1033 Lenox, "we asked and they have not joined" and "we never
// asked" are the two states an admin has to be able to tell apart.
const onboarding = computed<Map<string, MemberOnboarding>>(() =>
  onboardingIndexFor(allMembers.value || [], allInvitations.value || [])
);

const onboardingFilter = ref<"all" | OnboardingState>("all");

const onboardingFilterOptions: Array<{ value: "all" | OnboardingState; label: string }> = [
  { value: "all", label: "Any" },
  { value: "account", label: "Has account" },
  { value: "invited", label: "Invited" },
  { value: "not_invited", label: "Not invited" },
];

// Counted over the status-filtered rows, so with Show set to Current the
// answer reads as "of my current members, N are not on the portal" — which is
// the question management actually asks.
const onboardingStateCounts = computed(() =>
  onboardingCounts(statusFilteredMembers.value, allInvitations.value || [])
);

const memberOnboarding = (member: any): MemberOnboarding | null =>
  onboarding.value.get(String(member?.id)) ?? null;

const onboardingTone = (state: OnboardingState | undefined) =>
  state === "account" ? "good" : state === "invited" ? "info" : "neutral";

// The badge says the state; the tooltip says how it was reached. Worth having
// for one case in particular: someone whose invitation was CANCELED reads as
// "Not invited", which is the correct next action but a confusing thing to be
// told about a person you remember inviting.
const onboardingHint = (member: any): string => {
  const state = memberOnboarding(member);
  if (!state) return "";
  if (state.state === "account") return "Has signed up and can log in.";
  if (state.state === "invited") {
    const when = state.invitedAt ? ` Sent ${formatDate(state.invitedAt)}.` : "";
    return state.expired
      ? `Invited, and the invitation has expired — resend it from the Pending tab.${when}`
      : `Invited, not accepted yet.${when}`;
  }
  if (state.lastInvitationStatus === "canceled") {
    return "Never joined. Their last invitation was canceled, so nothing is outstanding.";
  }
  if (state.lastInvitationStatus === "accepted") {
    return "An invitation was accepted, but no account is linked to this member record.";
  }
  return "No account and no invitation outstanding.";
};

// The roster is a grouped list, so its column headers became this control.
const rosterSort = ref<RosterSortKey>("name");
const rosterDir = ref<"asc" | "desc">("asc");

// The no-unit alert's "Show them": the roster narrowed to exactly the members it counted.
const unlinkedOnly = ref(false);

const members = computed(() => {
  const rows = statusFilteredMembers.value;
  let filtered =
    onboardingFilter.value === "all"
      ? rows
      : rows.filter((m: any) => memberOnboarding(m)?.state === onboardingFilter.value);
  if (unlinkedOnly.value) filtered = filtered.filter((m: any) => isUnlinked(m));
  return sortRoster(filtered as any[], rosterSort.value, rosterDir.value, (m) => residencyLabel(m)?.toLowerCase() || "");
});

// The board dropdown picks from ACTIVE members only. It used to read the same
// list as the table, which was safe only because the query hid archived people;
// now that they are fetched, a former resident could otherwise be appointed to
// the board.
const activeMembers = computed(() =>
  (allMembers.value || []).filter((m: any) => m.status === "active")
);

// ── Unlinked members ───────────────────────────────────────────────────────
//
// An ACTIVE member with no hoa_member_units row has no unit, which means
// residencyFor() has nothing to resolve from and falls back to the member's own
// member_type. That fallback is a transition mechanism with a visible end state,
// and this alert is what makes the end state visible: 605 Lincoln Road has 33
// active members and ZERO links, 1033 Lenox has 4.
const unlinkedActiveMembers = computed(() =>
  (allMembers.value || []).filter(
    (m: any) => m.status === "active" && !(m.units || []).length
  )
);

const isUnlinked = (member: any) =>
  member.status === "active" && !(member.units || []).length;

// The row shows the residency the REST of the app resolves (residencyFor: link
// first, member second), so it cannot disagree with the mail audiences about who
// is a tenant; an unknown one is left out rather than shown as "—".

const showUnlinkedOnly = () => {
  statusFilter.value = "active";
  // Otherwise the portal filter could hide the very rows the alert just
  // offered to show.
  onboardingFilter.value = "all";
  unlinkedOnly.value = true;
};
// Picking another filter means the admin has moved on from the alert's list.
watch([statusFilter, onboardingFilter], () => {
  if (statusFilter.value !== "active" || onboardingFilter.value !== "all") unlinkedOnly.value = false;
});

const setMemberStatus = async (member: any, status: string, message: string) => {
  try {
    await updateMember(member.id, { status });
    toast.success(message);
    await refreshMembers();
    // Archiving changes who counts as a member, so the org's denormalized
    // member_count has to follow.
    await recomputeCount();
  } catch (error: any) {
    console.error("Status change error:", error);
    toast.error(error.message || "Failed to update member status");
  }
};

const handleArchive = async (member: any) => {
  const name = `${member.first_name || ""} ${member.last_name || ""}`.trim() || "this member";
  if (!(await confirm({ title: `Archive ${name}?`, body: "They stay on record as a former resident and can be restored.", confirmLabel: "Archive", destructive: true }))) return;
  return setMemberStatus(member, "archived", "Member archived");
};

const handleRestore = (member: any) => {
  return setMemberStatus(member, "active", "Member restored");
};

// Name, email and role identify a member; everything else is context, so it
// drops away on a phone rather than forcing the table sideways.

const statusTone = (status: string) =>
  status === "active" ? "good" : status === "archived" ? "neutral" : "warn";

// Counts ride on the tabs so the page says how much is behind each one without
// making anyone open it. A zero count renders as no badge rather than "(0)".
const tabItems = computed(() => [
  { value: "members", label: "Members", icon: "lucide:users-round", count: members.value?.length ?? 0 },
  { value: "invite", label: "Invite", icon: "lucide:user-plus" },
  { value: "pending", label: "Pending", icon: "lucide:clock", count: invitations.value?.length ?? 0 },
  { value: "board", label: "Board", icon: "lucide:award", count: activeBoardTerms.value?.length ?? 0 },
]);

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
    onSelect: () => {
      activeTab.value = "invite";
    },
  },
];
const headerMore = [
  { label: "Import", icon: "lucide:file-up", testid: "members-import-more", onSelect: () => (showImport.value = true) },
  { label: "Manage units", icon: "lucide:building", onSelect: () => navigateToOrg("/admin/units") },
];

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
        organization: organization.value.id,
        status: form.status,
      })) as any;

      if (form.unit && newMember?.id) {
        await assignFormUnit(newMember.id);
      }

      toast.success("Member added");
    }

    await refreshMembers();
    await recomputeCount();
    showAddModal.value = false;
    resetForm();
  } catch (error: any) {
    console.error("Save error:", error);
    toast.error(error.message || "Failed to save member");
  }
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

  try {
    await removeMember(id);
    await refreshMembers();
    await recomputeCount();
    toast.success("Member deleted");
  } catch (error) {
    toast.error("Failed to delete member");
  }
};

const handleInviteSuccess = () => {
  toast.success("Invitation sent successfully!");
  refreshInvitations();
  activeTab.value = "pending";
};

// Import many at once (Session 4). The setup checklist's Members step lands
// here with ?import=1; the param is consumed so Back or a refresh opens the
// page only. Only invitations still pending and unexpired block an email,
// as on the server.
const showImport = ref(false);
const openImportFromQuery = async () => {
  if (memberRoute.query.import !== "1") return;
  showImport.value = true;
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

// Cancel invitation
const cancellingInvitation = ref<string | null>(null);
const handleCancelInvitation = async (invitationId: string) => {
  if (!(await confirm({ title: "Cancel this invitation?", confirmLabel: "Cancel Invitation", cancelLabel: "Keep", destructive: true }))) return;

  cancellingInvitation.value = invitationId;
  try {
    await $fetch("/api/hoa/cancel-invitation", {
      method: "POST",
      body: { invitationId },
    });
    toast.success("Invitation canceled");
    await refreshInvitations();
  } catch (error: any) {
    toast.error(error.data?.message || "Failed to cancel invitation");
  } finally {
    cancellingInvitation.value = null;
  }
};

// Resend invitation
const resendingInvitation = ref<string | null>(null);
const handleResendInvitation = async (invitationId: string) => {
  resendingInvitation.value = invitationId;
  try {
    await $fetch("/api/hoa/resend-invitation", {
      method: "POST",
      body: { invitationId },
    });
    toast.success("Invitation resent successfully");
    await refreshInvitations();
  } catch (error: any) {
    toast.error(error.data?.message || "Failed to resend invitation");
  } finally {
    resendingInvitation.value = null;
  }
};

// Add a board position. Edit, end and change office are the sheets above
// (components/Members/BoardTermSheets.vue); Delete is below.
const showBoardModal = ref(false);
const boardForm = reactive({
  hoa_member: null as string | null,
  title: "director" as string,
  term_start: "",
  term_end: "",
  message: "",
  status: "published" as string,
});

const resetBoardForm = () => {
  boardForm.hoa_member = null;
  boardForm.title = "director";
  boardForm.term_start = "";
  boardForm.term_end = "";
  boardForm.message = "";
  boardForm.status = "published";
};

const handleAddBoardTerm = () => {
  resetBoardForm();
  showBoardModal.value = true;
};

const handleSubmitBoardTerm = async () => {
  if (!boardForm.hoa_member) {
    toast.error("Please select a member");
    return;
  }

  try {
    // Through the board-term route, which checks the person is a member of
    // this community (Directus cannot).
    await $fetch("/api/org/board-terms", {
      method: "POST",
      body: {
        orgId: orgId.value,
        hoa_member: boardForm.hoa_member,
        title: boardForm.title,
        term_start: boardForm.term_start || null,
        term_end: boardForm.term_end || null,
        message: boardForm.message || null,
        status: boardForm.status,
      },
    });
    toast.success("Board position added");

    await refreshBoardTerms();
    showBoardModal.value = false;
    resetBoardForm();
  } catch (error: any) {
    console.error("Save error:", error);
    toast.error(error?.data?.message || error.message || "Failed to save board position");
  }
};

// Delete is for a term entered by mistake. A real term that is over is End
// term, which keeps it. The route refuses (409) while a register job or a
// meeting's attendance depends on the term, and says which; its message is
// shown as it comes.
const handleDeleteBoardTerm = async (term: any) => {
  const ok = await confirm({
    title: `Delete ${termPerson(term)} as ${officeLabel(term.title)}?`,
    body: "Use this only for a term entered by mistake. A real term that is over should be ended, so the history stays. This cannot be undone.",
    confirmLabel: "Delete Term",
    destructive: true,
  });
  if (!ok) return;

  try {
    await $fetch(`/api/org/board-terms/${term.id}`, { method: "DELETE", query: { orgId: orgId.value } });
    await refreshBoardTerms();
    toast.success("Board position deleted");
  } catch (error: any) {
    toast.error(error?.data?.message || error?.statusMessage || error?.message || "Couldn't delete that board position");
  }
};

const formatBoardTitle = (title: string | null): string => {
  if (!title) return "Board Member";
  const option = boardTitleOptions.find((o) => o.value === title);
  return option?.label || title.replace(/_/g, " ");
};

const getBoardTitleColor = (title: string | null): string => {
  const colors: Record<string, string> = {
    president: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200",
    vice_president: "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200",
    secretary: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200",
    treasurer: "bg-purple-100 text-purple-700 dark:bg-purple-500/20 dark:text-purple-200",
    director: "t-bg-subtle t-text-secondary",
  };
  return colors[title || ""] || "t-bg-subtle t-text-secondary";
};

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

// A date-only value (a term's start or end, the As of day) is a day, not a
// moment: reading "2025-01-01" as midnight UTC shows it as Dec 31 west of UTC.
const formatDay = (date: string) => {
  const [y, m, d] = String(date).slice(0, 10).split("-").map(Number);
  return new Date(y!, m! - 1, d).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
};

const formatDate = (date: string) => {
  return new Date(date).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};

const isExpired = (expiresAt: string) => {
  return new Date(expiresAt) < new Date();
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
          <!-- Members Tab -->
          <div v-if="activeTab === 'members'" class="space-y-4">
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
                <Alert v-if="unlinkedActiveMembers.length" class="t-bg-accent/10 t-border-accent">
                  <Icon name="lucide:alert-triangle" class="w-4 h-4" />
                  <AlertTitle>
                    {{ unlinkedActiveMembers.length }}
                    active
                    {{ unlinkedActiveMembers.length === 1 ? "member has" : "members have" }}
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
                    v-model="statusFilter"
                    class="p-2 border rounded text-sm max-sm:min-w-0 max-sm:flex-1"
                  >
                    <option
                      v-for="option in statusFilterOptions"
                      :key="option.value"
                      :value="option.value"
                    >
                      {{ option.label }} ({{ statusCounts[option.value] ?? 0 }})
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
                    v-model="onboardingFilter"
                    class="p-2 border rounded text-sm max-sm:min-w-0 max-sm:flex-1"
                  >
                    <option
                      v-for="option in onboardingFilterOptions"
                      :key="option.value"
                      :value="option.value"
                    >
                      {{ option.label }} ({{ onboardingStateCounts[option.value] ?? 0 }})
                    </option>
                  </select>
                  <Label for="member-sort" class="text-sm t-text-secondary ml-2 max-sm:sr-only">Sort</Label>
                  <div class="flex items-center gap-1 max-sm:min-w-0 max-sm:flex-1">
                    <select
                      id="member-sort"
                      v-model="rosterSort"
                      class="p-2 border rounded text-sm max-sm:min-w-0 max-sm:flex-1"
                    >
                      <option v-for="o in ROSTER_SORTS" :key="o.value" :value="o.value">{{ o.label }}</option>
                    </select>
                    <AppButton
                      variant="outline"
                      size="icon"
                      :aria-label="rosterDir === 'asc' ? 'Ascending, switch to descending' : 'Descending, switch to ascending'"
                      @click="rosterDir = rosterDir === 'asc' ? 'desc' : 'asc'"
                    >
                      <Icon :name="rosterDir === 'asc' ? 'lucide:arrow-up' : 'lucide:arrow-down'" />
                    </AppButton>
                  </div>
                  <p v-if="unlinkedOnly" class="text-xs t-text-muted flex items-center gap-1">
                    Showing the active members with no unit.
                    <AppButton variant="link" size="sm" class="h-auto px-1 py-0" @click="unlinkedOnly = false">Show all</AppButton>
                  </p>
                  <p v-else-if="statusFilter === 'archived'" class="text-xs t-text-muted">
                    Former residents. Restore anyone who has moved back.
                  </p>
                  <p
                    v-else-if="onboardingFilter === 'not_invited'"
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
                      <AppButton @click="handleAddMember">
                        <Icon name="lucide:user-plus" />
                        Add Member
                      </AppButton>
                      <AppButton variant="outline" @click="activeTab = 'invite'">
                        <Icon name="lucide:mail" />
                        Invite Member
                      </AppButton>
                      <AppButton variant="outline" @click="showImport = true">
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
                              @click="handleEdit(row)"
                            >
                              No unit
                            </button>
                          </span>
                        </template>
                        <template v-else-if="formatUnits(row)"><template v-if="residencyLabel(row)"> · </template>{{ formatUnits(row) }}</template>
                        <template v-if="row.email"><template v-if="residencyLabel(row) || isUnlinked(row) || formatUnits(row)"> · </template>{{ row.email }}</template>
                      </p>
                      <p class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 type-meta">
                        <span class="font-medium t-text-secondary">{{ getRoleDisplay(row.role) }}</span>
                        <span
                          v-if="helperAreasOf(row.id).length"
                          class="t-text-secondary"
                          :title="`Helps with ${helperAreasOf(row.id).join(', ')}`"
                          data-helper-chip
                        >
                          Helps · {{ helperAreasOf(row.id).join(", ") }}
                        </span>
                        <AppStatusDot v-if="isPostingPaused(row.id)" tone="warn" label="Posting paused" data-posting-paused-chip />
                        <AppStatusDot :tone="statusTone(row.status)" :label="row.status" class="capitalize" />
                        <!--
                          Three states, never two: "has an account", "invited, not
                          accepted" and "not yet invited" are different situations
                          with different next actions.
                        -->
                        <AppStatusDot
                          :tone="onboardingTone(memberOnboarding(row)?.state)"
                          :label="(memberOnboarding(row)?.label || '—') + (memberOnboarding(row)?.expired ? ' · expired' : '')"
                          :title="onboardingHint(row)"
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
                          @select="startDirectMessage(row.user.id)"
                        >
                          <Icon name="lucide:message-circle" class="w-4 h-4 mr-2" /> Message
                        </DropdownMenuItem>
                        <DropdownMenuItem @select="handleEdit(row)">
                          <Icon name="lucide:pencil" class="w-4 h-4 mr-2" /> Edit
                        </DropdownMenuItem>
                        <!--
                          Archive is the reversible answer and Delete is not, so an
                          archived row offers Restore where the others offer Archive.
                        -->
                        <DropdownMenuItem v-if="row.status === 'archived'" @select="handleRestore(row)">
                          <Icon name="lucide:undo-2" class="w-4 h-4 mr-2" /> Restore
                        </DropdownMenuItem>
                        <DropdownMenuItem v-else @select="handleArchive(row)">
                          <Icon name="lucide:archive" class="w-4 h-4 mr-2" /> Archive
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem class="text-destructive" @select="handleDelete(row.id)">
                          <Icon name="lucide:trash-2" class="w-4 h-4 mr-2" /> Delete
                        </DropdownMenuItem>
                      </AppDropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </AppGroupedList>
            </div>
          </div>

          <!-- Invite Tab -->
          <div v-if="activeTab === 'invite'">
            <InviteMemberForm
              v-if="organization?.id"
              :organization-id="organization.id"
              @success="handleInviteSuccess"
              @restore="handleInviteRestore"
            />
          </div>

          <!-- Pending Invitations Tab -->
          <div v-if="activeTab === 'pending'" class="space-y-4">
            <AppCard>
              <div class="p-6 space-y-1.5">
                <CardTitle>Pending Invitations</CardTitle>
                <CardDescription>
                  Track invitations that haven't been accepted yet
                </CardDescription>
              </div>
              <CardContent>
                <div class="space-y-3">
                  <div
                    v-for="invitation in invitations"
                    :key="invitation.id"
                    class="flex items-center justify-between p-4 border rounded-lg"
                    :class="{
                      't-bg-subtle t-border': isExpired(
                        invitation.expires_at
                      ),
                    }"
                  >
                    <div class="flex-1">
                      <div class="flex items-center gap-3">
                        <div>
                          <p class="font-medium">{{ invitation.email }}</p>
                          <p class="text-sm t-text-secondary">
                            Role: {{ getRoleDisplay(invitation.role) }}
                          </p>
                          <p class="text-xs t-text-muted mt-1">
                            Invited by
                            {{ invitation.invited_by?.first_name }}
                            {{ invitation.invited_by?.last_name }} on
                            {{ formatDate(invitation.date_created) }}
                          </p>
                        </div>
                      </div>
                    </div>
                    <div class="flex items-center gap-4">
                      <div class="text-right">
                        <div
                          v-if="isExpired(invitation.expires_at)"
                          class="text-xs bg-destructive/15 text-destructive px-2 py-1 rounded"
                        >
                          Expired
                        </div>
                        <div
                          v-else
                          class="text-xs bg-warning/15 text-warning px-2 py-1 rounded"
                        >
                          Pending
                        </div>
                        <p class="text-xs t-text-muted mt-1">
                          Expires {{ formatDate(invitation.expires_at) }}
                        </p>
                      </div>
                      <div class="flex gap-2">
                        <AppButton
                          @click="handleResendInvitation(invitation.id)"
                          variant="outline"
                          size="sm"
                          :disabled="resendingInvitation === invitation.id"
                        >
                          <Icon
                            v-if="resendingInvitation === invitation.id"
                            name="lucide:loader-2"
                            class="w-4 h-4 animate-spin"
                          />
                          <Icon v-else name="lucide:send" class="w-4 h-4" />
                          <span class="ml-1 hidden sm:inline">Resend</span>
                        </AppButton>
                        <AppButton
                          @click="handleCancelInvitation(invitation.id)"
                          variant="destructive"
                          size="sm"
                          :disabled="cancellingInvitation === invitation.id"
                        >
                          <Icon
                            v-if="cancellingInvitation === invitation.id"
                            name="lucide:loader-2"
                            class="w-4 h-4 animate-spin"
                          />
                          <Icon v-else name="lucide:x" class="w-4 h-4" />
                          <span class="ml-1 hidden sm:inline">Cancel</span>
                        </AppButton>
                      </div>
                    </div>
                  </div>

                  <AppEmptyState
                    v-if="!invitations?.length"
                    icon="lucide:mail-check"
                    title="No pending invitations"
                    description="Everything sent has been accepted or has expired."
                  >
                    <AppButton variant="outline" @click="activeTab = 'invite'">
                      <Icon name="lucide:user-plus" />
                      Invite someone
                    </AppButton>
                  </AppEmptyState>
                </div>
              </CardContent>
            </AppCard>
          </div>

          <!-- Board Tab -->
          <div v-if="activeTab === 'board'" class="space-y-6">
            <!-- Info Box -->
            <AppCard class="bg-info/10">
              <CardContent class="pt-6">
                <p class="text-sm t-text">
                  <strong>Manage your HOA Board:</strong>
                  Assign board positions to members. Active board members will be displayed on the public Board page.
                  When the board changes, end the term or change the office rather than editing it: the history stays.
                </p>
              </CardContent>
            </AppCard>

            <!-- As of · Add -->
            <div class="flex flex-wrap items-end justify-between gap-3">
              <div class="flex items-end gap-2">
                <div class="grid gap-1.5">
                  <Label for="board-as-of">As of</Label>
                  <DateInput id="board-as-of" v-model="boardAsOf" class="w-44" />
                </div>
                <AppButton v-if="!boardAsOfIsToday" variant="ghost" size="sm" @click="boardAsOf = localToday()">
                  Today
                </AppButton>
              </div>
              <AppButton @click="handleAddBoardTerm">
                <Icon name="lucide:plus" class="w-4 h-4 mr-2" />
                Add Board Position
              </AppButton>
            </div>

            <!-- Current Board Members -->
            <AppCard>
              <div class="p-6 space-y-1.5">
                <CardTitle>{{ boardAsOfIsToday ? "Current Board Members" : `Board on ${formatDay(boardDay)}` }}</CardTitle>
                <CardDescription>
                  {{
                    boardAsOfIsToday
                      ? "Active board positions displayed on your public Board page"
                      : "Who held a seat on that day. The public Board page shows today's board."
                  }}
                </CardDescription>
              </div>
              <CardContent>
                <div v-if="activeBoardTerms?.length" class="space-y-3">
                  <div
                    v-for="term in activeBoardTerms"
                    :key="term.id"
                    class="flex flex-wrap items-center justify-between gap-3 p-4 border rounded-lg hover:t-bg-subtle"
                  >
                    <div class="flex items-center gap-4">
                      <div
                        class="w-12 h-12 rounded-full flex items-center justify-center text-lg font-semibold"
                        :class="getBoardTitleColor(term.title)"
                      >
                        {{ termInitials(term) }}
                      </div>
                      <div>
                        <p class="font-medium">{{ termPerson(term) }}</p>
                        <span class="type-meta font-medium t-text-secondary">{{ formatBoardTitle(term.title) }}</span>
                        <p v-if="term.term_start || term.term_end" class="text-xs t-text-muted mt-1">
                          <span v-if="term.term_start">{{ formatDay(term.term_start) }}</span>
                          <span v-if="term.term_start && term.term_end"> - </span>
                          <span v-if="term.term_end">{{ formatDay(term.term_end) }}</span>
                          <span v-if="term.term_start && !term.term_end"> - Present</span>
                          <span v-if="term.end_reason"> · {{ endReasonLabel(term.end_reason) }}</span>
                        </p>
                      </div>
                    </div>
                    <div class="flex items-center gap-2">
                      <template v-if="isOpenTerm(term)">
                        <AppButton variant="outline" size="sm" @click="startTermAction('end', term)">End term</AppButton>
                        <AppButton variant="outline" size="sm" @click="startTermAction('change-office', term)">
                          Change office
                        </AppButton>
                      </template>
                      <AppButton variant="outline" size="sm" @click="startTermAction('correct', term)">Correct</AppButton>
                      <DropdownMenu>
                        <DropdownMenuTrigger as-child>
                          <AppButton variant="ghost" size="icon-sm" aria-label="More actions" title="More actions">
                            <Icon name="lucide:more-horizontal" />
                          </AppButton>
                        </DropdownMenuTrigger>
                        <AppDropdownMenuContent align="end">
                          <DropdownMenuItem class="text-destructive" @click="handleDeleteBoardTerm(term)">
                            <Icon name="lucide:trash-2" class="w-4 h-4 mr-2" />
                            Delete (entered by mistake)
                          </DropdownMenuItem>
                        </AppDropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                </div>
                <AppEmptyState
                  v-else
                  icon="lucide:award"
                  :title="boardAsOfIsToday ? 'No active board members' : 'No board seats on that day'"
                  :description="
                    boardAsOfIsToday
                      ? 'Board positions added here appear on your community\'s public Board page.'
                      : 'No published term includes that date.'
                  "
                />
              </CardContent>
            </AppCard>

            <!-- Past Board Members -->
            <AppCard v-if="pastBoardTerms?.length">
              <div class="p-6 space-y-1.5">
                <CardTitle>{{ boardAsOfIsToday ? "Past Board Members" : "Other terms" }}</CardTitle>
                <CardDescription>
                  {{
                    boardAsOfIsToday
                      ? "Terms that have ended, have not started, or are hidden"
                      : "Terms that did not include that day"
                  }}
                </CardDescription>
              </div>
              <CardContent>
                <div class="space-y-3">
                  <div
                    v-for="term in pastBoardTerms"
                    :key="term.id"
                    class="flex flex-wrap items-center justify-between gap-3 p-4 border rounded-lg t-bg-subtle"
                  >
                    <div class="flex items-center gap-4">
                      <div
                        class="w-10 h-10 rounded-full flex items-center justify-center text-sm font-semibold t-bg-alt t-text-secondary"
                      >
                        {{ termInitials(term) }}
                      </div>
                      <div>
                        <p class="font-medium t-text-secondary">{{ termPerson(term) }}</p>
                        <span class="text-xs t-text-muted">
                          {{ formatBoardTitle(term.title) }}
                          <template v-if="term.status !== 'published'"> · {{ term.status }}</template>
                        </span>
                        <p v-if="term.term_start || term.term_end" class="text-xs t-text-muted mt-1">
                          <span v-if="term.term_start">{{ formatDay(term.term_start) }}</span>
                          <span v-if="term.term_start && term.term_end"> - </span>
                          <span v-if="term.term_end">{{ formatDay(term.term_end) }}</span>
                          <span v-if="term.end_reason"> · {{ endReasonLabel(term.end_reason) }}</span>
                        </p>
                      </div>
                    </div>
                    <div class="flex items-center gap-2">
                      <template v-if="isOpenTerm(term)">
                        <AppButton variant="outline" size="sm" @click="startTermAction('end', term)">End term</AppButton>
                        <AppButton variant="outline" size="sm" @click="startTermAction('change-office', term)">
                          Change office
                        </AppButton>
                      </template>
                      <AppButton variant="outline" size="sm" @click="startTermAction('correct', term)">Correct</AppButton>
                      <DropdownMenu>
                        <DropdownMenuTrigger as-child>
                          <AppButton variant="ghost" size="icon-sm" aria-label="More actions" title="More actions">
                            <Icon name="lucide:more-horizontal" />
                          </AppButton>
                        </DropdownMenuTrigger>
                        <AppDropdownMenuContent align="end">
                          <DropdownMenuItem class="text-destructive" @click="handleDeleteBoardTerm(term)">
                            <Icon name="lucide:trash-2" class="w-4 h-4 mr-2" />
                            Delete (entered by mistake)
                          </DropdownMenuItem>
                        </AppDropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                </div>
              </CardContent>
            </AppCard>
          </div>
        </AppTabPanels>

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
            <form id="member-form" class="grid gap-4" novalidate @submit.prevent="handleSubmit">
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
            <AppButton type="submit" form="member-form">Save</AppButton>
          </template>
        </AppBottomSheet>

        <!-- Add Board Position. Correct, End term and Change office are MembersBoardTermSheets. -->
        <AppBottomSheet
          v-model:open="showBoardModal"
          title="Add Board Position"
          description="Assign a board position to a member. Active positions will be displayed on the public Board page."
          size="md"
        >
            <form id="board-position-form" class="grid gap-4 py-4" @submit.prevent="handleSubmitBoardTerm">
              <div class="grid gap-2">
                <Label for="board-member">Member</Label>
                <select
                  id="board-member"
                  v-model="boardForm.hoa_member"
                  class="w-full p-2 border rounded"
                >
                  <option :value="null">Select a member...</option>
                  <option
                    v-for="member in activeMembers"
                    :key="member.id"
                    :value="member.id"
                  >
                    {{ member.first_name }} {{ member.last_name }}
                  </option>
                </select>
                <p v-if="!activeMembers?.length" class="text-xs t-text-muted">
                  No active members available. Add members first.
                </p>
              </div>

              <div class="grid gap-2">
                <Label for="board-title">Position</Label>
                <select
                  id="board-title"
                  v-model="boardForm.title"
                  class="w-full p-2 border rounded"
                >
                  <option
                    v-for="option in boardTitleOptions"
                    :key="option.value"
                    :value="option.value"
                  >
                    {{ option.label }}
                  </option>
                </select>
              </div>

              <div class="grid grid-cols-2 gap-4">
                <div class="grid gap-2">
                  <Label for="term-start">Term Start</Label>
                  <DateInput
                    id="term-start"
                    v-model="boardForm.term_start"
                  />
                </div>
                <div class="grid gap-2">
                  <Label for="term-end">Term End</Label>
                  <DateInput
                    id="term-end"
                    v-model="boardForm.term_end"
                  />
                  <p class="text-xs t-text-muted">Leave empty for ongoing</p>
                </div>
              </div>

              <div class="grid gap-2">
                <Label for="board-message">Bio/Message (optional)</Label>
                <AppTextarea
                  id="board-message"
                  v-model="boardForm.message"
                  placeholder="Brief bio or message from this board member..."
                  rows="3"
                />
              </div>

              <div class="grid gap-2">
                <Label for="board-status">Status</Label>
                <select
                  id="board-status"
                  v-model="boardForm.status"
                  class="w-full p-2 border rounded"
                >
                  <option value="published">Published (Active)</option>
                  <option value="draft">Draft (Hidden)</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
            </form>
            <template #footer>
              <AppButton
                type="button"
                @click="
                  showBoardModal = false;
                  resetBoardForm();
                "
                variant="outline"
              >
                Cancel
              </AppButton>
              <AppButton type="submit" form="board-position-form">Save Position</AppButton>
            </template>
        </AppBottomSheet>

        <MembersBoardTermSheets
          v-if="orgId"
          v-model:action="termAction"
          :org-id="orgId"
          :term="termForAction"
          @saved="refreshBoardTerms"
        />
        </div>
      </PageContainer>
  </div>
</template>
