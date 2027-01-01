<script setup lang="ts">
/**
 * Settings → Vendors & management.
 *
 *  - Vendors: the full directory of service providers (management, attorney,
 *    accountant, elevator, landscaping, …) with per-vendor member visibility,
 *    active-since/until history, and an archive view. Management-category vendors
 *    carry the inquiry-routing role + notify flags + an optional PM login link.
 *  - Managers: people with the Property Manager login role, with per-manager
 *    grant switches and the named presets from `shared/transition/grants.ts`.
 *    Invite new managers here — the preset chosen at invite time rides on the
 *    invitation and lands on the member row when they accept.
 *  - Transition: the guided manager swap (Phase 4). It lives on this page
 *    because this is where an admin already comes to see who manages the
 *    community and what they can do; a handover is the same subject, and
 *    burying it in a menu of its own is how it gets found only in a crisis.
 *  - Routing: inquiry type → management role + "always notify the board".
 *
 * On a phone (docs/plan-ux-rollout.md W11.5, 2.9 "Settings"): each section is
 * a grouped list. A vendor row opens its edit sheet (which also carries
 * Archive and Delete); a manager's switches stay inline and "Set all at once"
 * is a sheet; routing's board switch is inline and saves at once, the type →
 * vendor map edits in a sheet. The desk keeps every card and control.
 */
import { toast } from "vue-sonner";
import { requestTypeList } from "#core/app/config/requestWorkflows";
import { GRANT_PRESETS, matchPreset, presetFor } from "#core/shared/transition/grants";
import type { HoaVendor } from "#core/types/directus";
import { failureReason } from "#core/shared/failure-reason";
import { REFERENCE, STANDING_LABELS, standingOf, vendorMatches, type Standing } from "#core/shared/vendors/history";

const { confirm } = useConfirm();
// Whole-layout swap after mount, so the server's desk HTML hydrates.
const phone = usePhoneLayout();

const config = useRuntimeConfig();
const { selectedOrgId, currentOrg } = await useSelectedOrg();
const orgId = computed(() => selectedOrgId.value);
const orgName = computed(() => currentOrg.value?.organization?.name || "");

const PM_ROLE = config.public.directusRolePropertyManager as string;

const vendorsApi = useDirectusItems<HoaVendor>("hoa_vendors");
const membersApi = useDirectusItems("hoa_members");
const orgApi = useDirectusItems("hoa_organizations");

// Linkable, replace-not-push — the shared tab contract.
const activeTab = useTabQuery({
  values: ["vendors", "managers", "transition", "routing"],
  fallback: "vendors",
});

const tabItems = [
  { value: "vendors", label: "Vendors", icon: "lucide:contact" },
  { value: "managers", label: "Managers", icon: "lucide:user-cog" },
  { value: "transition", label: "Transition", icon: "lucide:arrow-right-left" },
  { value: "routing", label: "Routing", icon: "lucide:route" },
];

const CATEGORY_OPTIONS = [
  { value: "management", label: "Management" },
  { value: "attorney", label: "Attorney" },
  { value: "accountant", label: "Accountant" },
  { value: "insurance", label: "Insurance" },
  { value: "elevator", label: "Elevator" },
  { value: "landscaping", label: "Landscaping" },
  { value: "plumbing", label: "Plumbing" },
  { value: "electrical", label: "Electrical" },
  { value: "cleaning", label: "Cleaning / Janitorial" },
  { value: "security", label: "Security" },
  { value: "pest_control", label: "Pest Control" },
  { value: "hvac", label: "HVAC" },
  { value: "general_contractor", label: "General Contractor" },
  { value: "other", label: "Other" },
] as const;

const MANAGEMENT_ROLE_OPTIONS = [
  { value: "rental_sales", label: "Rental / Sales" },
  { value: "violations", label: "Violations / Management" },
  { value: "general", label: "General" },
] as const;

// One row per MANAGER_GRANT_KEYS entry — the phrasing is the screen's (a switch
// reads as an action), the keys are the module's. A test asserts this list stays
// in step with the key list, because a grant missing here is a permission an
// admin cannot turn on and, worse, cannot turn OFF when a manager leaves.
const GRANTS = [
  { key: "inquiries", label: "View & respond to inquiries", desc: "Read and respond to requests submitted to the community." },
  { key: "violations", label: "Manage violations", desc: "Create and manage violation notices." },
  { key: "directory", label: "View directory", desc: "See the member directory (names, units, contact)." },
  { key: "documents", label: "View documents", desc: "Access the community's documents." },
  { key: "communications", label: "Send communications", desc: "Send emails to members. Higher-trust." },
  { key: "feedback", label: "Community feedback", desc: "See polls and their results, and close a poll when the vote is done. Closing is recorded in the community's ledger." },
  { key: "projects", label: "Manage projects", desc: "Create and manage projects, milestones, and tasks." },
  { key: "activity", label: "View activity", desc: "See resident activity (page views, downloads) across the community." },
  { key: "contact_platform", label: "Contact HOA Connect", desc: "Raise billing questions, app problems and ideas with HOA Connect on the community's behalf." },
  { key: "responsibilities", label: "Edit the responsibilities register", desc: "Add jobs, hand them over and export the register. Publishing it to owners stays with admins." },
  { key: "meetings", label: "Post meetings", desc: "Post meetings with agendas, minutes and recordings, and record attendance." },
  { key: "spaces", label: "Assign spaces", desc: "Assign parking, storage and other spaces, and keep their maps." },
  { key: "pages", label: "Write pages", desc: "Write the community's pages and choose who sees them." },
  { key: "security", label: "See building access", desc: "See door activity and camera snapshots. Every photo you open is logged." },
  { key: "billing", label: "Record payments and deposits", desc: "Record checks and transfers, group them into bank deposits, and see who owes what and account statements. Reversing a payment stays with admins; expenses and funds are not included." },
  { key: "bookkeeper", label: "Download the bookkeeper's pack", desc: "Download the monthly bookkeeper's pack and post financial reports. Cannot record, bill or see bank settings." },
  { key: "quickbooks", label: "Connect QuickBooks", desc: "Sign in to the community's own QuickBooks company. Cannot disconnect it or change which company is linked." },
] as const;

