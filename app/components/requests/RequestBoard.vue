<script setup lang="ts">
// Work board: status columns for requests. Drag a card to a column, or use its
// "Move to…" menu; both call the same plan and the existing `applyTransition`.
// Above the columns, the drag-to-person strip (docs/plan-ux-rollout.md W7.1):
// drop a card on a person to assign it; the card's Assign button is the
// keyboard's way to the same person sheet. The page shows the board at 1024 px
// and up only.
import type { RequestRow } from "#core/app/composables/useRequests";
import type { RequestAssignee } from "#core/app/composables/useRequestQueueActions";
import { initialsOf, initialsOfName } from "#core/shared/requests/queue";
import { getWorkflow } from "#core/app/config/requestWorkflows";
import { REQUEST_BOARD_COLUMNS, groupRequests, moveTargets, planBoardMove, type BoardStatus } from "#core/shared/requests/board";
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ requests: RequestRow[]; basePath: string; orgId?: string | null }>();
const emit = defineEmits<{
  moved: [];
  /** A card dropped on a person in the strip. */
  assign: [r: RequestRow, person: RequestAssignee];
  /** The card's Assign button: open the person sheet. */
  askAssign: [r: RequestRow];
}>();

const { people, load: loadPeople } = useRequestAssignees(() => props.orgId);
onMounted(() => props.orgId && void loadPeople());
function onPersonDrop(id: string, p: RequestAssignee) {
  const r = find(id);
  if (r) emit("assign", r, p);
}

const { applyTransition } = useRequests();
const slide = useAppSlideOver("request");
/** A card being moved stands in its new column until the reread brings it there. */
const placed = ref<Record<string, BoardStatus>>({});
const columns = computed(() => {
  const cols = groupRequests(props.requests);
  for (const [id, to] of Object.entries(placed.value)) {
    for (const key of Object.keys(cols) as BoardStatus[]) {
      const at = cols[key].findIndex((r) => r.id === id);
      if (at < 0 || key === to) continue;
      cols[to].unshift(...cols[key].splice(at, 1));
      break;
    }
  }
  return cols;
});
const MIME = "application/x-request-id";
const live = ref("");
const saving = useSaving();
watch(
  () => props.requests,
  () => !saving.active.value && (placed.value = {}),
);
function place(id: string, to: BoardStatus | null) {
  const { [id]: _was, ...rest } = placed.value;
  placed.value = to ? { ...rest, [id]: to } : rest;
}
const columnOfCard = (id: string) => REQUEST_BOARD_COLUMNS.find((c) => columns.value[c.key].some((r) => r.id === id))?.key ?? null;

const find = (id: string) => props.requests.find((r) => r.id === id);

async function move(r: RequestRow, to: BoardStatus) {
  const plan = planBoardMove(r, to);
  if (!plan) {
    toast.error(`${getWorkflow(r.type).label} can't go straight to that column`);
    return;
  }
  const from = (r.metadata?.workflow_state as string) || getWorkflow(r.type).initialState;
  await saving.run(r.id, async () => {
    const was = columnOfCard(r.id);
    place(r.id, to);
    try {
      await applyTransition(r, plan.state, plan.label);
      live.value = `Moved ${r.title} to ${REQUEST_BOARD_COLUMNS.find((c) => c.key === to)?.label}`;
      emit("moved");
      toast(`Moved to ${REQUEST_BOARD_COLUMNS.find((c) => c.key === to)?.label}`, {
        description: r.title ?? undefined,
        action: {
          label: "Undo",
          onClick: async () => {
            const back = { ...r, status: getStateStatus(r, plan.state), metadata: { ...(r.metadata || {}), workflow_state: plan.state } } as RequestRow;
            await saving.run(r.id, async () => {
              place(r.id, was);
              try {
                await applyTransition(back, from, "Undone");
                emit("moved");
              } catch {
                place(r.id, to);
                toast.error("Could not undo");
              }
            });
          },
        },
      });
    } catch (e: any) {
      place(r.id, null);
      toast.error(failureReason(e, "Could not move request"));
    }
  });
}

function getStateStatus(r: RequestRow, state: string) {
  return getWorkflow(r.type).states.find((s) => s.value === state)?.status ?? r.status;
}

