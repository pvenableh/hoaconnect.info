<script setup lang="ts">
import type { Team, TeamMember } from "#core/app/composables/useTeams";
import { DOMAIN_LABELS } from "#core/app/composables/useTeams";
import type { ProjectRow } from "#core/app/composables/useProjects";
import type { TaskRow } from "#core/app/composables/useTasks";
import type { RequestRow } from "#core/app/composables/useRequests";
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});

const route = useRoute();
const { buildOrgPath, navigateToOrg } = useOrgNavigation();
const teamIdParam = computed(() => String(route.params.id));
const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
const failed = (e: any, fallback: string) => toast.error(failureReason(e, fallback));

const {
  getTeam,
  listTeamMembers,
  setLead,
  removeTeamMember,
  teamProjects,
  TYPE_TO_DOMAIN,
} = useTeams();
const { list: listTasks } = useTasks();
const { list: listRequests } = useRequests();

const team = ref<Team | null>(null);
const members = ref<TeamMember[]>([]);
const projects = ref<ProjectRow[]>([]);
const tasks = ref<TaskRow[]>([]);
const requests = ref<RequestRow[]>([]);
const loading = ref(true);
const saving = useSaving({ rows: true });

type Tab = "roster" | "projects" | "requests" | "tasks";
const tab = ref<Tab>("roster");

// Request types that belong to this team's domain.
const domainTypes = computed(() => {
  const d = team.value?.domain;
  if (!d || d === "none") return [] as string[];
  return Object.entries(TYPE_TO_DOMAIN)
    .filter(([, dom]) => dom === d)
    .map(([t]) => t);
});

const personName = (p: { first_name?: string; last_name?: string } | null | undefined) =>
  `${p?.first_name || ""} ${p?.last_name || ""}`.trim() || "Member";
const rowName = (r: TeamMember) => {
  const u = typeof r.user === "object" ? r.user : null;
  const m = typeof r.member === "object" ? r.member : null;
  // The membership's name first: the admin keeps it, and a member without a
  // login has no user row. The login's name only when the row names no member.
  return personName((m?.first_name || m?.last_name ? m : null) || u || {});
};

const loadRoster = async () => {
  members.value = (await listTeamMembers(teamIdParam.value)) as TeamMember[];
};

const load = async () => {
  loading.value = true;
  try {
    team.value = await getTeam(teamIdParam.value);
    if (!team.value) return;
    await loadRoster();
    const [proj, tsk] = await Promise.all([
      teamProjects(teamIdParam.value),
      listTasks({ team: teamIdParam.value }),
    ]);
    projects.value = (proj as ProjectRow[]) || [];
    tasks.value = (tsk as TaskRow[]) || [];
    if (domainTypes.value.length) {
      requests.value = (await listRequests({ type: { _in: domainTypes.value } })) as RequestRow[];
    } else {
      requests.value = [];
    }
  } catch (e) {
    console.error("Failed to load team:", e);
  } finally {
    loading.value = false;
  }
};
onMounted(load);

const onToggleLead = async (r: TeamMember) => {
  await saving.run(r.id, async () => {
    try {
      await setLead(r.id, r.role !== "lead");
      await loadRoster();
    } catch (e) {
      failed(e, "Could not change their role.");
    }
  }, { button: "lead" });
};

const onRemove = async (r: TeamMember) => {
  await saving.run(r.id, async () => {
    try {
      await removeTeamMember(r.id);
      await loadRoster();
    } catch (e) {
      failed(e, "Could not take them off the team.");
    }
  }, { button: "remove" });
};

const openProject = (p: ProjectRow) => navigateToOrg(`/admin/projects/${p.id}`);

const tabs: { key: Tab; label: string; icon: string }[] = [
  { key: "roster", label: "Roster", icon: "lucide:users" },
  { key: "projects", label: "Projects", icon: "lucide:folder-kanban" },
  { key: "requests", label: "Requests", icon: "lucide:inbox" },
  { key: "tasks", label: "Tasks", icon: "lucide:check-square" },
];

