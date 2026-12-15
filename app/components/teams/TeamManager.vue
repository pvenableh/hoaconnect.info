<script setup lang="ts">
import {
  DOMAIN_LABELS,
  type Team,
  type TeamMember,
  type TeamDomain,
} from "#core/app/composables/useTeams";
import { toast } from "vue-sonner";
import { HELPER_AREA_KEYS } from "#core/shared/roles/area-grants";
import { HELPER_AREA_COPY } from "#core/shared/roles/helper-area-copy";
import { failureReason } from "#core/shared/failure-reason";

const { confirm } = useConfirm();

const {
  listAllTeams,
  listAllMembers,
  addTeam,
  setTeamDomain,
  deleteTeam,
  addTeamMember,
  removeTeamMember,
  teamId,
  memberUserId,
} = useTeams();
const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
const { buildOrgPath } = useOrgNavigation();
const { list: listOrgMembers } = useDirectusItems("hoa_members");

const teams = ref<Team[]>([]);
const members = ref<TeamMember[]>([]);
const loading = ref(true);
/** The reread after a save keeps the teams on screen. */
const firstLoad = useFirstLoad(loading);
/** Holds the whole page at the desk; on a phone, the New team sheet, whose form takes the root itself. */
const saving = useSaving();

const DOMAINS = Object.keys(DOMAIN_LABELS) as TeamDomain[];