function onDragStart(e: DragEvent, r: RequestRow) {
  e.dataTransfer?.setData(MIME, r.id);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
}
function onDrop(id: string, to: BoardStatus) {
  const r = find(id);
  if (r) void move(r, to);
}
function onMoveSelect(r: RequestRow, ev: Event) {
  const el = ev.target as HTMLSelectElement;
  const to = el.value as BoardStatus;
  el.value = "";
  if (to) void move(r, to);
}
function open(r: RequestRow, ev: MouseEvent) {
  ev.preventDefault();
  slide.open(r.id, { mode: "board", flipFrom: flipPayloadFrom(ev.currentTarget as HTMLElement) });
}
</script>

<template>
  <div class="space-y-3">
  <section v-if="people?.length" class="flex flex-wrap items-center gap-2" aria-label="Drop a request on a person to assign it" data-testid="assign-strip">
    <span class="type-micro font-semibold uppercase tracking-wider t-text-tertiary">Assign</span>
    <AppDropTarget
      v-for="p in people"
      :key="p.id"
      :accepts="[MIME]"
      :type="MIME"
      class="rounded-full"
      @drop="(id: string) => onPersonDrop(id, p)"
    >
      <span class="assign-strip__person" :title="`${p.name} · ${p.role}`">
        <span class="assign-strip__initials type-micro" aria-hidden="true">{{ initialsOfName(p.name) }}</span>
        <span class="text-sm t-text">{{ p.name }}</span>
      </span>
    </AppDropTarget>
  </section>
  <div class="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
    <AppDropTarget
      v-for="col in REQUEST_BOARD_COLUMNS"
      :key="col.key"
      :accepts="[MIME]"
      :type="MIME"
      class="rounded-2xl"
      @drop="(id: string) => onDrop(id, col.key)"
    >
      <section class="t-bg-subtle rounded-2xl p-2 min-h-32" :aria-label="`${col.label} requests`">
        <p class="type-micro px-2 py-1 font-semibold uppercase tracking-wider t-text-tertiary">
          {{ col.label }} <span class="t-text-muted">{{ columns[col.key].length }}</span>
        </p>
        <ul class="space-y-2">
          <li
            v-for="r in columns[col.key]"
            :key="r.id"
            class="ios-card p-3 cursor-grab active:cursor-grabbing"
            :draggable="!saving.active.value"
            :aria-busy="saving.is(r.id) || undefined"
            @dragstart="onDragStart($event, r)"
          >
            <NuxtLink :to="`${basePath}/${r.id}`" class="block font-medium t-text truncate" @click="open(r, $event)">
              {{ r.title }}
            </NuxtLink>
            <p class="text-xs t-text-muted truncate">{{ getWorkflow(r.type).label }}</p>
            <AppButton
              size="sm"
              variant="ghost"
              class="mt-1 h-7 px-2 text-xs"
              :aria-label="`Assign ${r.title}`"
              data-testid="board-assign"
              @click="emit('askAssign', r)"
            >
              <Icon name="lucide:user-plus" class="size-3.5 mr-1" aria-hidden="true" />{{ r.assigned_to && typeof r.assigned_to === "object" ? initialsOf(r.assigned_to) : "Assign" }}
            </AppButton>
            <label v-if="moveTargets(r).length" class="mt-2 block">
              <span class="sr-only">Move {{ r.title }} to</span>
              <select
                class="w-full rounded-lg border t-border bg-transparent px-2 py-1 text-xs t-text-secondary"
                :disabled="saving.active.value"
                @change="onMoveSelect(r, $event)"
              >
                <option value="">Move to…</option>
                <option v-for="t in moveTargets(r)" :key="t.key" :value="t.key">{{ t.label }}</option>
              </select>
            </label>
          </li>
        </ul>
      </section>
    </AppDropTarget>
    <span class="sr-only" aria-live="polite">{{ live }}</span>
  </div>
  </div>
</template>

<style scoped>
.assign-strip__person {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  padding: 0.25rem 0.625rem 0.25rem 0.25rem;
  border-radius: 999px;
  border: 1px solid var(--theme-border-primary);
}
.is-over .assign-strip__person {
  border-color: var(--primary);
  background: color-mix(in srgb, var(--primary) 10%, transparent);
}
.assign-strip__initials {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 999px;
  background: var(--theme-bg-secondary);
  font-weight: 600;
}
</style>