const categoryLabel = (v: HoaVendor) =>
  v.category === "other"
    ? v.category_other || "Other"
    : CATEGORY_OPTIONS.find((o) => o.value === v.category)?.label || v.category;
const roleLabel = (k?: string | null) => MANAGEMENT_ROLE_OPTIONS.find((o) => o.value === k)?.label || k || "—";
const { buildOrgPath } = useOrgNavigation();
/** The vendor's page: its people, papers and payments (docs/spec-vendor-history.md). */
const vendorPage = (id?: string | null) => (id ? buildOrgPath(`/admin/vendors/${id}`) : null);
const vendorTitle = (v: HoaVendor) => v.company || v.name || "Unnamed vendor";
/** A phone row's second line: the category (and a manager's role), then who. */
const vendorMeta = (v: HoaVendor) =>
  [categoryLabel(v), v.category === "management" && v.management_role ? roleLabel(v.management_role) : null, v.company && v.name ? v.name : null]
    .filter(Boolean)
    .join(" · ");
/** A phone row's dot: only what differs from an active, visible vendor. */
const vendorDot = (v: HoaVendor): { status: "warn" | "neutral"; label: string } | null =>
  standing(v) !== "hired"
    ? { status: "neutral", label: STANDING_LABELS[standing(v)] }
    :   v.status === "archived"
    ? { status: "neutral", label: "Archived" }
    : v.status === "inactive"
      ? { status: "warn", label: "Inactive" }
      : v.show_to_members === false
        ? { status: "neutral", label: "Hidden from members" }
        : null;

// ─────────────────────────── Vendors ───────────────────────────
const vendors = ref<HoaVendor[]>([]);
const loadingVendors = ref(true);
/** The reread after a save keeps the list on screen. */
const firstVendors = useFirstLoad(loadingVendors, () => orgId.value);
const showArchived = ref(false);

const loadVendors = async () => {
  if (!orgId.value) return;
  loadingVendors.value = true;
  try {
    vendors.value = await vendorsApi.list({
      filter: { organization: { _eq: orgId.value } },
      sort: ["category", "sort", "company"],
      limit: -1,
    });
  } catch (e: any) {
    toast.error(failureReason(e, "Failed to load vendors"));
  } finally {
    loadingVendors.value = false;
  }
};

/** Each vendor's standing and people; empty until the vendor records are switched on. */
const history = ref<{ ready: boolean; vendors: Record<string, { standing: Standing; people: string[]; records: number }> }>({ ready: false, vendors: {} });
const loadHistory = async () => {
  const org = orgId.value;
  if (!org) return;
  try {
    const read = await $fetch<typeof history.value>("/api/org/vendors/history", { query: { orgId: org } });
    if (org === orgId.value && read?.vendors) history.value = read;
  } catch {
    // The list stands without it: a vendor's status still says where it stands.
  }
};
const standing = (v: HoaVendor): Standing => history.value.vendors[v.id!]?.standing ?? standingOf(v);

const typed = ref("");
const show = ref<"hired" | "never">("hired");
const current = computed(() => (vendors.value || []).filter((v) => v.status !== "archived"));
const neverHired = computed(() => current.value.filter((v) => standing(v) !== "hired"));
/** What the search found in the other list, so a vendor is never missed for being in it. */
const inList = (v: HoaVendor, never: boolean) => (standing(v) !== "hired") === never;
const found = (v: HoaVendor) => vendorMatches({ ...(v as any), category: categoryLabel(v), people: history.value.vendors[v.id!]?.people }, typed.value);
const visibleVendors = computed(() =>
  showArchived.value ? (vendors.value || []).filter((v) => v.status === "archived" && found(v)) : current.value.filter((v) => inList(v, show.value === "never") && found(v))
);
const foundElsewhere = computed(() => (typed.value.trim() && !showArchived.value ? current.value.filter((v) => !inList(v, show.value === "never") && found(v)).length : 0));
const listItems = computed(() => [
  { value: "hired", label: "Hired", count: current.value.length - neverHired.value.length },
  { value: "never", label: "Never hired", count: neverHired.value.length },
]);

const blankVendor = () => ({
  id: undefined as string | undefined,
  category: "management" as HoaVendor["category"],
  category_other: "",
  company: "",
  name: "",
  email: "",
  phone: "",
  website: "",
  address: "",
  show_to_members: true,
  status: "active" as "active" | "inactive" | "archived" | typeof REFERENCE,
  services: "",
  referred_by: "",
  active_since: "",
  active_until: "",
  contract_end: "",
  notes: "",
  management_role: "general" as "rental_sales" | "violations" | "general",
  notify_email: true,
  notify_inapp: true,
});
const editing = ref(blankVendor());
/** Merge Vendors (the admin's) and Vendors to tidy read the expenses again after a change. */
const mergeOpen = ref(false);
const tidyVersion = ref(0);
const dialogOpen = ref(false);
const vendorSaving = useSaving();
/** Archive and Delete on a vendor's row (the desk). */
const rowSaving = useSaving({ rows: true });
const isManagement = computed(() => editing.value.category === "management");

const openNew = () => {
  editing.value = blankVendor();
  // Added from the Never Hired list: on file, and not in the members' directory.
  if (show.value === "never" && history.value.ready) Object.assign(editing.value, { status: REFERENCE, show_to_members: false, category: "other" });
  dialogOpen.value = true;
};
const openEdit = (v: HoaVendor) => {
  editing.value = {
    id: v.id,
    category: v.category,
    category_other: v.category_other || "",
    company: v.company || "",
    name: v.name || "",
    email: v.email || "",
    phone: v.phone || "",
    website: v.website || "",
    address: v.address || "",
    show_to_members: v.show_to_members !== false,
    status: (v.status as any) || "active",
    services: (v as any).services || "",
    referred_by: (v as any).referred_by || "",
    active_since: (v.active_since || "").slice(0, 10),
    active_until: (v.active_until || "").slice(0, 10),
    contract_end: (v.contract_end || "").slice(0, 10),
    notes: v.notes || "",
    management_role: (v.management_role as any) || "general",
    notify_email: v.notify_email !== false,
    notify_inapp: v.notify_inapp !== false,
  };
  dialogOpen.value = true;
};

