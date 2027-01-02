<script setup lang="ts">
import { askDate } from "#core/shared/ai/ask";
import { hasTrack } from "#core/shared/track/stage";
import type { ProjectRow } from "#core/app/composables/useProjects";
import { useProjects, PROJECT_STATUS_META } from "#core/app/composables/useProjects";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { finishQuestion, wholeSpan } from "#core/shared/projects/phases";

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
const { getOne, setStatus, update, remove } = useProjects();

// A helper working projects is a plain member to Directus: they read the thread
// as that, with the internal notes through the project's route (as RequestDetail does).
const access = useCurrentDomainAccess();
const threadAsStaff = computed(
  () => access.isAdminOfCurrentDomain.value || access.isBoardMemberOfCurrentDomain.value || access.isPropertyManagerOfCurrentDomain.value
);

const projectId = computed(() => route.params.id as string);
type ProjectTab = "overview" | "tasks" | "timeline" | "files" | "discussion";
const tab = ref<ProjectTab>("overview");
// Set once a tab is picked, so a background refresh never moves it.
const tabPicked = ref(false);
function pickTab(t: ProjectTab) {
  tab.value = t;
  tabPicked.value = true;
}
/** A step pressed on the overview opens in the Timeline tab, which edits it; null adds one. */
const stepToOpen = ref<{ id: string | null } | null>(null);
function openStep(id: string | null, phaseId?: string) {
  // A phase's step is edited on the phase's own page.
  if (phaseId) return navigateTo(buildOrgPath(`/admin/projects/${phaseId}?step=${id}`));
  stepToOpen.value = { id };
  pickTab("timeline");
}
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

