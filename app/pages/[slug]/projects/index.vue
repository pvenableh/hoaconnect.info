<script setup lang="ts">
import type { ProjectRow } from "#core/app/composables/useProjects";
import { useProjects, PROJECT_STATUS_META } from "#core/app/composables/useProjects";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { isProjectOverdue } from "#core/shared/home/team-queue";

definePageMeta({ layout: "auth" });

const { buildOrgPath, navigateToOrg } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { list } = useProjects();

// Server scopes members to member_visible projects automatically.
const { data: projects, status } = await useAsyncData(
  `member-projects-${selectedOrgId.value}`,
  () => list({ parent: "none" }),
  { watch: [selectedOrgId], server: false, default: () => [] as ProjectRow[] }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

// A due date is a calendar day, shown as written (core/shared/calendar-day.ts).
const fmt = (s: string | null | undefined) => (s ? formatCalendarDay(s) : null);
// Overdue by the same rule as the team's Home row ("1 overdue project").
const today = new Date().toISOString().slice(0, 10);
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Projects" description="Capital improvements and initiatives underway in our community." />

      <div v-if="pending" class="py-24 flex justify-center"><div class="spinner-ios" /></div>

      <template v-else>
        <AppEmptyState
          v-if="!projects.length"
          icon="lucide:kanban-square"
          title="No projects yet"
          description="Capital improvements and other work the board shares appear here."
        />

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            v-for="p in projects"
            :key="p.id"
            class="stagger-item ios-card p-5 text-left hover:shadow-lg transition-shadow"
            @click="navigateToOrg(`/projects/${p.id}`)"
          >
            <div class="flex items-center gap-2 mb-1">
              <span class="w-2.5 h-2.5 rounded-full" :style="{ backgroundColor: p.color || 'var(--theme-accent-primary)' }" />
              <span class="text-[10px] uppercase font-semibold tracking-wide t-text-accent">
                {{ PROJECT_STATUS_META[(p.status as string) || 'planning']?.label }}
              </span>
            </div>
            <h2 class="font-semibold t-text">{{ p.title }}</h2>
            <p v-if="p.description" class="text-sm t-text-muted mt-1 line-clamp-2" v-html="p.description" />
            <p v-if="fmt(p.due_date)" class="text-xs t-text-muted mt-2 inline-flex items-center gap-1" data-testid="project-target">
              <Icon name="lucide:calendar" class="w-3.5 h-3.5" />Target {{ fmt(p.due_date) }}
              <span v-if="isProjectOverdue(p, today)" class="font-medium text-destructive">· Overdue</span>
            </p>
          </button>
        </div>
      </template>
    </PageContainer>
  </div>
</template>
