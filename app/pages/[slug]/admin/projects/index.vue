<script setup lang="ts">
import type { ProjectRow } from "#core/app/composables/useProjects";
import { useProjects, PROJECT_STATUS_META } from "#core/app/composables/useProjects";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { isProjectOverdue } from "#core/shared/home/team-queue";
import { projectTone } from "#core/shared/projects/resident-view";
import { viewerDay } from "#core/shared/projects/steps";
import { longFinished } from "#core/shared/projects/lanes";
import { phaseWords } from "#core/shared/projects/phases";
import { usePaperWizardAccess } from "~/components/projects/paper-wizard-access";
import { listOpensOnTimeline } from "#core/shared/projects/timeline";

// nav-gate: admins, and a manager with the Projects area (the server's
// project-access.ts admits the same people).
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});

const { buildOrgPath, navigateToOrg } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { list } = useProjects();

const view = ref<"board" | "list" | "timeline">("board");
// Set once the person picks a view themselves, so a refresh never overrides it.
const viewPicked = ref(false);
const statusFilter = ref<string>("active-set");
const VIEWS = [
  { value: "board", label: "Board", icon: "lucide:columns-3" },
  { value: "list", label: "List", icon: "lucide:list" },
  { value: "timeline", label: "Timeline", icon: "lucide:gantt-chart" },
];
const showNew = ref(false);
/** A contract or proposal becomes a project (docs/plan-contract-to-project.md). */
const paperAccess = usePaperWizardAccess();
const paperOpen = ref(false);
const addPaper = { label: "Add a Contract or Proposal", icon: "lucide:file-plus", onSelect: () => (paperOpen.value = true), testid: "paper-add" };
const mayAddPaper = computed(() => paperAccess.may.value);
// Phones (docs/plan-ux-rollout.md W11.2): projects as grouped rows; the board
// (drag between columns) and the timeline stay at the desk.
const phone = usePhoneLayout();
const today = viewerDay();
const statusWord = (p: ProjectRow) => PROJECT_STATUS_META[(p.status as string) || "planning"]?.label ?? "Planning";
const rowMeta = (p: ProjectRow) =>
  [
    statusWord(p),
    phaseWords(p.children),
    p.due_date ? `Due ${formatCalendarDay(p.due_date, { month: "short", day: "numeric" })}` : null,
    isProjectOverdue(p, today) ? "Overdue" : null,
  ]
    .filter(Boolean)
    .join(" · ");
// "+ New → New Project" and Spotlight land here with ?new=project.
useCreateIntent("project", () => {
  showNew.value = true;
});

