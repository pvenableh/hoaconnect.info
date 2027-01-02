<script setup lang="ts">
// A project, the residents' view (docs/plan-ux-rollout.md W4.2): the record
// shape. The title in the header with the way back, the description, the
// fields as grouped rows (status, target completion, the idea it came from),
// then the timeline as one grouped list: three steps around where the project
// stands, and "Show all" for the rest, then the project's one comment thread
// (docs/comment-rules.md): a member reads and posts on a project shown to
// members. The fields are read-only.
//
// The bell and the inbox open a project's thread here for everyone
// (notificationTargetPath). Whoever works projects is sent on to the staff page,
// which has the same thread with internal notes.
import { useProjects } from "#core/app/composables/useProjects";
import { hasTrack } from "#core/shared/track/stage";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { isProjectOverdue } from "#core/shared/home/team-queue";
import { useProjectEvents, EVENT_TYPE_META } from "#core/app/composables/useProjectEvents";
import type { ProjectEventRow } from "#core/app/composables/useProjectEvents";
import { projectMeta, projectStatusLabel, projectStatusText, projectTone, timelineWindow } from "#core/shared/projects/resident-view";
import { livePhases } from "#core/shared/projects/phases";
import { usePaperWizardAccess } from "~/components/projects/paper-wizard-access";
import { projectSteps, viewerDay, type Step } from "#core/shared/projects/steps";

// project-staff sends whoever works projects to the staff page, before this one loads.
definePageMeta({ layout: "auth", middleware: ["project-staff"] });

const route = useRoute();
const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();

const { getOne } = useProjects();
const { list: listEvents } = useProjectEvents();

const projectId = computed(() => route.params.id as string);

