<script setup lang="ts">
/**
 * HomeTaskRow — one of my tasks: a round check to mark it done (or not done
 * again), its title and due line; the title opens the task over the page.
 * Home's "Needs you" and the Tasks page draw the same row.
 */
import { taskDone, taskDueLabel, type HomeTask } from "#core/shared/home/board-team-home";

const props = defineProps<{ task: HomeTask }>();
const emit = defineEmits<{ changed: [id: string] }>();
const { buildOrgPath } = useOrgNavigation();
const { toggleComplete } = useTasks();
const taskPanel = useAppSlideOver("task");
const busy = ref(false);
const done = computed(() => taskDone(props.task));

const check = async () => {
  busy.value = true;
  try {
    await toggleComplete(props.task as any);
    emit("changed", props.task.id);
  } finally {
    busy.value = false;
  }
};
const today = new Date().toISOString().slice(0, 10);
const doneOn = (d?: string | null) =>
  d ? `Done ${new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "Done";
const due = computed(() => (done.value ? doneOn(props.task.date_completed) : taskDueLabel(props.task.due_date, today)));
</script>

<template>
  <li class="flex items-center gap-3 px-4 py-3" data-testid="home-task-row">
    <!-- allow-raw-button: a round check-off circle, not a labelled action -->
    <button
      type="button"
      class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border t-border"
      :class="done ? 'bg-primary border-primary text-primary-foreground' : ''"
      :disabled="busy"
      :aria-label="done ? `Mark ${task.title} not done` : `Mark ${task.title} done`"
      @click="check"
    >
      <Icon v-if="done" name="lucide:check" class="h-3 w-3" />
    </button>
    <NuxtLink :to="buildOrgPath('/projects')" class="min-w-0 flex-1" @click.prevent="taskPanel.open(task.id)">
      <span class="block truncate text-sm font-medium" :class="done ? 't-text-muted line-through' : 't-text'">{{ task.title }}</span>
      <span class="block truncate text-sm t-text-muted">{{ due }}</span>
    </NuxtLink>
  </li>
</template>
