<script setup lang="ts">
// Projects, the residents' view (docs/plan-ux-rollout.md W4.2): one grouped
// list per status (Active first), each row the project with a status dot, its
// target date and "Overdue" on the meta line, the whole row the link into the
// record. The same list at every width.
import type { ProjectRow } from "#core/app/composables/useProjects";
import { useProjects } from "#core/app/composables/useProjects";
import type { Fact } from "~/components/App/header-types";
import { usePaperWizardAccess } from "~/components/projects/paper-wizard-access";
import { phaseWords } from "#core/shared/projects/phases";
import { projectGroups, projectMeta, projectStatusLabel, projectTone } from "#core/shared/projects/resident-view";

definePageMeta({ layout: "auth" });

const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { list } = useProjects();

// Server scopes members to member_visible projects automatically.
const { data: projects, status, refresh } = await useAsyncData(
  `member-projects-${selectedOrgId.value}`,
  () => list({ parent: "none" }),
  { watch: [selectedOrgId], server: false, default: () => [] as ProjectRow[] }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

// Overdue by the same rule as the team's Home row ("1 overdue project").
const today = new Date().toISOString().slice(0, 10);
/** Board seats and team leads start a project from a contract or proposal here: the staff page is closed to them. */
const paperAccess = usePaperWizardAccess();
const paperOpen = ref(false);
const addPaper = computed(() =>
  paperAccess.may.value ? { label: "Add a Contract or Proposal", icon: "lucide:file-plus", onSelect: () => (paperOpen.value = true), testid: "paper-add" } : undefined
);
const groups = computed(() => projectGroups(projects.value ?? []));

const facts = computed<Fact[]>(() => {
  const rows = projects.value ?? [];
  if (!rows.length) return [];
  const active = rows.filter((p) => p.status === "active").length;
  const overdue = rows.filter((p) => projectTone(p, today) === "bad").length;
  const out: Fact[] = [{ value: rows.length, noun: rows.length === 1 ? "project" : "projects" }];
  if (active) out.push({ value: active, noun: "active" });
  if (overdue) out.push({ value: overdue, noun: "overdue", tone: "bad" });
  return out;
});
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Projects"
        description="Capital improvements and initiatives underway in our community."
        :facts="facts"
        :primary="addPaper"
      />

      <ProjectsPaperWizard v-if="addPaper && selectedOrgId" v-model:open="paperOpen" :org-id="selectedOrgId" :access="paperAccess" @made="refresh()" />

      <div v-if="pending" class="py-24 flex justify-center"><div class="spinner-ios" /></div>

      <template v-else>
        <AppEmptyState
          v-if="!projects.length"
          icon="lucide:kanban-square"
          title="No projects yet"
          description="Capital improvements and other work the board shares appear here."
        />

        <div v-else class="space-y-5" data-testid="projects-list">
          <section
            v-for="g in groups"
            :key="g.status"
            class="space-y-2"
            :aria-labelledby="`projects-${g.status}`"
            data-testid="projects-group"
          >
            <h2 :id="`projects-${g.status}`" class="type-meta px-4">{{ g.label }}</h2>
            <AppGroupedList as="ul">
              <li v-for="p in g.projects" :key="p.id" data-record-row>
                <AppGroupedRow
                  :title="p.title || 'Untitled project'"
                  :meta="[phaseWords(p.children), projectMeta(p, today)].filter(Boolean).join(' · ') || undefined"
                  :to="buildOrgPath(`/projects/${p.id}`)"
                  :status="projectTone(p, today)"
                  :status-label="projectStatusLabel(p, today)"
                  data-testid="project-row"
                />
              </li>
            </AppGroupedList>
          </section>
        </div>
      </template>
    </PageContainer>
  </div>
</template>
