<script setup lang="ts">
/**
 * HomeTeamNeeds — band 1 for a team or committee member: the tasks assigned to
 * them, soonest first. Check one off in place; the Tasks page lists them all.
 */
import { myOpenTasks, type HomeTask } from "#core/shared/home/board-team-home";

// `loading`: until the first read answers, the empty line would be a false "nothing waiting".
const props = defineProps<{ tasks: HomeTask[]; loading?: boolean }>();
const emit = defineEmits<{ done: [id: string] }>();
const { buildOrgPath } = useOrgNavigation();
const open = computed(() => myOpenTasks(props.tasks).slice(0, 8));
</script>

<template>
  <div class="space-y-3" data-testid="home-team-tasks">
    <div class="flex items-baseline justify-between gap-3">
      <h2 class="t-eyebrow">Needs you</h2>
      <NuxtLink :to="buildOrgPath('/tasks')" class="text-sm font-medium t-text-secondary hover:underline" data-testid="home-tasks-all">See all tasks</NuxtLink>
    </div>
    <AppCard class="overflow-hidden py-0">
      <ul class="divide-y">
        <HomeTaskRow v-for="t in open" :key="t.id" :task="t" @changed="(id) => emit('done', id)" />
        <li v-if="loading && !open.length" class="px-4 py-3 text-sm t-text-muted">Loading…</li>
        <li v-else-if="!open.length" class="px-4 py-3 text-sm t-text-muted">No tasks are waiting on you.</li>
      </ul>
    </AppCard>
  </div>
</template>