// Anchor the AI assistant to the vendor being viewed/edited while the dialog is
// open, so the assistant answers about THIS vendor (and keeps its own thread).
const { setContext: setAiFocus, clearContext: clearAiFocus } = useAiContext();
watch(dialogOpen, (open) => {
  const e = editing.value as any;
  if (open && e?.id) {
    setAiFocus({ entityType: "vendor", entityId: e.id, label: e.company || e.name || "Vendor" });
  } else {
    clearAiFocus();
  }
});

const saveVendor = async () => {
  if (!orgId.value) return;
  const e = editing.value;
  if (!e.company.trim() && !e.name.trim()) {
    toast.error("A company or contact name is required");
    return;
  }
  if (e.category === "other" && !e.category_other.trim()) {
    toast.error("Enter a label for the 'Other' category");
    return;
  }
  if (isManagement.value && e.notify_email && !e.email.trim()) {
    toast.error("An email is required when email notifications are on");
    return;
  }
  const payload: Record<string, any> = {
    category: e.category,
    category_other: e.category === "other" ? e.category_other.trim() || null : null,
    company: e.company.trim() || null,
    name: e.name.trim() || null,
    email: e.email.trim() || null,
    phone: e.phone.trim() || null,
    website: e.website.trim() || null,
    address: e.address.trim() || null,
    show_to_members: e.show_to_members,
    status: e.status,
    ...(history.value.ready ? { services: e.services.trim() || null, referred_by: e.referred_by.trim() || null } : {}),
    active_since: e.active_since || null,
    active_until: e.active_until || null,
    contract_end: e.contract_end || null,
    notes: e.notes.trim() || null,
    // Management-only fields (null them out for other categories)
    management_role: isManagement.value ? e.management_role : null,
    notify_email: isManagement.value ? e.notify_email : null,
    notify_inapp: isManagement.value ? e.notify_inapp : null,
  };
  await vendorSaving.run(async () => {
    try {
      if (e.id) await vendorsApi.update(e.id, payload as any);
      else await vendorsApi.create({ ...payload, organization: orgId.value } as any);
      toast.success("Vendor saved");
      dialogOpen.value = false;
      await loadVendors();
    } catch (err: any) {
      toast.error(failureReason(err, "Failed to save vendor"));
    }
  });
};

/** True once written; a refusal says so and answers false. */
const archiveVendor = async (v: HoaVendor) => {
  if (!v.id) return false;
  const next = v.status === "archived" ? "active" : "archived";
  try {
    await vendorsApi.update(v.id, { status: next } as any);
    toast.success(next === "archived" ? "Vendor archived" : "Vendor restored");
    await loadVendors();
    return true;
  } catch (e: any) {
    toast.error(failureReason(e, "Failed to update vendor"));
    return false;
  }
};

const askDelete = async (v: HoaVendor) => {
  const papers = history.value.vendors[v.id!]?.records ?? 0;
  if (papers) {
    toast.error(`${vendorTitle(v)} has ${papers} ${papers === 1 ? "document" : "documents"} on file. Archive it to keep them.`);
    return false;
  }
  return confirm({ title: `Permanently delete ${vendorTitle(v)}?`, body: "Use Archive to keep history instead.", confirmLabel: "Delete", destructive: true });
};
const deleteVendor = async (v: HoaVendor) => {
  if (!v.id) return false;
  try {
    await vendorsApi.remove(v.id);
    toast.success("Vendor deleted");
    await loadVendors();
    return true;
  } catch (e: any) {
    toast.error(failureReason(e, "Failed to delete vendor"));
    return false;
  }
};
const archiveRow = (v: HoaVendor) => v.id && rowSaving.run(v.id, () => archiveVendor(v), { button: "archive" });
const deleteRow = async (v: HoaVendor) => {
  if (v.id && (await askDelete(v))) await rowSaving.run(v.id, () => deleteVendor(v), { button: "delete" });
};

// On a phone a vendor's Archive and Delete live in its sheet, not on the row.
const editingVendor = computed(() => vendors.value.find((v) => v.id === editing.value.id) ?? null);
const archiveEditing = async () => {
  const v = editingVendor.value;
  if (!v) return;
  await vendorSaving.run("archive", async () => {
    if (await archiveVendor(v)) dialogOpen.value = false;
  });
};
const deleteEditing = async () => {
  const v = editingVendor.value;
  if (!v || !(await askDelete(v))) return;
  await vendorSaving.run("delete", async () => {
    if (await deleteVendor(v)) dialogOpen.value = false;
  });
};

// ─────────────────────────── Managers ───────────────────────────
interface ManagerRow {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  status?: string | null;
  manager_permissions?: Record<string, boolean> | null;
}
const managers = ref<ManagerRow[]>([]);
const loadingManagers = ref(true);
const firstManagers = useFirstLoad(loadingManagers, () => orgId.value);
/** One write per manager; `button` is the switch or preset pressed. */
const grantSaving = useSaving({ rows: true });

const loadManagers = async () => {
  if (!orgId.value) return;
  loadingManagers.value = true;
  try {
    managers.value = await membersApi.list({
      filter: { organization: { _eq: orgId.value }, role: { _eq: PM_ROLE } },
      fields: ["id", "first_name", "last_name", "email", "status", "manager_permissions"],
      sort: ["first_name"],
      limit: -1,
    });
  } catch (e: any) {
    toast.error(failureReason(e, "Failed to load managers"));
  } finally {
    loadingManagers.value = false;
  }
};

/** The switch as set, or as pressed while that is being saved. */
const grantValue = (m: ManagerRow, key: string) => {
  const stored = m.manager_permissions?.[key] === true;
  return grantSaving.is(m.id, key) ? grantSaving.choice(m.id, stored) : stored;
};

/**
 * Both grant writes go through POST /api/org/managers/grants rather than a
 * direct Directus PATCH, because that route is where the change gets RECORDED.
 * A permission change with no date attached is exactly what a board asks about
 * two years later; see core/server/api/org/managers/grants.post.ts. The route
 * returns the resulting set, so the switch reflects what actually landed rather
 * than what we hoped would.
 */
