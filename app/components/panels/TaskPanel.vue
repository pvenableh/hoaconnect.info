<!--
  TaskPanel — slide-over detail/edit for a single task (?slide=task:id).
  Loads the task, lets the viewer flip status/priority/schedule and edit the
  title; nested subtasks are managed in the parent project's Tasks tab.
-->
<script setup lang="ts">
import type { FlipFromPayload } from "#core/app/composables/useFlipFromRow";
import type { TaskRow } from "#core/app/composables/useTasks";
import { useTasks, TASK_PRIORITY_META, TASK_STATUS_COLUMNS, SCHEDULE_BUCKETS } from "#core/app/composables/useTasks";

import type { RecordVerb, StatusOption } from "~/components/App/header-types";

const props = defineProps<{ id: string; mode?: string; flipFrom?: FlipFromPayload | null }>();
const emit = defineEmits<{ (e: "close"): void }>();

const { list, update, remove } = useTasks();

// The list endpoint is the cheapest typed fetch; filter to this id client-side.
const task = ref<TaskRow | null>(null);
const loading = ref(true);

async function load() {
  loading.value = true;
  try {
    // assignee=me scope is too narrow; fetch by a parent we don't know — so
    // hit the project list when we can. Fallback: the row is passed via FLIP.
    // A member without project access may only list their own tasks.
    const rows = await list({}).catch(() => list({ assignee: "me" }));
    task.value = rows.find((t) => t.id === props.id) || null;
  } catch {
    task.value = null;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const { nameOf } = useMemberNames();
const who = computed(() =>
  (task.value?.assigned_to ?? [])
    .map((a) => (typeof a.directus_users_id === "object" ? nameOf(a.directus_users_id, "") : ""))
    .filter(Boolean)
    .join(", ")
);

const done = computed(() => task.value?.status === "completed");

// The dot by the title: the board's three columns ("approved" sits in To Do).
const TONES: Record<string, StatusOption["tone"]> = { new: "neutral", in_progress: "info", completed: "good" };
const STATUS_OPTIONS: StatusOption[] = TASK_STATUS_COLUMNS.map((c) => ({ value: c.key, label: c.label, tone: TONES[c.key] ?? "neutral" }));
const shownStatus = computed(() => STATUS_OPTIONS.find((o) => o.value === task.value?.status) ?? STATUS_OPTIONS[0]!);

async function setField(patch: Partial<TaskRow>) {
  const t = task.value as Record<string, any> | null;
  if (!t) return;
  const before = Object.fromEntries(Object.keys(patch).map((k) => [k, t[k]]));
  Object.assign(t, patch);
  try {
    await update(props.id, patch as any);
  } catch {
    // update() said why. Put back what was not saved, unless it was changed again since.
    for (const [k, v] of Object.entries(patch)) if (t[k] === v) t[k] = before[k];
  }
}
// Send the status shown: toggleComplete after the flip wrote the opposite.
const onToggle = () => setField({ status: done.value ? "in_progress" : "completed" });

const verb = computed<RecordVerb | null>(() =>
  task.value
    ? { label: done.value ? "Reopen" : "Mark done", icon: done.value ? "lucide:rotate-ccw" : "lucide:check", onSelect: onToggle, testid: "task-done" }
    : null,
);

const deletion = useSaving();
const onDelete = () =>
  deletion.run(async () => {
    try {
      await remove(props.id);
      emit("close");
    } catch {
      /* remove() said why */
    }
  });
</script>

<template>
  <AppSlideOverShell :title="task?.title || 'Task'" subtitle="Task" :verb="verb" :flip-from="flipFrom" @close="$emit('close')">
    <div v-if="loading" class="py-16 flex justify-center"><div class="spinner-ios" /></div>

    <div v-else-if="task" class="space-y-5">
      <div class="flex items-start gap-2">
        <AppStatusPicker
          :model-value="shownStatus.value"
          :options="STATUS_OPTIONS"
          noun="task"
          data-testid="task-status"
          @update:model-value="(v: string) => setField({ status: v })"
        />
        <span class="min-w-0 flex-1 text-lg font-medium t-text" :class="done ? 'line-through t-text-muted' : ''">{{ task.title }}</span>
        <!-- Colour is never the only sign. -->
        <span class="shrink-0 pt-1 type-meta t-text-secondary" data-testid="task-status-word">{{ shownStatus.label }}</span>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-xs uppercase tracking-wide t-text-tertiary mb-1">Priority</label>
          <select
            :value="task.priority || 'medium'"
            class="t-input w-full rounded-lg px-2.5 py-1.5 text-sm"
            @change="setField({ priority: ($event.target as HTMLSelectElement).value as any })"
          >
            <option v-for="(m, k) in TASK_PRIORITY_META" :key="k" :value="k">{{ m.label }}</option>
          </select>
        </div>
        <div>
          <label class="block text-xs uppercase tracking-wide t-text-tertiary mb-1">Schedule</label>
          <select
            :value="task.schedule || 'unscheduled'"
            class="t-input w-full rounded-lg px-2.5 py-1.5 text-sm"
            @change="setField({ schedule: ($event.target as HTMLSelectElement).value as any })"
          >
            <option v-for="b in SCHEDULE_BUCKETS" :key="b.key" :value="b.key">{{ b.label }}</option>
          </select>
        </div>
      </div>

      <div>
        <label class="block text-xs uppercase tracking-wide t-text-tertiary mb-1">Due date</label>
        <DateInput
          :model-value="task.due_date || ''"
          class="w-full"
          @update:model-value="(v: string) => setField({ due_date: v || null })"
        />
      </div>

      <p v-if="who" class="text-sm t-text-muted" data-testid="task-who">Assigned to <span class="t-text">{{ who }}</span></p>

      <div v-if="typeof task.project === 'object' && task.project" class="text-sm t-text-muted">
        Part of <span class="t-text-accent">{{ task.project.title }}</span>
      </div>
    </div>

    <p v-else class="t-text-muted py-16 text-center">Task not found.</p>

    <template v-if="task" #footer>
      <div class="flex justify-end">
        <AppButton variant="outline" size="sm" class="rounded-full text-red-600" :saving="deletion.is()" saving-label="Deleting…" @click="onDelete">
          <Icon name="lucide:trash-2" class="w-4 h-4 mr-1.5" />Delete task
        </AppButton>
      </div>
    </template>
  </AppSlideOverShell>
</template>
