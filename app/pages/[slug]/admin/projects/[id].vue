<script setup lang="ts">
import { askDate } from "#core/shared/ai/ask";
import { hasTrack } from "#core/shared/track/stage";
import type { ProjectRow } from "#core/app/composables/useProjects";
import { useProjects, PROJECT_STATUS_META } from "#core/app/composables/useProjects";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { projectOpensOnTimeline } from "#core/shared/projects/timeline";

const { confirm } = useConfirm();

// nav-gate: admins, and a manager with the Projects area (the server's
// project-access.ts admits the same people).
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});

const route = useRoute();
const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { getOne, setStatus, remove } = useProjects();

// A helper working projects is a plain member to Directus: they read the thread
// as that, with the internal notes through the project's route (as RequestDetail does).
const access = useCurrentDomainAccess();
const threadAsStaff = computed(
  () => access.isAdminOfCurrentDomain.value || access.isBoardMemberOfCurrentDomain.value || access.isPropertyManagerOfCurrentDomain.value
);

const projectId = computed(() => route.params.id as string);
const tab = ref<"overview" | "tasks" | "timeline" | "files" | "discussion">("overview");
// Set once the person picks a tab themselves, so a background refresh never
// yanks them back to the default.
const tabPicked = ref(false);
const editing = ref(false);
// Phones (docs/plan-ux-rollout.md W11.2): the record reads as a page with its
// verbs in the header's ⋯; tasks swipe done (TaskList); the timeline is its
// list of steps, and the chart beside it (drag to move) stays at the desk.
const phone = usePhoneLayout();