const saveGrants = async (
  m: ManagerRow,
  payload: { key: string; value: boolean } | { presetKey: string }
) => {
  if (!orgId.value) return null;
  return grantSaving.run(
    m.id,
    async () => {
      try {
        const res = await $fetch<{
          manager_permissions: Record<string, boolean>;
          recorded: boolean;
          recordError: string | null;
          summary: string | null;
        }>("/api/org/managers/grants", {
          method: "POST",
          body: { orgId: orgId.value, memberId: m.id, ...payload },
        });
        m.manager_permissions = res.manager_permissions;
        // The permission itself is saved either way. Saying so is the honest
        // version of a green toast on a history with a hole in it.
        if (res.recordError) toast.warning(res.recordError);
        return res;
      } catch (e: any) {
        toast.error(failureReason(e, "Failed to update permission"));
        return null;
      }
    },
    "key" in payload ? { button: payload.key, choice: payload.value } : { button: `preset:${payload.presetKey}` },
  );
};

const toggleGrant = async (m: ManagerRow, key: string, value: boolean) => {
  await saveGrants(m, { key, value });
};

/**
 * The preset a manager's current switches add up to, or null for a custom mix.
 * Shown as a badge so an admin reads "Full service" instead of counting seven
 * toggles — and so the word the sales page uses is the word the settings page
 * uses.
 */
const presetLabel = (m: ManagerRow) => matchPreset(m.manager_permissions)?.label ?? null;

/** Apply a whole preset in one write, which is also how it gets revoked cleanly. */
const applyPreset = async (m: ManagerRow, key: string) => {
  const preset = presetFor(key);
  if (!preset) return false;
  const res = await saveGrants(m, { presetKey: key });
  if (res) toast.success(`${preset.label} applied`);
  return !!res;
};

// On a phone "Set all at once" is a sheet (the desk keeps its button row).
const presetManager = ref<ManagerRow | null>(null);
const presetOpen = ref(false);
const managerName = (m: ManagerRow) => `${m.first_name || ""} ${m.last_name || ""}`.trim() || m.email || "Manager";
const openPreset = (m: ManagerRow) => {
  presetManager.value = m;
  presetOpen.value = true;
};
const applyPresetFromSheet = async (key: string) => !!presetManager.value && (await applyPreset(presetManager.value, key));
const currentPresetKey = (m: ManagerRow | null) => (m ? matchPreset(m.manager_permissions)?.key ?? null : null);

const inviteOpen = ref(false);
const invite = ref({ firstName: "", lastName: "", email: "", preset: "standard" });
const inviteSaving = useSaving();
// The template reads them through a function: with a v-model inside nested v-ifs, vue-tsc
// takes a bare saver for a ref and asks for `.value`.
const savers = () => ({ vendorSaving, inviteSaving });
const sendInvite = async () => {
  if (!orgId.value) return;
  if (!invite.value.firstName.trim() || !invite.value.lastName.trim() || !invite.value.email.trim()) {
    toast.error("First name, last name and email are required");
    return;
  }
  await inviteSaving.run(async () => {
    try {
      await $fetch("/api/hoa/invite-member", {
        method: "POST",
        body: {
          email: invite.value.email.trim(),
          firstName: invite.value.firstName.trim(),
          lastName: invite.value.lastName.trim(),
          organizationId: orgId.value,
          roleId: PM_ROLE,
          // Parked on the invitation; copied onto the member row on acceptance.
          // Deciding this now, while thinking about who this person is, beats
          // deciding it days later from a row of switches.
          grantPreset: invite.value.preset,
        },
      });
      toast.success("Invitation sent");
      inviteOpen.value = false;
      invite.value = { firstName: "", lastName: "", email: "", preset: "standard" };
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to send invitation"));
    }
  });
};

// ─────────────────────────── Routing ───────────────────────────
const ROUTING_OPTIONS = [...MANAGEMENT_ROLE_OPTIONS, { value: "none", label: "Don't notify a vendor" }] as const;
const routing = ref<{ board_default: boolean; map: Record<string, string> }>({ board_default: true, map: {} });
const loadingRouting = ref(true);
const routingSaving = useSaving();

const loadRouting = async () => {
  if (!orgId.value) return;
  loadingRouting.value = true;
  try {
    const org: any = await orgApi.get(orgId.value, { fields: ["inquiry_routing"] });
    const stored = org?.inquiry_routing || {};
    const map: Record<string, string> = { ...(stored.map || {}) };
    for (const t of requestTypeList) if (!(t.type in map)) map[t.type] = "general";
    routing.value = { board_default: stored.board_default !== false, map };
  } catch (e: any) {
    toast.error(failureReason(e, "Failed to load routing"));
  } finally {
    loadingRouting.value = false;
  }
};

const saveRouting = async () => {
  const org = orgId.value;
  if (!org) return false;
  return !!(await routingSaving.run(async () => {
    try {
      await orgApi.update(org, { inquiry_routing: routing.value } as any);
      toast.success("Routing saved");
      return true;
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to save routing"));
      return false;
    }
  }));
};

// Phone: the board switch saves as it flips (back if the save fails); the
// type → vendor map edits in a sheet and saves from there.
const routingOpen = ref(false);
const routingLabel = (v?: string) => ROUTING_OPTIONS.find((o) => o.value === v)?.label ?? "General";
const setBoardDefault = async (v: boolean) => {
  routing.value.board_default = v;
  if (!(await saveRouting())) routing.value.board_default = !v;
};
const saveRoutingMap = async (map: Record<string, string>) => {
  const before = routing.value.map;
  routing.value.map = map;
  const ok = await saveRouting();
  if (!ok) routing.value.map = before;
  return ok;
};

/** "Edit Details" on a vendor's page opens its form here (`?edit=`) and goes back there when it closes. */
const route = useRoute();
const from = ref<string | null>(null);
watch([vendors, () => route.query.edit], ([list, id]) => {
  const v = id ? list.find((x) => x.id === id) : null;
  if (!v || dialogOpen.value || from.value === v.id) return;
  from.value = v.id!;
  openEdit(v);
});
watch(dialogOpen, (open) => {
  if (!open && from.value) void navigateTo(vendorPage(from.value)!, { replace: true });
});

