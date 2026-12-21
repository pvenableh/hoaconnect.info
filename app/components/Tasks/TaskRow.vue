<!--
  TasksTaskRow — one of my tasks on the Tasks page (docs/plan-ux-rollout.md W3.2;
  replaces HomeTaskRow). A round check marks it done or not done again; the
  title opens the task over the page. On phones a swipe right does the same as
  the check (section 2.3: task done), and the row's ⋯ carries it at every width.
  The verb is instant with Undo: the page's useTaskQuickDone holds the write for
  the Undo window, so this row only says what was asked (`toggle`).
-->
<script setup lang="ts">
import type { SwipeAction } from "#core/app/composables/useSwipeRow";
import { taskDueLabel, type HomeTask } from "#core/shared/home/board-team-home";

const props = defineProps<{
  task: HomeTask;
  done: boolean;
  /** A subtask's depth in a project's task tree (W11.2): indents the row. */
  depth?: number;
  /** Who has it, where the list is not one person's own (a project's tasks). */
  who?: string;
}>();
const emit = defineEmits<{ toggle: [] }>();
const { buildOrgPath } = useOrgNavigation();
const taskPanel = useAppSlideOver("task");

const title = computed(() => props.task.title || "Task");
const today = new Date().toISOString().slice(0, 10);
const doneOn = (d?: string | null) =>
  d ? `Done ${new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "Done";
const due = computed(() => (props.done ? doneOn(props.task.date_completed) : taskDueLabel(props.task.due_date, today)));

const leading = computed<SwipeAction[]>(() => [
  props.done
    ? { label: "Not done", icon: "lucide:rotate-ccw", tone: "neutral", run: () => emit("toggle") }
    : { label: "Done", icon: "lucide:check", tone: "accent", run: () => emit("toggle") },
]);
</script>

<template>
  <AppSwipeRow as="li" :label="title" :leading="leading" data-testid="task-row">
    <div class="flex min-h-[3.25rem] items-center gap-1 py-1 pl-1.5 pr-1" :style="depth ? { paddingLeft: `${0.375 + depth * 1.25}rem` } : undefined">
      <!-- allow-raw-button: a round check-off circle, not a labelled action -->
      <button
        type="button"
        class="flex size-11 shrink-0 items-center justify-center rounded-full"
        :aria-label="done ? `Mark ${title} not done` : `Mark ${title} done`"
        :aria-pressed="done"
        data-testid="task-row-check"
        @click="emit('toggle')"
      >
        <span
          class="flex size-5 items-center justify-center rounded-full border t-border"
          :class="done ? 'bg-primary border-primary text-primary-foreground' : ''"
        >
          <Icon v-if="done" name="lucide:check" class="size-3" />
        </span>
      </button>
      <NuxtLink :to="buildOrgPath('/projects')" class="min-w-0 flex-1 py-1" data-testid="task-row-open" @click.prevent="taskPanel.open(task.id)">
        <span class="type-card block truncate" :class="done ? 't-text-muted line-through' : 't-text'">{{ title }}</span>
        <span class="type-meta block truncate">{{ who ? `${due} · ${who}` : due }}</span>
      </NuxtLink>
    </div>
  </AppSwipeRow>
</template>