const { data: project, status, refresh } = await useAsyncData(
  `admin-project-${projectId.value}`,
  () => getOne(projectId.value),
  { watch: [projectId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(
  () => String(project.value?.id) !== projectId.value && (status.value === "idle" || status.value === "pending")
);

/**
 * A project with a real schedule opens ON the schedule: what is done, late and
 * next is what people come for, and as the third tab most never saw it.
 *
 * Two dated steps is the bar: one bar on a date axis is a fact, not a
 * timeline, and Overview says it better. Everything else still lands on
 * Overview, and the tab is one click away either way.
 */
watch(
  [project, phone],
  ([p, onPhone]) => {
    if (!p) return;
    if (tabPicked.value) return;
    // The bell and the inbox open a project's thread at #comments.
    if (route.hash === "#comments") {
      tab.value = "discussion";
      tabPicked.value = true;
      return;
    }
    if (onPhone) {
      // The phone reads as one only after mount: undo a tab picked as the desk.
      tab.value = "overview";
      return;
    }
    tab.value = projectOpensOnTimeline(p as any) ? "timeline" : "overview";
  },
  { immediate: true }
);

// Anchor the AI assistant to this project while the page is open, so it answers
// about THIS project and keeps its own thread for it.
const { setContext, clearContext } = useAiContext();
watch(
  project,
  (p) => {
    if (!p) return;
    const tasks = (p as any).tasks as Array<{ title?: string | null; status?: string | null }> | undefined;
    setContext({
      entityType: "project",
      entityId: String(p.id),
      label: p.title || "Project",
      // What this page already holds, for the suggested questions.
      record: {
        status: (p.status as string) || null,
        due: p.due_date ? askDate(p.due_date) : null,
        openTasks: tasks?.filter((t) => t.status !== "completed" && t.status !== "done").map((t) => t.title || "Untitled task"),
      },
    });
  },
  { immediate: true }
);
onBeforeUnmount(clearContext);

const statusMeta = computed(() =>
  project.value ? PROJECT_STATUS_META[(project.value.status as string) || "planning"] : null
);
const teamName = computed(() =>
  typeof project.value?.team === "object" ? project.value?.team?.name : null
);

const money = (v: number | string | null | undefined) =>
  v != null && v !== "" ? `$${Number(v).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}` : "—";

// Rolled-up spend: prefer the tagged-expense total, fall back to the manual
// actual_spend field when no expenses are linked.
const rolledSpend = computed(() => {
  const exp = project.value?.expense_total;
  if (exp != null && exp > 0) return exp;
  return Number(project.value?.actual_spend) || 0;
});
const budgetPct = computed(() => {
  const b = Number(project.value?.budget_amount) || 0;
  if (!b) return 0;
  return Math.min(999, Math.round((rolledSpend.value / b) * 100));
});
const overBudget = computed(() => {
  const b = Number(project.value?.budget_amount) || 0;
  return b > 0 && rolledSpend.value > b;
});

const STATUS_OPTS = ["planning", "active", "on_hold", "completed", "archived"];

const saving = useSaving();
async function changeStatus(el: HTMLSelectElement) {
  const before = project.value?.status as string;
  await saving.run("status", async () => {
    try {
      await setStatus(projectId.value, el.value as any);
      await refresh();
    } catch {
      // setStatus said why; the box goes back to what is on file.
      el.value = before;
    }
  });
}

/**
 * The confirmation names the whole blast radius, because the old one named
 * only half of it and got that half wrong: it promised the tasks would be
 * removed while the schema was quietly detaching them, and it said nothing
 * about sub-projects, which survive. Both clauses now match what
 * `projects/[id].delete.ts` actually does.
 *
 * The sub-project line only appears when there are sub-projects — a standing
 * caveat about something this project doesn't have is noise in a dialog whose
 * whole job is to be read.
 */
const deleteWarning = computed(() => {
  const name = project.value?.title ? `"${project.value.title}"` : "this project";
  const kids = project.value?.children?.length || 0;
  const subs = kids
    ? ` Its ${kids === 1 ? "sub-project is" : `${kids} sub-projects are`} kept, and ${kids === 1 ? "becomes a" : "become"} top-level project${kids === 1 ? "" : "s"}.`
    : "";
  return { title: `Delete ${name}?`, body: `Its steps and tasks are deleted with it.${subs}`.trim() };
});

async function onDelete() {
  if (!(await confirm({ title: deleteWarning.value.title, body: deleteWarning.value.body, confirmLabel: "Delete", destructive: true }))) return;
  await saving.run("delete", async () => {
    try {
      await remove(projectId.value);
    } catch {
      return; // remove() said why
    }
    await navigateTo(buildOrgPath("/admin/projects"));
  });
}

function onEdited(_p: ProjectRow) {
  editing.value = false;
  refresh();
}

// Discussion = the project's comment thread, the one place to talk on the page.
type ProjectTab = "overview" | "tasks" | "timeline" | "files" | "discussion";
const TABS = computed<Array<{ key: ProjectTab; label: string; icon: string }>>(() => [
  { key: "overview", label: "Overview", icon: "lucide:layout-panel-left" },
  { key: "tasks", label: "Tasks", icon: "lucide:check-circle" },
  { key: "timeline", label: "Timeline", icon: "lucide:milestone" },
  { key: "files", label: "Files", icon: "lucide:paperclip" },
  { key: "discussion", label: "Discussion", icon: "lucide:messages-square" },
]);
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <BackLink v-if="!project" :to="buildOrgPath('/admin/projects')" label="All projects" />
      <div v-if="pending" class="py-24 flex justify-center"><div class="spinner-ios" /></div>

      <template v-else-if="project">
        <AppPageHeader
          :title="project.title || 'Project'"
          :back-to="buildOrgPath('/admin/projects')"
          back-label="All projects"
          :more="
            phone
              ? [
                  { label: 'Edit', icon: 'lucide:pencil', onSelect: () => (editing = true), testid: 'project-edit-phone' },
                  { label: 'Delete', icon: 'lucide:trash-2', danger: true, onSelect: onDelete },
                ]
              : undefined
          "
        />

        <TrackLine :facts="project.track" here="project" />

        <!-- Identity strip -->
        <div class="ios-card p-6">
          <div class="flex items-start justify-between gap-4 flex-wrap">
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap text-sm t-text-muted">
                <span v-if="teamName" class="inline-flex items-center gap-1">
                  <Icon name="lucide:users" class="w-3.5 h-3.5" />{{ teamName }}
                </span>
                <span v-if="project.due_date" class="inline-flex items-center gap-1">
                  <Icon name="lucide:calendar" class="w-3.5 h-3.5" />
                  Due {{ formatCalendarDay(project.due_date) }}
                </span>
                <span v-if="project.member_visible" class="inline-flex items-center gap-1 t-text-accent">
                  <Icon name="lucide:eye" class="w-3.5 h-3.5" />Visible to residents
                </span>
              </div>
            </div>

            <div :ref="saving.root" class="flex items-center gap-2 shrink-0">
              <span class="w-3 h-3 rounded-full shrink-0" :style="{ backgroundColor: project.color || 'var(--theme-accent-primary)' }" aria-hidden="true" />
              <select
                :value="project.status"
                class="t-input rounded-md px-3 py-1.5 text-sm font-medium"
                @change="changeStatus($event.target as HTMLSelectElement)"
              >
                <option v-for="s in STATUS_OPTS" :key="s" :value="s" class="capitalize">
                  {{ PROJECT_STATUS_META[s]?.label }}
                </option>
              </select>
              <template v-if="!phone">
                <AppButton variant="outline" size="icon" class="rounded-full" aria-label="Edit" @click="editing = true">
                  <Icon name="lucide:pencil" class="w-4 h-4" />
                </AppButton>
                <AppButton variant="outline" size="icon" class="rounded-full text-red-600" :saving="saving.is('delete')" aria-label="Delete" @click="onDelete">
                  <Icon name="lucide:trash-2" class="w-4 h-4" />
                </AppButton>
              </template>
            </div>
          </div>

          <p v-if="project.description" class="mt-3 t-text-secondary whitespace-pre-line">{{ project.description }}</p>
          <p v-if="project.idea" class="text-sm t-text-secondary mt-3" data-testid="project-from-idea">
            <Icon name="lucide:lightbulb" class="w-4 h-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />
            From an idea:
            <NuxtLink :to="buildOrgPath(`/ideas/${project.idea.id}`)" class="t-accent-app underline">{{ project.idea.title }}</NuxtLink>
          </p>
          <div v-if="project.decision?.id" class="mt-2 space-y-1" data-testid="project-from-decision">
            <p class="text-sm t-text-secondary">
              <Icon name="lucide:vote" class="w-4 h-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />
              From a community vote:
              <NuxtLink :to="buildOrgPath(`/polls/${project.decision.id}`)" class="t-accent-app underline">{{ project.decision.title }}</NuxtLink>
            </p>
            <DecisionsApprovalReference v-if="!hasTrack(project.track)" :poll-id="project.decision.id" />
          </div>
        </div>

        <!-- Edit: a sheet at every width (2.2) -->
        <AppBottomSheet v-model:open="editing" title="Edit project" size="lg">
          <ProjectsProjectForm :project="project" @saved="onEdited" @cancel="editing = false" />
        </AppBottomSheet>

        <!-- Tabs -->
        <AppTabLine
          :model-value="tab"
          :items="TABS.map((t) => ({ value: t.key, label: t.label }))"
          label="Project sections"
          @update:model-value="(v: string) => { tab = v as ProjectTab; tabPicked = true; }"
        />

        <!-- Overview -->
        <div v-if="tab === 'overview'" class="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div class="ios-card p-5">
            <p class="text-xs uppercase tracking-wide t-text-tertiary mb-1">Budget</p>
            <p class="text-2xl font-semibold t-text">{{ money(project.budget_amount) }}</p>
            <p class="text-sm t-text-muted mt-0.5">
              Spent {{ money(rolledSpend) }}
              <span v-if="project.expense_total != null" class="t-text-tertiary">· {{ project.expense_total ? 'from expenses' : 'no expenses tagged' }}</span>
            </p>
            <div v-if="Number(project.budget_amount)" class="mt-3">
              <div class="h-1.5 rounded-full t-bg-subtle overflow-hidden">
                <div
                  class="h-full rounded-full transition-all"
                  :class="overBudget ? 'bg-red-500' : ''"
                  :style="{ width: budgetPct + '%', background: overBudget ? undefined : 'var(--theme-accent-primary)' }"
                />
              </div>
              <p class="text-xs mt-1" :class="overBudget ? 'text-red-600' : 't-text-muted'">
                {{ budgetPct }}% of budget<span v-if="overBudget"> · over by {{ money(rolledSpend - Number(project.budget_amount)) }}</span>
              </p>
            </div>
          </div>
          <div class="ios-card p-5">
            <p class="text-xs uppercase tracking-wide t-text-tertiary mb-1">Steps</p>
            <p class="text-2xl font-semibold t-text">{{ project.events?.length || 0 }}</p>
          </div>
          <div class="ios-card p-5">
            <p class="text-xs uppercase tracking-wide t-text-tertiary mb-1">Tasks</p>
            <p class="text-2xl font-semibold t-text">{{ project.tasks?.length || 0 }}</p>
          </div>

          <div class="ios-card p-5 lg:col-span-3">
            <ProjectsVendorChips
              :project-id="projectId"
              :vendors="project.vendors"
              :can-write="true"
              @changed="refresh"
            />
          </div>

          <div v-if="project.children?.length" class="ios-card p-5 lg:col-span-3">
            <p class="text-sm font-semibold t-text-secondary mb-2">Sub-projects</p>
            <NuxtLink
              v-for="c in project.children"
              :key="c.id"
              :to="buildOrgPath(`/admin/projects/${c.id}`)"
              class="flex items-center gap-2 py-1.5 hover:t-bg-subtle rounded-lg px-2 -mx-2 transition-colors"
            >
              <Icon name="lucide:git-branch" class="w-4 h-4 t-text-muted" />
              <span class="text-sm t-text flex-1 truncate">{{ c.title }}</span>
              <span class="text-xs t-text-muted capitalize">{{ (c.status as string)?.replace('_', ' ') }}</span>
            </NuxtLink>
          </div>

          <div v-if="project.requests?.length" class="ios-card p-5 lg:col-span-3">
            <p class="text-sm font-semibold t-text-secondary mb-2">Linked requests</p>
            <NuxtLink
              v-for="r in project.requests"
              :key="r.id"
              :to="buildOrgPath(`/admin/requests/${r.id}`)"
              class="flex items-center gap-2 py-1.5 hover:t-bg-subtle rounded-lg px-2 -mx-2 transition-colors"
            >
              <Icon name="lucide:clipboard-list" class="w-4 h-4 t-text-muted" />
              <span class="text-sm t-text flex-1 truncate">{{ r.title }}</span>
              <span class="text-xs t-text-muted capitalize">{{ r.status }}</span>
            </NuxtLink>
          </div>
        </div>

        <!-- Tasks -->
        <div v-else-if="tab === 'tasks'" :class="phone ? '' : 'ios-card p-4'">
          <ProjectsTaskList :project="projectId" />
        </div>

        <!-- Timeline: the steps as a list, with the chart beside it at the desk -->
        <ProjectsProjectTimeline v-else-if="tab === 'timeline'" :project-id="projectId" :can-write="true" :compact="phone" @changed="refresh" />

        <!-- Files -->
        <ProjectsProjectFiles
          v-else-if="tab === 'files' && selectedOrgId"
          :project-id="projectId"
          :org-id="selectedOrgId"
          :files="project.files"
          @changed="refresh"
        />
        <!-- Discussion -->
        <div v-else-if="tab === 'discussion' && selectedOrgId" class="ios-card p-6">
          <CommentsCommentThread
            target-collection="hoa_projects"
            :target-id="String(project.id)"
            :organization-id="selectedOrgId"
            :is-board="threadAsStaff"
            :internal-notes-url="threadAsStaff ? null : `/api/org/projects/${project.id}/notes`"
            title="Discussion"
          />
        </div>
        <DirectorLayer
          entity-type="project"
          :entity-id="String(project.id)"
          :label="project.title"
        />

        <AiEntityCard entity-type="project" :label="project.title" />
      </template>

      <p v-else class="t-text-muted py-16 text-center">Project not found.</p>
    </PageContainer>
  </div>
</template>