const leadCount = computed(() => members.value.filter((m) => m.role === "lead").length);
const summary = computed(() =>
  team.value
    ? `${DOMAIN_LABELS[(team.value.domain as keyof typeof DOMAIN_LABELS) || "none"]} · ${members.value.length} member${members.value.length === 1 ? "" : "s"} · ${leadCount.value} lead${leadCount.value === 1 ? "" : "s"}`
    : undefined,
);

// Phones (docs/plan-ux-rollout.md W11.2): the roster, projects and tasks as
// grouped rows; a member's Make lead and Remove sit in their row's ⋯; tasks
// swipe done with a 6 s Undo (useTaskQuickDone). The desk keeps its rows.
const phone = usePhoneLayout();
const quick = useTaskQuickDone({
  orgId: selectedOrgId,
  onCommitted: async () => {
    tasks.value = ((await listTasks({ team: teamIdParam.value })) as TaskRow[]) || [];
  },
});
const projectMeta = (p: ProjectRow) => ((p.status as string) || "planning").replace("_", " ");
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <BackLink v-if="!team" :to="buildOrgPath('/admin/teams')" label="Teams" />

      <div v-if="loading" class="py-16 flex justify-center"><div class="spinner-ios" /></div>

      <div v-else-if="!team" class="py-16 text-center t-text-muted">
        Team not found.
      </div>

      <template v-else>
        <AppPageHeader
          :title="team.name"
          :description="summary"
          :back-to="buildOrgPath('/admin/teams')"
          back-label="Teams"
        />

        <!-- Tabs -->
        <AppTabLine
          :model-value="tab"
          :items="tabs.map((t) => ({ value: t.key, label: t.label }))"
          label="Team sections"
          @update:model-value="(v: string) => (tab = v as typeof tab)"
        />

        <!-- Roster -->
        <div v-show="tab === 'roster'" :class="phone ? 'space-y-3' : 'ios-card p-5'">
          <p class="text-sm t-text-muted mb-3">
            Leads can manage this team's projects and approve its milestones.
            Everyone on the team works the areas it helps with, below, while they are on it.
          </p>
          <AppGroupedList v-if="phone && members.length" as="ul" data-testid="team-roster-rows">
            <li v-for="r in members" :key="r.id">
              <AppGroupedRow :title="rowName(r)" :meta="r.role === 'lead' ? 'Lead' : 'Member'" data-testid="team-roster-row">
                <template #trailing>
                  <DropdownMenu>
                    <DropdownMenuTrigger as-child>
                      <AppButton variant="ghost" size="icon-sm" :saving="saving.is(r.id)" :aria-label="`More for ${rowName(r)}`">
                        <Icon name="lucide:ellipsis" />
                      </AppButton>
                    </DropdownMenuTrigger>
                    <AppDropdownMenuContent align="end" class="min-w-48">
                      <DropdownMenuItem class="min-h-[44px] cursor-pointer gap-2" @select="onToggleLead(r)">
                        <Icon name="lucide:star" class="size-4" />
                        {{ r.role === "lead" ? "Remove lead" : "Make lead" }}
                      </DropdownMenuItem>
                      <DropdownMenuItem class="min-h-[44px] cursor-pointer gap-2 text-destructive focus:text-destructive" @select="onRemove(r)">
                        <Icon name="lucide:user-minus" class="size-4" />
                        Remove from team
                      </DropdownMenuItem>
                    </AppDropdownMenuContent>
                  </DropdownMenu>
                </template>
              </AppGroupedRow>
            </li>
          </AppGroupedList>
          <ul v-else-if="members.length" class="space-y-1.5">
            <li
              v-for="r in members"
              :key="r.id"
              class="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl t-bg-alt"
            >
              <span class="text-sm t-text flex items-center gap-2">
                {{ rowName(r) }}
                <span
                  v-if="r.role === 'lead'"
                  class="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-700"
                >Lead</span>
              </span>
              <div class="flex items-center gap-2">
                <AppButton
                  size="sm"
                  variant="outline"
                  class="text-xs"
                  :saving="saving.is(r.id, 'lead')"
                  :disabled="saving.is(r.id)"
                  @click="onToggleLead(r)"
                >
                  {{ r.role === "lead" ? "Remove lead" : "Make lead" }}
                </AppButton>
                <ActionButton
                  size="xs"
                  variant="destructive"
                  title="Remove from team"
                  :saving="saving.is(r.id, 'remove')"
                  :disabled="saving.is(r.id)"
                  @click="onRemove(r)"
                >
                  <template #icon><Icon name="lucide:x" class="size-4" /></template>
                </ActionButton>
              </div>
            </li>
          </ul>
          <p v-else class="text-sm t-text-muted italic">
            No members yet — add members from the
            <NuxtLink :to="buildOrgPath('/admin/teams')" class="underline">Teams</NuxtLink> page.
          </p>

          <!-- What the committee works on (docs/spec-delegation.md): admin only. -->
          <DelegationHelperAreaSwitches v-if="selectedOrgId" class="mt-4" :org-id="selectedOrgId" :team="team.id" />
        </div>

        <!-- Projects -->
        <div v-show="tab === 'projects'" class="space-y-3">
          <AppGroupedList v-if="phone && projects.length" as="ul" data-testid="team-project-rows">
            <li v-for="p in projects" :key="p.id">
              <AppGroupedRow :to="buildOrgPath(`/admin/projects/${p.id}`)" :title="p.title || 'Project'" :meta="projectMeta(p)" />
            </li>
          </AppGroupedList>
          <div v-else-if="projects.length" class="grid gap-3 sm:grid-cols-2">
            <ProjectsProjectCard
              v-for="p in projects"
              :key="p.id"
              :project="p"
              @open="openProject"
            />
          </div>
          <div v-else class="ios-card p-8 text-center t-text-muted">
            No projects owned by this team yet.
          </div>
        </div>

        <!-- Domain requests -->
        <div v-show="tab === 'requests'" class="ios-card p-5">
          <p v-if="!domainTypes.length" class="text-sm t-text-muted italic">
            This team has no request domain. Assign a domain on the Teams page to
            route requests here.
          </p>
          <template v-else>
            <ul v-if="requests.length" class="divide-y divide-[var(--theme-border-light)]">
              <li
                v-for="r in requests"
                :key="r.id"
                class="flex items-center justify-between gap-3 py-2.5 cursor-pointer hover:opacity-80"
                @click="navigateToOrg(`/admin/requests?slide=request:${r.id}`)"
              >
                <span class="text-sm t-text truncate">{{ r.title || "Untitled request" }}</span>
                <span class="text-xs t-text-tertiary capitalize shrink-0">{{ r.status }}</span>
              </li>
            </ul>
            <p v-else class="text-sm t-text-muted italic">
              No open requests in this team's domain.
            </p>
          </template>
        </div>

        <!-- Tasks -->
        <div v-show="tab === 'tasks'" :class="phone && tasks.length ? '' : 'ios-card p-5'">
          <AppSwipeList v-if="phone && tasks.length" class="ios-card overflow-hidden divide-y" data-testid="team-task-swipe-list">
            <TasksTaskRow
              v-for="t in quick.view(tasks as any[])"
              :key="t.id"
              :task="t"
              :done="quick.isDone(t)"
              @toggle="quick.toggle(t)"
            />
          </AppSwipeList>
          <ul v-else-if="tasks.length" class="divide-y divide-[var(--theme-border-light)]">
            <li
              v-for="t in tasks"
              :key="t.id"
              class="flex items-center justify-between gap-3 py-2.5"
            >
              <span class="text-sm t-text truncate flex items-center gap-2">
                <Icon
                  :name="t.status === 'completed' ? 'lucide:check-circle-2' : 'lucide:circle'"
                  class="w-4 h-4 shrink-0"
                  :class="t.status === 'completed' ? 'text-emerald-500' : 't-text-tertiary'"
                />
                {{ t.title || "Untitled task" }}
              </span>
              <span class="text-xs t-text-tertiary capitalize shrink-0">
                {{ (t.status || "").replace("_", " ") }}
              </span>
            </li>
          </ul>
          <p v-else class="text-sm t-text-muted italic">No tasks assigned to this team.</p>
        </div>
      </template>
    </PageContainer>
  </div>
</template>