const { data: projects, status, refresh } = await useAsyncData(
  `admin-projects-${selectedOrgId.value}`,
  () => list({ parent: "none" }),
  { watch: [selectedOrgId], server: false, default: () => [] as ProjectRow[] }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

/**
 * Land on the timeline when there is a timeline to land on. Two scheduled
 * projects is the bar — one bar on a date axis says less than a board column
 * does, and a community that never fills in dates should keep the board.
 * Archived projects don't count towards it; an archive full of finished work
 * shouldn't decide where today's work opens.
 */
watch(
  projects,
  (rows) => {
    if (viewPicked.value) return;
    view.value = listOpensOnTimeline((rows ?? []).filter((p) => !longFinished(p, p.completion_date, today)) as any) ? "timeline" : "board";
  },
  { immediate: true }
);

const filtered = computed(() => {
  const rows = projects.value || [];
  if (statusFilter.value === "all") return rows;
  if (statusFilter.value === "archived") return rows.filter((p) => p.status === "archived");
  // active-set = everything except archived
  return rows.filter((p) => p.status !== "archived");
});

function openProject(project: ProjectRow) {
  navigateToOrg(`/admin/projects/${project.id}`);
}

function onSaved(project: ProjectRow) {
  showNew.value = false;
  refresh();
  navigateToOrg(`/admin/projects/${project.id}`);
}

// Accent the projects section indigo (earnest-ui --app-accent system).
useHead({ bodyAttrs: { class: "" } });
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Projects"
        :primary="{ label: 'New project', icon: 'lucide:plus', onSelect: () => (showNew = true) }"
      >
        <template v-if="mayAddPaper" #actions>
          <AppButton type="button" variant="outline" :data-testid="addPaper.testid" @click="addPaper.onSelect()"><Icon :name="addPaper.icon" class="size-4" />{{ addPaper.label }}</AppButton>
        </template>
      </AppPageHeader>

      <!-- New project: a sheet at every width (2.2) -->
      <AppBottomSheet v-model:open="showNew" title="New project" size="lg">
        <ProjectsProjectForm @saved="onSaved" @cancel="showNew = false" />
      </AppBottomSheet>

      <ProjectsPaperWizard v-if="mayAddPaper && selectedOrgId" v-model:open="paperOpen" :org-id="selectedOrgId" :access="paperAccess" @made="refresh()" />

      <!-- View switch + filters -->
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <AppTabLine
          v-if="!phone"
          :model-value="view"
          :items="VIEWS"
          label="Show projects as"
          @update:model-value="(v: string) => { view = v as 'board' | 'list' | 'timeline'; viewPicked = true; }"
        />

        <Select v-if="phone || view !== 'timeline'" v-model="statusFilter">
          <AppSelectTrigger class="w-36" aria-label="Which projects">
            <SelectValue />
          </AppSelectTrigger>
          <AppSelectContent>
            <SelectItem value="active-set">Active</SelectItem>
            <SelectItem value="all">All</SelectItem>
            <SelectItem value="archived">Archived</SelectItem>
          </AppSelectContent>
        </Select>
      </div>

      <!-- Org-wide timeline fetches all projects itself -->
      <ProjectsOrgTimeline v-if="!phone && view === 'timeline'" @open="navigateToOrg(`/admin/projects/${$event}`)" />

      <div v-else-if="pending" class="py-24 flex justify-center"><div class="spinner-ios" /></div>

      <template v-else>
        <!-- First run = no projects at all; an empty Active/Archived view is not. -->
        <div v-if="!projects?.length" class="ios-card">
          <AppEmptyState
            icon="lucide:kanban-square"
            title="Track your community's projects"
            description="Create your first project to start tracking work."
            :steps="[
              'Create a project for each piece of work',
              'Break it into tasks and set dates',
              'Move it across the board as it progresses',
            ]"
            size="sm"
          >
            <template #actions>
              <AppButton @click="showNew = true">
                <Icon name="lucide:plus" />
                New Project
              </AppButton>
              <AppButton v-if="mayAddPaper" variant="outline" @click="addPaper.onSelect()">{{ addPaper.label }}</AppButton>
            </template>
          </AppEmptyState>
        </div>

        <div v-else-if="!filtered.length" class="ios-card">
          <AppEmptyState
            variant="search"
            title="No projects in this view"
            description="Try a different status filter."
            size="sm"
          />
        </div>

        <!-- Phone: grouped rows, each opens the project page -->
        <AppGroupedList v-else-if="phone" as="ul" data-testid="project-rows">
          <li v-for="p in filtered" :key="p.id">
            <AppGroupedRow
              :to="buildOrgPath(`/admin/projects/${p.id}`)"
              :title="p.title || 'Project'"
              :meta="rowMeta(p)"
              :status="projectTone(p, today)"
              :status-label="statusWord(p)"
              data-testid="project-row"
            />
          </li>
        </AppGroupedList>

        <ProjectsProjectBoard
          v-else-if="view === 'board'"
          :projects="filtered"
          @open="openProject"
          @changed="refresh"
        />

        <div v-else class="ios-card divide-y divide-[var(--theme-border-light)]">
          <!-- allow-raw-button: a whole list row that opens the project -->
          <button
            v-for="p in filtered"
            :key="p.id"
            class="w-full text-left px-4 py-3 hover:t-bg-subtle transition-colors flex items-center gap-3"
            @click="openProject(p)"
          >
            <span
              class="project-dot size-3.5 rounded-full shrink-0"
              :data-tone="PROJECT_STATUS_META[(p.status as string) || 'planning']?.dot"
              aria-hidden="true"
            />
            <div class="flex-1 min-w-0">
              <p class="font-medium t-text truncate">{{ p.title }}</p>
              <p class="text-xs t-text-muted">{{ [statusWord(p), phaseWords(p.children)].filter(Boolean).join(" · ") }}</p>
            </div>
            <Icon name="lucide:chevron-right" class="w-4 h-4 t-text-muted shrink-0" />
          </button>
        </div>
      </template>
    </PageContainer>
  </div>
</template>

<style scoped>
/* The status colour, as on the timeline and beside a project's title. */
.project-dot {
  background: var(--theme-text-muted);
}
.project-dot[data-tone="good"] {
  background: var(--success);
}
.project-dot[data-tone="warn"] {
  background: var(--warning);
}
.project-dot[data-tone="info"] {
  background: var(--info);
}
.project-dot[data-tone="violet"] {
  background: var(--tint-violet-ink);
}
</style>