watch(orgId, () => {
  history.value = { ready: false, vendors: {} };
  loadVendors();
  loadHistory();
  loadManagers();
  loadRouting();
}, { immediate: true });
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer>
      <AppPageHeader
        title="Vendors & management"
        description="Keep your service providers in one place, control who members can see, and decide who's notified about inquiries."
        class="mb-6"
      />

      <AppTabLine
        v-model="activeTab"
        :items="tabItems"
        label="Property management sections"
        class="mb-6"
      />

      <AppTabPanels :value="activeTab" :items="tabItems">

        <!-- ───────── Vendors ───────── -->
        <div v-if="activeTab === 'vendors' && phone" class="space-y-4" data-testid="vendors-phone">
          <div class="flex items-center gap-2">
            <AppButton class="flex-1" data-testid="vendor-add" @click="openNew">
              <Icon name="lucide:plus" class="h-4 w-4 mr-1.5" />Add vendor
            </AppButton>
            <AppButton variant="outline" data-testid="vendor-archive-toggle" @click="showArchived = !showArchived">
              <Icon :name="showArchived ? 'lucide:list' : 'lucide:archive'" class="h-4 w-4 mr-1.5" />
              {{ showArchived ? "Active" : "Archive" }}
            </AppButton>
            <AppButton variant="outline" data-testid="vendor-merge" @click="mergeOpen = true">
              <Icon name="lucide:merge" class="h-4 w-4 mr-1.5" />Merge
            </AppButton>
          </div>
          <VendorsTidy v-if="orgId" :org-id="orgId" :version="tidyVersion" />
          <AppSegmentedControl v-if="history.ready && !showArchived" :model-value="show" :items="listItems" fill size="sm" label="Which vendors" data-testid="vendor-show" @update:model-value="(v: string) => (show = v === 'never' ? 'never' : 'hired')" />
          <AppInput v-model="typed" type="search" placeholder="Search by name, work or person" aria-label="Search vendors" data-testid="vendor-search" />
          <p v-if="foundElsewhere" class="type-meta px-1"><ActionButton link class="text-sm" @click="show = show === 'never' ? 'hired' : 'never'">{{ foundElsewhere }} more in {{ show === "never" ? "Hired" : "Never hired" }}</ActionButton></p>
          <div v-if="firstVendors" class="py-10 text-center t-text-muted">Loading…</div>
          <div v-else-if="!visibleVendors.length && typed.trim()" class="ios-card"><AppEmptyState icon="lucide:search" title="No vendor matches" description="Try part of a name, or the kind of work." size="sm" /></div>
          <div v-else-if="!visibleVendors.length" class="ios-card">
            <AppEmptyState
              icon="lucide:contact"
              :title="showArchived ? 'No archived vendors' : 'No vendors yet'"
              :description="showArchived ? 'Archived vendors keep their history here.' : 'Add your management company, attorney, etc.'"
              size="sm"
            />
          </div>
          <AppGroupedList v-else as="ul">
            <li v-for="v in visibleVendors" :key="v.id">
              <AppGroupedRow
                button
                :title="vendorTitle(v)"
                :meta="vendorMeta(v)"
                :status="vendorDot(v)?.status"
                :status-label="vendorDot(v)?.label"
                :data-vendor="v.id"
                @click="openEdit(v)"
              />
            </li>
          </AppGroupedList>
        </div>

        <div v-else-if="activeTab === 'vendors'" class="space-y-6">
          <VendorsTidy v-if="orgId" :org-id="orgId" :version="tidyVersion" />
          <AppCard>
            <div class="p-6 flex flex-row items-start justify-between gap-3">
              <div>
                <CardTitle>Vendor directory</CardTitle>
                <CardDescription>Attorney, accountant, management, elevator, landscaping, and more.</CardDescription>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <AppButton variant="outline" @click="showArchived = !showArchived">
                  <Icon :name="showArchived ? 'lucide:list' : 'lucide:archive'" class="h-4 w-4 mr-1.5" />
                  {{ showArchived ? "Active" : "Archive" }}
                </AppButton>
                <AppButton variant="outline" data-testid="vendor-merge" @click="mergeOpen = true">
                  <Icon name="lucide:merge" class="h-4 w-4 mr-1.5" />Merge Vendors
                </AppButton>
                <AppButton @click="openNew">
                  <Icon name="lucide:plus" class="h-4 w-4 mr-1.5" />Add vendor
                </AppButton>
              </div>
            </div>
            <CardContent>
              <div class="flex flex-wrap items-center gap-3 pb-3">
                <AppSegmentedControl v-if="history.ready && !showArchived" :model-value="show" :items="listItems" size="sm" label="Which vendors" data-testid="vendor-show" @update:model-value="(v: string) => (show = v === 'never' ? 'never' : 'hired')" />
                <AppInput v-model="typed" type="search" class="max-w-xs" placeholder="Search by name, work or person" aria-label="Search vendors" data-testid="vendor-search" />
                <ActionButton link v-if="foundElsewhere" class="text-sm" @click="show = show === 'never' ? 'hired' : 'never'">{{ foundElsewhere }} more in {{ show === "never" ? "Hired" : "Never hired" }}</ActionButton>
              </div>
              <div v-if="firstVendors" class="py-10 text-center t-text-muted">Loading…</div>
              <div v-else-if="!visibleVendors.length && typed.trim()" class="py-10 text-center t-text-muted">No vendor matches. Try part of a name, or the kind of work.</div>
              <div v-else-if="!visibleVendors.length" class="py-10 text-center t-text-muted">
                {{ showArchived ? "No archived vendors." : "No vendors yet. Add your management company, attorney, etc." }}
              </div>
              <div v-else class="divide-y">
                <div v-for="v in visibleVendors" :key="v.id" class="flex items-center gap-3 py-3">
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2 flex-wrap">
                      <NuxtLink v-if="vendorPage(v.id)" :to="vendorPage(v.id)!" class="font-medium t-text truncate hover:underline" data-testid="vendor-page-link">{{ vendorTitle(v) }}</NuxtLink>
                      <span v-else class="font-medium t-text truncate">{{ vendorTitle(v) }}</span>
                      <span class="type-meta t-text-secondary shrink-0">{{ categoryLabel(v) }}</span>
                      <span v-if="v.category === 'management' && v.management_role" class="type-meta t-text-secondary shrink-0">{{ roleLabel(v.management_role) }}</span>
                      <AppStatusDot v-if="v.show_to_members === false && standing(v) === 'hired'" tone="neutral" label="Hidden" />
                      <AppStatusDot v-if="standing(v) === 'quoted'" tone="neutral" label="Gave a price" />
                      <AppStatusDot v-if="v.status === 'inactive'" tone="warn" label="Inactive" />
                      <AppStatusDot v-if="v.status === 'archived'" tone="neutral" label="Archived" />
                    </div>
                    <div class="text-sm t-text-muted truncate">
                      <span v-if="(v as any).services">{{ (v as any).services }} · </span><span v-if="v.company && v.name">{{ v.name }} · </span>{{ v.email || "no email" }}<span v-if="v.phone"> · {{ v.phone }}</span>
                    </div>
                  </div>
                  <AppButton variant="ghost" size="icon-sm" @click="openEdit(v)" title="Edit" aria-label="Edit">
                    <Icon name="lucide:pencil" class="h-4 w-4" />
                  </AppButton>
                  <AppButton variant="ghost" size="icon-sm" :saving="rowSaving.is(v.id!, 'archive')" saving-label="…" :disabled="rowSaving.is(v.id!)" @click="archiveRow(v)" :title="v.status === 'archived' ? 'Restore' : 'Archive'" :aria-label="v.status === 'archived' ? 'Restore' : 'Archive'">
                    <Icon :name="v.status === 'archived' ? 'lucide:archive-restore' : 'lucide:archive'" class="h-4 w-4" />
                  </AppButton>
                  <AppButton variant="ghost" size="icon-sm" class="text-destructive" :saving="rowSaving.is(v.id!, 'delete')" saving-label="…" :disabled="rowSaving.is(v.id!)" @click="deleteRow(v)" title="Delete" aria-label="Delete">
                    <Icon name="lucide:trash-2" class="h-4 w-4" />
                  </AppButton>
                </div>
              </div>
            </CardContent>
          </AppCard>
        </div>

        <!-- ───────── Managers ───────── -->
        <div v-if="activeTab === 'managers' && phone" class="space-y-6" data-testid="managers-phone">
          <AppButton class="w-full" data-testid="manager-invite" @click="inviteOpen = true">
            <Icon name="lucide:user-plus" class="h-4 w-4 mr-1.5" />Invite manager
          </AppButton>
          <div v-if="firstManagers" class="py-10 text-center t-text-muted">Loading…</div>
          <AppGroupedList v-else-if="!managers.length" empty empty-icon="lucide:user-cog" empty-title="No property managers yet" empty-description="Invite one to grant scoped access." />
          <template v-else>
            <section v-for="m in managers" :key="m.id" class="space-y-2" :data-manager="m.id">
              <AppGroupedList>
                <AppGroupedRow
                  :title="managerName(m)"
                  :meta="m.email || undefined"
                  :status="m.status && m.status !== 'active' ? 'warn' : undefined"
                  :status-label="m.status && m.status !== 'active' ? m.status : undefined"
                />
                <AppGroupedRow
                  button
                  title="Set all at once"
                  :trailing="presetLabel(m) ?? 'Custom'"
                  :disabled="grantSaving.is(m.id)"
                  data-testid="manager-preset-open"
                  @click="openPreset(m)"
                />
              </AppGroupedList>
              <AppGroupedList>
                <div v-for="g in GRANTS" :key="g.key" class="flex items-center justify-between gap-3 px-4 py-3" :data-grant="g.key">
                  <div class="min-w-0 space-y-0.5">
                    <p class="text-sm font-medium t-text">{{ g.label }}</p>
                    <p class="text-xs t-text-muted">{{ g.desc }}</p>
                  </div>
                  <AppSwitch
                    :model-value="grantValue(m, g.key)"
                    :disabled="grantSaving.is(m.id)"
                    :aria-label="`${g.label}, ${managerName(m)}`"
                    @update:model-value="(v) => toggleGrant(m, g.key, v)"
                  />
                </div>
              </AppGroupedList>
            </section>
          </template>
        </div>

        <div v-else-if="activeTab === 'managers'" class="space-y-6">
          <AppCard>
            <div class="p-6 flex flex-row items-start justify-between gap-3">
              <div>
                <CardTitle>Property managers</CardTitle>
                <CardDescription>Management staff who can log in. Grant only the actions each manager needs.</CardDescription>
              </div>
              <AppButton class="shrink-0" @click="inviteOpen = true">
                <Icon name="lucide:user-plus" class="h-4 w-4 mr-1.5" />Invite manager
              </AppButton>
            </div>
            <CardContent>
              <div v-if="firstManagers" class="py-10 text-center t-text-muted">Loading…</div>
              <div v-else-if="!managers.length" class="py-10 text-center t-text-muted">
                No property managers yet. Invite one to grant scoped access.
              </div>
              <div v-else class="space-y-4">
                <div v-for="m in managers" :key="m.id" class="rounded-xl border p-4">
                  <div class="flex items-center justify-between gap-2 mb-3">
                    <div class="min-w-0">
                      <div class="font-medium t-text truncate flex items-center gap-2">
                        {{ (m.first_name || "") + " " + (m.last_name || "") }}
                        <span v-if="presetLabel(m)" class="type-meta t-text-secondary shrink-0 font-normal">
                          {{ presetLabel(m) }}
                        </span>
                      </div>
                      <div class="text-sm t-text-muted truncate">{{ m.email }}</div>
                    </div>
                    <AppStatusDot v-if="m.status && m.status !== 'active'" tone="warn" :label="m.status" class="capitalize" />
                  </div>

                  <div class="flex items-center gap-2 flex-wrap mb-3">
                    <span class="text-xs t-text-muted mr-1">Set all at once:</span>
                    <AppButton
                      v-for="p in GRANT_PRESETS"
                      :key="p.key"
                      variant="outline"
                      size="sm"
                      class="text-xs h-7"
                      :saving="grantSaving.is(m.id, `preset:${p.key}`)"
                      saving-label="Applying…"
                      :disabled="grantSaving.is(m.id)"
                      :title="p.description"
                      @click="applyPreset(m, p.key)"
                    >
                      {{ p.label }}
                    </AppButton>
                  </div>

                  <div class="divide-y">
                    <div v-for="g in GRANTS" :key="g.key" class="flex items-center justify-between gap-3 py-2.5">
                      <div class="space-y-0.5 pr-4">
                        <Label class="text-sm font-medium">{{ g.label }}</Label>
                        <p class="text-xs t-text-muted">{{ g.desc }}</p>
                      </div>
                      <AppSwitch
                        :model-value="grantValue(m, g.key)"
                        :disabled="grantSaving.is(m.id)"
                        @update:model-value="(v) => toggleGrant(m, g.key, v)"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </AppCard>
        </div>

        <!-- ───────── Transition ───────── -->
        <div v-if="activeTab === 'transition'" class="space-y-6">
          <ManagementTransitionWizard
            v-if="orgId"
            :org-id="orgId"
            :org-name="orgName"
            @completed="loadManagers(); loadVendors();"
          />
        </div>

        <!-- ───────── Routing ───────── -->
        <div v-if="activeTab === 'routing' && phone" class="space-y-4" data-testid="routing-phone">
          <div v-if="loadingRouting" class="py-10 text-center t-text-muted">Loading…</div>
          <template v-else>
            <AppGroupedList>
              <div class="flex items-center justify-between gap-3 px-4 py-3">
                <div class="min-w-0 space-y-0.5">
                  <p class="text-sm font-medium t-text">Always notify the board</p>
                  <p class="text-xs t-text-muted">The board is notified on every inquiry, in addition to the routed vendor.</p>
                </div>
                <AppSwitch
                  :model-value="routing.board_default"
                  :disabled="routingSaving.is()"
                  aria-label="Always notify the board"
                  data-testid="routing-board-default"
                  @update:model-value="setBoardDefault"
                />
              </div>
            </AppGroupedList>
            <AppGroupedList as="ul">
              <li v-for="t in requestTypeList" :key="t.type">
                <AppGroupedRow button :title="t.label" :trailing="routingLabel(routing.map[t.type])" :data-routing-row="t.type" @click="routingOpen = true" />
              </li>
            </AppGroupedList>
            <p class="text-xs t-text-muted px-1">Routes to active vendors in the <strong>Management</strong> category whose role matches.</p>
          </template>
        </div>

        <div v-else-if="activeTab === 'routing'" class="space-y-6">
          <AppCard>
            <div class="p-6 space-y-1.5">
              <CardTitle>Inquiry routing</CardTitle>
              <CardDescription>Decide which management vendor is notified for each kind of inquiry.</CardDescription>
            </div>
            <CardContent :ref="routingSaving.root">
              <div v-if="loadingRouting" class="py-10 text-center t-text-muted">Loading…</div>
              <template v-else>
                <div class="flex items-center justify-between gap-3 p-4 rounded-lg border t-bg-subtle mb-4">
                  <div class="space-y-0.5">
                    <Label class="text-base font-medium">Always notify the board</Label>
                    <p class="text-sm t-text-muted">The board is notified on every inquiry, in addition to the routed vendor.</p>
                  </div>
                  <AppSwitch v-model="routing.board_default" />
                </div>

                <div class="divide-y">
                  <div v-for="t in requestTypeList" :key="t.type" class="flex items-center justify-between gap-3 py-3">
                    <Label class="text-sm font-medium">{{ t.label }}</Label>
                    <select v-model="routing.map[t.type]" class="flex h-9 rounded-md border bg-transparent px-3 text-sm">
                      <option v-for="o in ROUTING_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
                    </select>
                  </div>
                </div>

                <p class="text-xs t-text-muted mt-3">Routes to active vendors in the <strong>Management</strong> category whose role matches.</p>

                <div class="flex justify-end pt-4">
                  <AppButton :saving="routingSaving.is()" @click="saveRouting">Save routing</AppButton>
                </div>
              </template>
            </CardContent>
          </AppCard>
        </div>
      </AppTabPanels>

      <VendorsMergeSheet v-if="orgId" v-model:open="mergeOpen" :org-id="orgId" :vendors="vendors" @done="loadVendors(); tidyVersion += 1" />
    </PageContainer>

    <!-- Vendor dialog -->
    <AppBottomSheet
      v-model:open="dialogOpen"
      :title="editing.id ? 'Edit vendor' : 'Add vendor'"
      description="A service provider for this community."
      size="md"
    >
        <form id="vendor-form" :ref="savers().vendorSaving.root" class="ui-kit space-y-4" @submit.prevent="saveVendor">
          <NuxtLink v-if="vendorPage(editing.id)" :to="vendorPage(editing.id)!" class="type-meta underline inline-block" data-testid="vendor-sheet-page-link" @click="from = null; dialogOpen = false">See its people, documents and payments</NuxtLink>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <Label>Category</Label>
              <select v-model="editing.category" class="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm">
                <option v-for="o in CATEGORY_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
              </select>
            </div>
            <div v-if="editing.category === 'other'" class="space-y-1.5">
              <Label>Custom category</Label>
              <AppInput v-model="editing.category_other" placeholder="e.g. Roofing" />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <Label>Company / firm</Label>
              <AppInput v-model="editing.company" placeholder="Acme Property Mgmt" />
            </div>
            <div class="space-y-1.5">
              <Label>Contact person</Label>
              <AppInput v-model="editing.name" placeholder="Jane Smith" />
            </div>
          </div>

          <div v-if="history.ready" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <Label>What they do</Label>
              <AppInput v-model="editing.services" maxlength="255" placeholder="Cameras, gates" />
            </div>
            <div class="space-y-1.5">
              <Label>Suggested by</Label>
              <AppInput v-model="editing.referred_by" maxlength="160" placeholder="A neighbour, the manager" />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <Label>Email</Label>
              <AppInput v-model="editing.email" type="email" placeholder="name@company.com" />
            </div>
            <div class="space-y-1.5">
              <Label>Phone</Label>
              <AppInput v-model="editing.phone" placeholder="(555) 123-4567" />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <Label>Website</Label>
              <AppInput v-model="editing.website" placeholder="https://…" />
            </div>
            <div class="space-y-1.5">
              <Label>Address</Label>
              <AppInput v-model="editing.address" placeholder="123 Main St" />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <Label>Active since</Label>
              <DateInput v-model="editing.active_since" />
            </div>
            <div class="space-y-1.5">
              <Label>Active until</Label>
              <DateInput v-model="editing.active_until" />
            </div>
          </div>
          <div class="space-y-1.5">
            <Label>Contract or cover ends</Label>
            <DateInput v-model="editing.contract_end" />
            <p class="text-xs t-text-muted">Feeds the board's contract dates and the coverage reminder. Leave blank if there is none.</p>
          </div>

          <div class="space-y-1.5">
            <Label>Status</Label>
            <select v-model="editing.status" class="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm">
              <option value="active">Active</option>
              <option v-if="history.ready" :value="REFERENCE">Never hired, kept for reference</option>
              <option value="inactive">Inactive</option>
              <option value="archived">Archived (historical)</option>
            </select>
          </div>

          <div class="flex items-center justify-between py-1">
            <div>
              <Label class="text-sm">Show to members</Label>
              <p class="text-xs t-text-muted">Appears in the member-facing vendor directory.</p>
            </div>
            <AppSwitch v-model="editing.show_to_members" />
          </div>

          <!-- Management-only routing fields -->
          <div v-if="isManagement" class="rounded-lg border p-3 space-y-3 bg-info/10">
            <p class="text-sm font-medium t-text">Management settings</p>
            <div class="space-y-1.5">
              <Label class="text-sm">Handles which inquiries</Label>
              <select v-model="editing.management_role" class="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm">
                <option v-for="o in MANAGEMENT_ROLE_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
              </select>
            </div>
            <div class="flex items-center justify-between">
              <Label class="text-sm">Notify by email on routed inquiries</Label>
              <AppSwitch v-model="editing.notify_email" />
            </div>
            <div class="flex items-center justify-between">
              <Label class="text-sm">Notify in-app (if linked to a login)</Label>
              <AppSwitch v-model="editing.notify_inapp" />
            </div>
          </div>

          <div class="space-y-1.5">
            <Label>Notes</Label>
            <textarea v-model="editing.notes" rows="3" class="flex w-full rounded-md border bg-transparent px-3 py-2 text-sm" placeholder="Contract terms, account number, etc." />
          </div>

          <!-- Phone: the row's Archive and Delete live here -->
          <div v-if="phone && editingVendor" class="flex gap-2 pt-2" data-testid="vendor-sheet-verbs">
            <AppButton type="button" variant="outline" class="flex-1" :saving="savers().vendorSaving.is('archive')" data-testid="vendor-archive" @click="archiveEditing">
              <Icon :name="editingVendor.status === 'archived' ? 'lucide:archive-restore' : 'lucide:archive'" class="h-4 w-4 mr-1.5" />
              {{ editingVendor.status === "archived" ? "Restore" : "Archive" }}
            </AppButton>
            <AppButton type="button" variant="ghost" class="flex-1 text-destructive" :saving="savers().vendorSaving.is('delete')" saving-label="Deleting…" data-testid="vendor-delete" @click="deleteEditing">
              <Icon name="lucide:trash-2" class="h-4 w-4 mr-1.5" />Delete
            </AppButton>
          </div>
        </form>
        <template #footer>
          <AppButton type="button" variant="outline" @click="dialogOpen = false">Cancel</AppButton>
          <AppButton type="submit" form="vendor-form" :saving="savers().vendorSaving.is()">Save vendor</AppButton>
        </template>
    </AppBottomSheet>

    <PropertyManagementPresetSheet
      v-model:open="presetOpen"
      :name="presetManager ? managerName(presetManager) : ''"
      :current="currentPresetKey(presetManager)"
      :apply="applyPresetFromSheet"
    />
    <PropertyManagementRoutingSheet
      v-model:open="routingOpen"
      :map="routing.map"
      :types="requestTypeList"
      :options="ROUTING_OPTIONS"
      :save="saveRoutingMap"
    />

    <!-- Invite dialog -->
    <AppBottomSheet
      v-model:open="inviteOpen"
      title="Invite property manager"
      description="Pick what they can do now — it takes effect the moment they accept."
      size="md"
    >
        <form id="invite-property-manager-form" :ref="savers().inviteSaving.root" class="ui-kit space-y-4" @submit.prevent="sendInvite">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <Label>First name</Label>
              <AppInput v-model="invite.firstName" />
            </div>
            <div class="space-y-1.5">
              <Label>Last name</Label>
              <AppInput v-model="invite.lastName" />
            </div>
          </div>
          <div class="space-y-1.5">
            <Label>Email</Label>
            <AppInput v-model="invite.email" type="email" placeholder="name@company.com" />
          </div>
          <div class="space-y-2">
            <Label>What should they be able to do?</Label>
            <div class="space-y-2">
              <!-- allow-raw-button: a radio card (one of the presets), a choice rather than an action -->
              <!-- allow-shape: a radio card (one of the presets), a choice rather than an action -->
              <button
                v-for="p in GRANT_PRESETS"
                :key="p.key"
                type="button"
                class="w-full flex items-start gap-3 rounded-xl border p-3 text-left"
                :class="invite.preset === p.key ? 'border-primary bg-primary/10' : 't-border'"
                @click="invite.preset = p.key"
              >
                <span
                  class="h-4 w-4 mt-0.5 rounded-full border-2 shrink-0 grid place-items-center"
                  :class="invite.preset === p.key ? 'border-primary' : 't-border'"
                >
                  <span v-if="invite.preset === p.key" class="h-2 w-2 rounded-full bg-primary" />
                </span>
                <span class="min-w-0">
                  <span class="block text-sm font-medium t-text">{{ p.label }}</span>
                  <span class="block text-xs t-text-muted">{{ p.description }}</span>
                </span>
              </button>
            </div>
            <p class="text-xs t-text-muted">You can change any of this later, per manager.</p>
          </div>
        </form>
        <template #footer>
          <AppButton type="button" variant="outline" @click="inviteOpen = false">Cancel</AppButton>
          <AppButton type="submit" form="invite-property-manager-form" :saving="savers().inviteSaving.is()" saving-label="Sending…">Send invitation</AppButton>
        </template>
    </AppBottomSheet>
  </div>
</template>