const { data: project, status, refresh } = await useAsyncData(
  `member-project-${projectId.value}`,
  () => getOne(projectId.value),
  { watch: [projectId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
// A refresh keeps the page as it is: the paper wizard may be open on it.
const pending = computed(() => String(project.value?.id) !== projectId.value && (status.value === "idle" || status.value === "pending"));

const { data: events, refresh: refreshEvents } = await useAsyncData(
  `member-project-events-${projectId.value}`,
  () => listEvents(projectId.value).catch(() => [] as ProjectEventRow[]),
  { watch: [projectId], server: false, default: () => [] as ProjectEventRow[] }
);

// A due date is a calendar day, shown as written (core/shared/calendar-day.ts).
const fmt = (s: string | null | undefined) => (s ? formatCalendarDay(s) : null);
// Overdue by the same rule as the team's Home row ("1 overdue project").
const today = viewerDay();

/** The project this is a phase of, and its own phases: the server leaves out any that residents may not see. */
const parent = computed(() => (project.value?.parent_project && typeof project.value.parent_project === "object" ? project.value.parent_project : null));
const phases = computed(() => livePhases(project.value?.children));

const papers = usePaperWizardAccess();
const teamId = computed(() => (typeof project.value?.team === "string" ? project.value.team : (project.value?.team?.id ?? null)));
const refreshAll = () => Promise.all([refresh(), refreshEvents()]);

const showAll = ref(false);
// The steps as the staff timeline reads them, so "late" and "in progress" mean the same to everyone.
const steps = computed(() => projectSteps(events.value ?? [], today, project.value?.status).map((s) => ({ ...s, status: s.event.status })));
const timeline = computed(() => timelineWindow(steps.value));
const shownSteps = computed(() => (showAll.value ? steps.value : timeline.value.shown));
const stepTone = (s: Step) => (s.state === "done" ? "status-dot--ok" : s.state === "late" ? "status-dot--bad" : undefined);

/** One meta line per step, where it stands first: "In progress · Dec 17 – 28", "Next · Meeting · Dec 29 · Pending approval". */
function stepMeta(s: Step<ProjectEventRow>): string {
  const ev = s.event;
  const parts: string[] = s.stateLabel ? [s.stateLabel] : [];
  const type = (ev.type as string) || "phase";
  // Most steps are phases, which says nothing to a resident.
  if (type !== "phase" && EVENT_TYPE_META[type]) parts.push(EVENT_TYPE_META[type]!.label);
  if (s.dates) parts.push(s.dates);
  if (ev.is_milestone && ev.type !== "milestone") parts.push("Milestone");
  if (ev.approval === "approved") parts.push("Approved");
  else if (ev.approval === "needs_approval") parts.push("Pending approval");
  return parts.join(" · ");
}
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :title="project?.title || 'Project'"
        :back-to="buildOrgPath(parent ? `/projects/${parent.id}` : '/projects')"
        :back-label="parent ? parent.title || 'Project' : 'All projects'"
      />

      <div v-if="pending" class="py-24 flex justify-center"><div class="spinner-ios" /></div>

      <template v-else-if="project">
        <ProjectsUpdateLine :project="project" />

        <TrackLine :facts="project.track" here="project" />

        <p v-if="project.description" class="type-body whitespace-pre-line px-1" data-testid="project-description">{{ project.description }}</p>

        <AppGroupedList as="dl" data-testid="project-fields">
          <AppGroupedField label="Status">
            <span class="inline-flex items-center gap-2">
              <span class="status-dot" :class="`status-dot--${projectTone(project, today)}`" role="img" :aria-label="projectStatusLabel(project, today)" />
              {{ projectStatusText(project) }}
            </span>
          </AppGroupedField>
          <AppGroupedField v-if="parent" label="Phase of" data-testid="project-phase-of">
            <NuxtLink :to="buildOrgPath(`/projects/${parent.id}`)" class="t-accent-app underline">{{ parent.title || "Project" }}</NuxtLink>
          </AppGroupedField>
          <AppGroupedField v-if="fmt(project.due_date)" label="Target completion" data-testid="project-target">
            {{ fmt(project.due_date) }}<span v-if="isProjectOverdue(project, today)" class="font-medium text-destructive"> · Overdue</span>
          </AppGroupedField>
          <AppGroupedField v-if="project.idea" label="From an idea" data-testid="project-from-idea">
            <NuxtLink :to="buildOrgPath(`/ideas/${project.idea.id}`)" class="t-accent-app underline">{{ project.idea.title }}</NuxtLink>
          </AppGroupedField>
          <AppGroupedField v-if="project.decision?.id" label="From a community vote" data-testid="project-from-decision">
            <NuxtLink :to="buildOrgPath(`/polls/${project.decision.id}`)" class="t-accent-app underline">{{ project.decision.title }}</NuxtLink>
            <DecisionsApprovalReference v-if="!hasTrack(project.track)" :poll-id="project.decision.id" class="mt-1" />
          </AppGroupedField>
        </AppGroupedList>

        <ProjectsHomeCosts v-if="selectedOrgId" :project-id="String(project.id)" :org-id="selectedOrgId" />

        <!-- Board seats and team leads work the papers here: the staff page is closed to them. -->
        <ProjectsProjectPapers v-if="selectedOrgId && papers.mayOn(teamId)" :project="project" :org-id="selectedOrgId" @changed="refreshAll" />

        <section v-if="phases.length" class="space-y-2" aria-labelledby="project-phases" data-testid="project-phases">
          <h2 id="project-phases" class="type-meta px-4">Phases</h2>
          <AppGroupedList as="ul">
            <li v-for="p in phases" :key="p.id" data-record-row>
              <AppGroupedRow
                :title="p.title || 'Untitled phase'"
                :meta="[projectStatusText(p), projectMeta(p, today)].filter(Boolean).join(' · ')"
                :to="buildOrgPath(`/projects/${p.id}`)"
                :status="projectTone(p, today)"
                :status-label="projectStatusLabel(p, today)"
              />
            </li>
          </AppGroupedList>
        </section>

        <!-- Milestone timeline (read-only) -->
        <section v-if="steps.length" class="space-y-2" aria-labelledby="project-timeline" data-testid="project-timeline">
          <h2 id="project-timeline" class="type-meta px-4">Timeline</h2>
          <AppGroupedList as="ol">
            <li
              v-for="s in shownSteps"
              :key="s.id"
              class="flex items-center gap-3 px-4 py-3"
              data-record-row
              data-testid="project-event"
            >
              <span
                class="status-dot"
                :class="stepTone(s)"
                role="img"
                :aria-label="s.stateLabel || 'Not started'"
              />
              <span class="min-w-0 flex-1">
                <span class="type-card block">{{ s.title }}</span>
                <span class="type-meta block">{{ stepMeta(s) }}</span>
              </span>
            </li>
          </AppGroupedList>
          <div v-if="timeline.hidden" class="px-1">
            <AppButton variant="ghost" size="sm" data-testid="project-timeline-toggle" @click="showAll = !showAll">
              {{ showAll ? "Show less" : `Show all ${steps.length} steps` }}
            </AppButton>
          </div>
        </section>

        <section v-if="selectedOrgId" class="ios-card p-4 sm:p-6" data-testid="project-thread">
          <CommentsCommentThread
            target-collection="hoa_projects"
            :target-id="String(project.id)"
            :organization-id="selectedOrgId"
            :is-member="true"
            title="Discussion"
            pin-composer
          />
        </section>
      </template>

      <p v-else class="t-text-muted py-16 text-center">Project not found.</p>
    </PageContainer>
  </div>
</template>