/** Every project opens on its overview, which tells its steps in order; the bell and the inbox open its thread at #comments. */
watch(
  project,
  (p) => {
    if (!p || tabPicked.value) return;
    if (route.hash === "#comments") pickTab("discussion");
    else if (typeof route.query.step === "string") openStep(route.query.step);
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

const teamName = computed(() =>
  typeof project.value?.team === "object" ? project.value?.team?.name : null
);

/** The project this one is a phase of: the way back, and what its totals count in. */
const parent = computed(() => {
  const p = project.value?.parent_project;
  return p && typeof p === "object" ? p : null;
});
const addingPhase = ref(false);
const moveMode = ref<"in" | "into">("in");
const moving = ref(false);
function openMove(mode: "in" | "into") {
  moveMode.value = mode;
  moving.value = true;
}
async function moveOut() {
  const from = parent.value;
  if (!from) return;
  const ok = await confirm({
    title: `Move it out of ${from.title || "the project"}?`,
    body: "It becomes a project of its own, and its costs no longer count in that total. Nothing else changes.",
    confirmLabel: "Move Out",
  });
  if (!ok) return;
  await saving.run("move", async () => {
    try {
      await update(projectId.value, { parent_project: null });
      await refresh();
    } catch {
      // update() said why.
    }
  });
}
function onPhaseAdded() {
  addingPhase.value = false;
  refresh();
}
const more = computed(() => [
  { label: "Edit", icon: "lucide:pencil", onSelect: () => (editing.value = true), testid: "project-edit" },
  ...(parent.value
    ? [{ label: "Move Out", icon: "lucide:corner-left-up", onSelect: moveOut, testid: "project-move-out" }]
    : [
        { label: "Add a Phase", icon: "lucide:layers", onSelect: () => (addingPhase.value = true), testid: "project-add-phase" },
        { label: "Move a Project In", icon: "lucide:corner-right-down", onSelect: () => openMove("in"), testid: "project-move-in" },
        ...(project.value?.children?.length ? [] : [{ label: "Make It a Phase", icon: "lucide:corner-down-right", onSelect: () => openMove("into"), testid: "project-move-into" }]),
      ]),
  { label: "Delete", icon: "lucide:trash-2", danger: true, onSelect: onDelete },
]);

/** When it is due, or when it was done: "Nov 29, 2022 to May 25, 2023". */
const when = computed(() => {
  const p = project.value;
  if (!p) return null;
  const span = wholeSpan(p);
  if (p.status === "completed" && span.end) {
    const end = formatCalendarDay(span.end);
    return span.start ? `${formatCalendarDay(span.start)} to ${end}` : `Finished ${end}`;
  }
  return p.due_date ? `Due ${formatCalendarDay(p.due_date)}` : null;
});

const STATUS_OPTS = ["planning", "active", "on_hold", "completed", "archived"].map((value) => ({
  value,
  label: PROJECT_STATUS_META[value]!.label,
  tone: PROJECT_STATUS_META[value]!.dot,
}));

const saving = useSaving();
/** The dot shows the new status while it saves, and what is on file if it can't. */
const shownStatus = computed(() => saving.choice("status", (project.value?.status as string) || "planning"));
async function changeStatus(value: string) {
  const ask = value === "completed" ? finishQuestion(project.value?.children) : null;
  if (ask && !(await confirm({ ...ask, confirmLabel: "Finish Project" }))) return;
  await saving.run(
    "status",
    async () => {
      try {
        await setStatus(projectId.value, value as any);
        await refresh();
      } catch {
        // setStatus said why.
      }
    },
    { choice: value }
  );
}

/**
 * The confirmation names the whole blast radius, because the old one named
 * only half of it and got that half wrong: it promised the tasks would be
 * removed while the schema was quietly detaching them, and it said nothing
 * about phases, which survive. Both clauses now match what
 * `projects/[id].delete.ts` actually does.
 *
 * The phases line only appears when there are phases — a standing
 * caveat about something this project doesn't have is noise in a dialog whose
 * whole job is to be read.
 */
const deleteWarning = computed(() => {
  const name = project.value?.title ? `"${project.value.title}"` : "this project";
  const kids = project.value?.children?.length || 0;
  const subs = kids
    ? ` Its ${kids === 1 ? "phase is" : `${kids} phases are`} kept, and ${kids === 1 ? "becomes a project of its own" : "become projects of their own"}.`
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
          :back-to="buildOrgPath(parent ? `/admin/projects/${parent.id}` : '/admin/projects')"
          :back-label="parent ? parent.title || 'Project' : 'All projects'"
          :more="more"
        >
          <!-- Its status: a dot before the name, pressed to change it. -->
          <template #lead>
            <AppStatusPicker
              :model-value="shownStatus"
              :options="STATUS_OPTS"
              noun="project"
              :saving="saving.is('status')"
              data-testid="project-status"
              @update:model-value="changeStatus"
            />
          </template>
          <!-- What the project is, on one line under its name: no card of its own. -->
          <template #meta>
            <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm t-text-muted" data-testid="project-facts">
              <!-- No tooltip under a finger, so a phone says the word. -->
              <span class="sm:hidden" data-testid="project-status-word">{{ PROJECT_STATUS_META[shownStatus]?.label }}</span>
              <span v-if="parent" class="inline-flex min-w-0 items-center gap-1" data-testid="project-phase-of">
                <Icon name="lucide:layers" class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Phase of&nbsp;<NuxtLink :to="buildOrgPath(`/admin/projects/${parent.id}`)" class="truncate font-medium t-text underline underline-offset-2">{{ parent.title || "Project" }}</NuxtLink>
              </span>
              <span v-if="when" class="inline-flex items-center gap-1" data-testid="project-when">
                <Icon name="lucide:calendar" class="w-3.5 h-3.5" aria-hidden="true" />
                {{ when }}
              </span>
              <span v-if="teamName" class="inline-flex items-center gap-1">
                <Icon name="lucide:users" class="w-3.5 h-3.5" aria-hidden="true" />{{ teamName }}
              </span>
              <span v-if="project.member_visible" class="inline-flex items-center gap-1" title="Visible to residents">
                <Icon name="lucide:eye" class="w-3.5 h-3.5" aria-hidden="true" />
                <span class="sr-only sm:not-sr-only">Visible to residents</span>
              </span>
            </div>
          </template>
        </AppPageHeader>

        <ProjectsUpdateLine :project="project" />

        <TrackLine :facts="project.track" here="project" />

        <div v-if="project.description || project.idea || project.decision?.id" class="space-y-2">
          <p v-if="project.description" class="t-text-secondary whitespace-pre-line">{{ project.description }}</p>
          <p v-if="project.idea" class="text-sm t-text-secondary" data-testid="project-from-idea">
            <Icon name="lucide:lightbulb" class="w-4 h-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />
            From an idea:
            <NuxtLink :to="buildOrgPath(`/ideas/${project.idea.id}`)" class="t-accent-app underline">{{ project.idea.title }}</NuxtLink>
          </p>
          <div v-if="project.decision?.id" class="space-y-1" data-testid="project-from-decision">
            <p class="text-sm t-text-secondary">
              <Icon name="lucide:vote" class="w-4 h-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />
              From a community vote:
              <NuxtLink :to="buildOrgPath(`/polls/${project.decision.id}`)" class="t-accent-app underline">{{ project.decision.title }}</NuxtLink>
            </p>
            <DecisionsApprovalReference v-if="!hasTrack(project.track)" :poll-id="project.decision.id" />
          </div>
        </div>

        <!-- Edit: a sheet at every width (2.2) -->
        <AppBottomSheet v-model:open="editing" :title="parent ? 'Edit phase' : 'Edit project'" size="lg">
          <ProjectsProjectForm :project="project" @saved="onEdited" @cancel="editing = false" />
        </AppBottomSheet>
        <AppBottomSheet v-model:open="addingPhase" title="New phase" size="lg">
          <ProjectsProjectForm :parent-project="project" @saved="onPhaseAdded" @cancel="addingPhase = false" />
        </AppBottomSheet>
        <ProjectsMovePhaseSheet v-model:open="moving" :mode="moveMode" :project="project" @moved="refresh" />

        <!-- Tabs -->
        <AppTabLine
          :model-value="tab"
          :items="TABS.map((t) => ({ value: t.key, label: t.label }))"
          label="Project sections"
          @update:model-value="(v: string) => pickTab(v as ProjectTab)"
        />

        <!-- Overview -->
        <ProjectsProjectOverview
          v-if="tab === 'overview' && selectedOrgId"
          :project="project"
          :org-id="selectedOrgId"
          :link-vendors="access.isAdminOfCurrentDomain.value"
          :can-connect="access.isAdminOfCurrentDomain.value || access.isBoardMemberOfCurrentDomain.value"
          :reads-books="access.isAdminOfCurrentDomain.value || access.isBoardMemberOfCurrentDomain.value"
          @changed="refresh"
          @open-step="openStep"
          @files="pickTab('files')"
          @add-phase="addingPhase = true"
          @move-in="openMove('in')"
        />

        <!-- Tasks -->
        <div v-else-if="tab === 'tasks'" :class="phone ? '' : 'ios-card p-4'">
          <ProjectsTaskList :project="projectId" />
        </div>

        <!-- Timeline: the steps as a list, with the chart beside it at the desk -->
        <ProjectsProjectTimeline v-else-if="tab === 'timeline'" :project-id="projectId" :project-status="project.status" :files="project.files" :asked-step="stepToOpen" :can-write="true" :reminders-ready="project.reminders_ready" :shown="!!project.member_visible" :compact="phone" @opened="stepToOpen = null" @changed="refresh" />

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

        <!-- A phone has the assistant's mark beside the title: one door, not two. -->
        <AiEntityCard v-if="!phone" entity-type="project" :label="project.title" />
      </template>

      <p v-else class="t-text-muted py-16 text-center">Project not found.</p>
    </PageContainer>
  </div>
</template>