// Phones (docs/plan-ux-rollout.md W11.2): teams as grouped rows that open the
// team page; "New team" opens a sheet. The desk keeps its cards with the domain
// picker and the add-member row on each.
const phone = usePhoneLayout();
const showNew = ref(false);
const teamMeta = (t: Team) => {
  const n = membersOf(t.id).length;
  const areas = committeeAreas(t.id);
  return [
    t.domain && t.domain !== "none" ? DOMAIN_LABELS[t.domain as TeamDomain] : null,
    `${n} ${n === 1 ? "member" : "members"}`,
    areas.length ? `Helps · ${areas.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
};

// New team form
const newName = ref("");
const newDomain = ref<TeamDomain>("none");

// Per-team add-member selection
const pickUser = ref<Record<string, string>>({});

interface OrgMember { id: string; first_name?: string; last_name?: string; user?: { id: string } | string | null; }
const orgMembers = ref<OrgMember[]>([]);

// "Helps with" (docs/spec-delegation.md): each committee's open areas, from the
// admin-only GET /api/org/area-grants. Empty when it cannot be read.
const helperOpen = ref<Array<{ area: string; team: string | null }>>([]);
const committeeAreas = (tid: string) => {
  const held = new Set(helperOpen.value.filter((r) => r.team === tid).map((r) => r.area));
  return HELPER_AREA_KEYS.filter((k) => held.has(k)).map((k) => HELPER_AREA_COPY[k].label);
};
const failed = (e: any, fallback: string) => toast.error(failureReason(e, fallback));

const load = async () => {
  loading.value = true;
  try {
    teams.value = (await listAllTeams()) as Team[];
    helperOpen.value = await $fetch<{ open: Array<{ area: string; team: string | null }> }>("/api/org/area-grants", {
      query: { orgId: selectedOrgId.value },
    })
      .then((r) => r.open)
      .catch(() => []);
    members.value = (await listAllMembers()) as TeamMember[];
    orgMembers.value = (await listOrgMembers({
      fields: ["id", "first_name", "last_name", "user.id"],
      filter: { organization: { _eq: selectedOrgId.value }, status: { _eq: "active" }, user: { _nnull: true } },
      sort: ["first_name"],
      limit: 500,
    })) as OrgMember[];
  } catch (e) {
    console.error("Failed to load teams:", e);
  } finally {
    loading.value = false;
  }
};
onMounted(load);

const membersOf = (tid: string) => members.value.filter((m) => teamId(m) === tid);
const orgMemberUserId = (m: OrgMember) => (typeof m.user === "string" ? m.user : m.user?.id) || "";
const personName = (m: { first_name?: string; last_name?: string }) =>
  `${m.first_name || ""} ${m.last_name || ""}`.trim() || "Member";
const rowName = (r: TeamMember) => {
  const u = typeof r.user === "object" ? r.user : null;
  const m = typeof r.member === "object" ? r.member : null;
  // The membership's name first: the admin keeps it, and a member without a
  // login has no user row. The login's name only when the row names no member.
  return personName((m?.first_name || m?.last_name ? m : null) || u || {});
};
const availableFor = (tid: string) => {
  const taken = new Set(membersOf(tid).map((m) => memberUserId(m)));
  return orgMembers.value.filter((m) => orgMemberUserId(m) && !taken.has(orgMemberUserId(m)));
};

const createTeam = async () => {
  if (!newName.value.trim()) return;
  await saving.run("create", async () => {
    try {
      await addTeam(newName.value.trim(), newDomain.value);
      newName.value = "";
      newDomain.value = "none";
      showNew.value = false;
      await load();
    } catch (e) {
      failed(e, "Could not create the team.");
    }
  });
};

const onSetDomain = (t: Team, domain: TeamDomain) =>
  saving.run(
    `domain:${t.id}`,
    async () => {
      try {
        await setTeamDomain(t.id, domain);
        await load();
      } catch (e) {
        failed(e, "Could not change the domain.");
      }
    },
    { choice: domain },
  );

const onAddMember = async (t: Team) => {
  const uid = pickUser.value[t.id];
  if (!uid) return;
  await saving.run(`add:${t.id}`, async () => {
    try {
      const picked = orgMembers.value.find((m) => orgMemberUserId(m) === uid);
      if (!picked) return;
      await addTeamMember(t.id, picked.id);
      pickUser.value[t.id] = "";
      await load();
    } catch (e) {
      failed(e, "Could not add them to the team.");
    }
  });
};

const onRemoveMember = async (r: TeamMember) => {
  await saving.run(`remove:${r.id}`, async () => {
    try {
      await removeTeamMember(r.id);
      await load();
    } catch (e) {
      failed(e, "Could not take them off the team.");
    }
  });
};

const onDeleteTeam = async (t: Team) => {
  if (!(await confirm({ title: `Delete the "${t.name}" team?`, confirmLabel: "Delete", destructive: true }))) return;
  await saving.run(`delete:${t.id}`, async () => {
    try {
      await deleteTeam(t.id);
      await load();
    } catch (e) {
      failed(e, "Could not delete the team.");
    }
  });
};
</script>

<template>
  <div :ref="(el) => phone || saving.root(el)" class="space-y-6">
    <!-- Phone: the teams as rows, and New team in a sheet -->
    <template v-if="phone">
      <div v-if="firstLoad" class="py-12 flex justify-center"><div class="spinner-ios" /></div>
      <AppGroupedList v-else as="ul" data-testid="team-rows">
        <li>
          <AppGroupedRow button accent icon="lucide:plus" title="New team" data-testid="team-new-phone" @click="showNew = true" />
        </li>
        <li v-for="t in teams" :key="t.id">
          <AppGroupedRow :to="buildOrgPath(`/admin/teams/${t.id}`)" :title="t.name" :meta="teamMeta(t)" data-testid="team-row" />
        </li>
      </AppGroupedList>
      <AppBottomSheet v-model:open="showNew" title="New team" :detents="['medium']">
        <form :ref="saving.root" class="space-y-4" data-testid="team-new-sheet" @submit.prevent="createTeam">
          <div class="space-y-1.5">
            <Label for="team-new-name">Name</Label>
            <AppInput id="team-new-name" v-model="newName" placeholder="e.g. Violations Committee" />
          </div>
          <div class="space-y-1.5">
            <Label for="team-new-domain">Domain (optional)</Label>
            <select id="team-new-domain" v-model="newDomain" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
              <option v-for="d in DOMAINS" :key="d" :value="d">{{ DOMAIN_LABELS[d] }}</option>
            </select>
            <p class="type-meta t-text-muted">A label for the requests this team looks after. It gives no access.</p>
          </div>
          <div class="flex justify-end gap-2">
            <AppButton type="button" variant="outline" @click="showNew = false">Cancel</AppButton>
            <AppButton type="submit" :saving="saving.is('create')" saving-label="Creating…" :disabled="!newName.trim()">Create Team</AppButton>
          </div>
        </form>
      </AppBottomSheet>
    </template>

    <template v-else>
    <!-- Create team -->
    <div class="ios-card p-5">
      <h3 class="font-semibold t-text mb-3">Create a team</h3>
      <div class="flex flex-wrap items-end gap-3">
        <div class="flex-1 min-w-[180px]">
          <label class="block text-xs font-medium t-text-muted mb-1">Name</label>
          <AppInput v-model="newName" placeholder="e.g. Violations Committee" />
        </div>
        <div class="min-w-[160px]">
          <label class="block text-xs font-medium t-text-muted mb-1">Domain (optional)</label>
          <select v-model="newDomain" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
            <option v-for="d in DOMAINS" :key="d" :value="d">{{ DOMAIN_LABELS[d] }}</option>
          </select>
        </div>
        <AppButton :saving="saving.is('create')" saving-label="Creating…" :disabled="!newName.trim()" @click="createTeam">
          <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Create
        </AppButton>
      </div>
      <p class="text-xs t-text-muted mt-2">
        The domain is a label for the requests this team looks after. It gives
        no access: open a team to choose what its members can work on.
      </p>
    </div>

    <div v-if="firstLoad" class="py-12 flex justify-center"><div class="spinner-ios" /></div>

    <div v-else-if="!teams.length" class="py-12 text-center t-text-muted">
      No teams yet — create your first above.
    </div>

    <!-- Team cards -->
    <div v-else class="space-y-4">
      <div v-for="t in teams" :key="t.id" class="ios-card p-5">
        <div class="flex items-start justify-between gap-3">
          <div>
            <NuxtLink
              :to="buildOrgPath(`/admin/teams/${t.id}`)"
              class="font-semibold t-text hover:underline inline-flex items-center gap-1"
            >
              {{ t.name }}
              <Icon name="lucide:arrow-up-right" class="w-3.5 h-3.5 t-text-muted" />
            </NuxtLink>
            <div class="flex items-center gap-2 mt-1">
              <span class="text-xs t-text-muted">Domain:</span>
              <select
                :value="saving.choice(`domain:${t.id}`, t.domain || 'none')"
                class="text-xs px-2 py-1 border rounded-md bg-background"
                @change="onSetDomain(t, ($event.target as HTMLSelectElement).value as TeamDomain)"
              >
                <option v-for="d in DOMAINS" :key="d" :value="d">{{ DOMAIN_LABELS[d] }}</option>
              </select>
            </div>
            <p v-if="committeeAreas(t.id).length" class="mt-1.5" data-helper-chip>
              <span class="type-meta t-text-secondary">
                Helps · {{ committeeAreas(t.id).join(", ") }}
              </span>
            </p>
          </div>
          <ActionButton
            size="xs"
            variant="destructive"
            title="Delete team"
            :saving="saving.is(`delete:${t.id}`)"
            saving-label="Deleting…"
            @click="onDeleteTeam(t)"
          >
            <template #icon><Icon name="lucide:trash-2" class="size-4" /></template>
          </ActionButton>
        </div>

        <!-- Members -->
        <ul v-if="membersOf(t.id).length" class="space-y-1.5 mt-3">
          <li v-for="r in membersOf(t.id)" :key="r.id" class="flex items-center justify-between px-3 py-2 rounded-xl t-bg-subtle">
            <span class="text-sm t-text-secondary">
              {{ rowName(r) }}
              <span v-if="r.role === 'lead'" class="ml-1 text-[10px] font-medium text-amber-600 uppercase">Lead</span>
            </span>
            <ActionButton
              size="xs"
              variant="destructive"
              title="Remove from team"
              :saving="saving.is(`remove:${r.id}`)"
              saving-label="Removing…"
              @click="onRemoveMember(r)"
            >
              <template #icon><Icon name="lucide:x" class="size-4" /></template>
            </ActionButton>
          </li>
        </ul>
        <p v-else class="text-sm t-text-muted italic mt-3">No members yet.</p>

        <!-- Add member -->
        <div class="flex items-center gap-2 mt-3">
          <select v-model="pickUser[t.id]" class="flex-1 px-3 py-2 border rounded-md bg-background text-sm">
            <option value="">Add a member…</option>
            <option v-for="m in availableFor(t.id)" :key="m.id" :value="orgMemberUserId(m)">{{ personName(m) }}</option>
          </select>
          <AppButton variant="outline" size="sm" :saving="saving.is(`add:${t.id}`)" saving-label="Adding…" :disabled="!pickUser[t.id]" @click="onAddMember(t)">
            Add
          </AppButton>
        </div>
      </div>
    </div>
    </template>
  </div>
</template>
