<!--
  TaskList — nested task list for a project/event/request with inline add and
  an add-subtask affordance per row. Owns the task data for its scope and
  reconciles after each mutation. Pass exactly one scope id.
-->
<script setup lang="ts">
import type { TaskRow, TaskNode } from "#core/app/composables/useTasks";
import { useTasks } from "#core/app/composables/useTasks";

const props = defineProps<{
  project?: string;
  event?: string;
  request?: string;
  /** read-only members can't add/complete */
  readonly?: boolean;
}>();

const { list, create, update, buildTree } = useTasks();

// Phones (docs/plan-ux-rollout.md W11.2, 2.3): the tasks are swipe rows; a
// swipe right, the check or the row's ⋯ marks one done with a 6 s Undo
// (useTaskQuickDone: the write waits out the window, so Undo writes nothing).
// The desk keeps its rows, the inline subtask add and the immediate check.
const phone = usePhoneLayout();
const orgId = useState<string | null>("selectedOrgId", () => null);
const quick = useTaskQuickDone({ orgId, onCommitted: () => load() });

// Who has each task, by the community's name for them.
const { nameOf } = useMemberNames();
const whoHas = (t: TaskRow) =>
  (t.assigned_to ?? [])
    .map((a) => (typeof a.directus_users_id === "object" ? nameOf(a.directus_users_id, "") : ""))
    .filter(Boolean)
    .join(", ");

const tasks = ref<TaskRow[]>([]);
const loading = ref(true);
const newTitle = ref("");
const addingFor = ref<string | null>(null);
const subTitle = ref("");
const adding = useSaving();
const addingSub = useSaving();
const checking = useSaving({ rows: true });

const scope = computed(() => ({
  project: props.project,
  event: props.event,
  request: props.request,
}));

const tree = computed<TaskNode[]>(() => buildTree(tasks.value));
/** The tree in reading order, each node with its depth, for the phone's flat list. */
const flat = computed<TaskNode[]>(() => {
  const out: TaskNode[] = [];
  const walk = (nodes: TaskNode[]) => nodes.forEach((n) => (out.push(n), walk(n.children ?? [])));
  walk(tree.value);
  return out;
});

async function load() {
  loading.value = true;
  try {
    tasks.value = await list(scope.value);
  } catch {
    tasks.value = [];
  } finally {
    loading.value = false;
  }
}
onMounted(load);
watch(scope, load);
/** A reread after an add or a check keeps the list on screen. */
const firstLoad = useFirstLoad(loading, () => JSON.stringify(scope.value));

async function addTask() {
  const title = newTitle.value.trim();
  if (!title) return;
  // useTasks says why when it fails; the title stays to try again.
  await adding.run(async () => {
    await create({ title, ...scope.value, status: "new" });
    newTitle.value = "";
    await load();
  });
}

async function addSubtask(parentId: string) {
  // Escape, or the box closing after an add: its blur lands here too.
  if (addingFor.value !== parentId) return;
  const title = subTitle.value.trim();
  if (!title) {
    addingFor.value = null;
    return;
  }
  await addingSub.run(async () => {
    await create({ title, ...scope.value, parent_task: parentId, status: "new" });
    addingFor.value = null;
    subTitle.value = "";
    await load();
  });
}

async function onToggle(node: TaskNode) {
  // Optimistic, and the write sends the status shown. toggleComplete re-read
  // the row after the flip, so a check on an open task wrote in_progress.
  const next = node.status === "completed" ? "in_progress" : "completed";
  const row = tasks.value.find((t) => t.id === node.id);
  await checking.run(node.id, async () => {
    const was = row?.status;
    if (row) row.status = next;
    try {
      await update(node.id, { status: next });
    } catch (e) {
      // Not written (useTasks said so): the check goes back.
      if (row && was !== undefined) row.status = was;
      throw e;
    }
    await load();
  });
}

function beginSubtask(parentId: string) {
  if (addingSub.active.value) return;
  addingFor.value = parentId;
  subTitle.value = "";
  nextTick(() => {
    const el = document.getElementById(`subtask-input-${parentId}`);
    (el as HTMLInputElement | null)?.focus();
  });
}

// Open a task in the slide-over panel (FLIP from its row). Refresh on close so
// inline edits land back in the list.
const slide = useAppSlideOver("task");
const route = useRoute();
function openTask(node: TaskNode, ev: MouseEvent) {
  const row = (ev.currentTarget as HTMLElement)?.closest(".group") as HTMLElement | null;
  slide.open(node.id, { flipFrom: flipPayloadFrom(row || undefined) });
}
watch(
  () => route.query.slide,
  (now, was) => {
    if (was && !now) load();
  }
);
</script>

<template>
  <div class="space-y-1">
    <div v-if="firstLoad" class="py-8 flex justify-center"><div class="spinner-ios" /></div>

    <template v-else>
      <p v-if="!tree.length" class="text-sm t-text-muted py-3 px-2">No tasks yet.</p>

      <AppSwipeList v-if="phone && !readonly && tree.length" class="ios-card overflow-hidden divide-y" data-testid="task-swipe-list">
        <TasksTaskRow
          v-for="node in flat"
          :key="node.id"
          :task="node as any"
          :done="quick.isDone(node as any)"
          :depth="node.depth"
          :who="whoHas(node)"
          @toggle="quick.toggle(node as any)"
        />
      </AppSwipeList>

      <template v-for="node in phone && !readonly ? [] : tree" :key="node.id">
        <ProjectsTaskItem
          :node="node"
          @toggle="onToggle"
          @add-subtask="beginSubtask"
          @open="openTask"
        />
        <!-- inline subtask composer under the row it targets -->
        <div v-if="addingFor === node.id" :ref="addingSub.root" class="ml-7 mb-1 flex items-center gap-2">
          <input
            :id="`subtask-input-${node.id}`"
            v-model="subTitle"
            type="text"
            placeholder="Subtask title…"
            class="t-input flex-1 rounded-lg px-2.5 py-1 text-sm"
            @keydown.enter.prevent="addSubtask(node.id)"
            @keydown.esc="addingFor = null"
            @blur="addSubtask(node.id)"
          />
        </div>
      </template>
    </template>

    <!-- top-level inline add -->
    <div v-if="!readonly" :ref="adding.root" class="flex items-center gap-2 pt-1 px-2">
      <Icon name="lucide:plus" class="w-4 h-4 t-text-muted shrink-0" />
      <input
        v-model="newTitle"
        type="text"
        placeholder="Add a task…"
        class="flex-1 bg-transparent text-sm t-text placeholder:t-text-muted focus:outline-none py-1.5"
        @keydown.enter.prevent="addTask"
      />
    </div>
  </div>
</template>
