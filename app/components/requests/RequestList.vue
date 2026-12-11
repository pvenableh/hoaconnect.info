<script setup lang="ts">
import type { RequestRow } from "#core/app/composables/useRequests";
import { getWorkflow, getStateMeta, requestStateTone } from "#core/app/config/requestWorkflows";

const props = defineProps<{
  requests: RequestRow[];
  basePath: string;
  loading?: boolean;
  /** True when the parent's filters, not an empty queue, emptied `requests`. */
  filtered?: boolean;
  /**
   * Open rows in the slide-over panel stack (?slide=request:id) instead of
   * navigating to the full page. The full page stays reachable by URL.
   * `panelMode: "board"` lights the board affordances inside the panel.
   */
  panel?: boolean;
  panelMode?: string;
  /** First-run empty state. A member's own list says it holds their requests. */
  emptyTitle?: string;
  emptyDescription?: string;
}>();

const slide = useAppSlideOver("request");

function openRow(r: RequestRow, ev: MouseEvent) {
  if (!props.panel) return;
  ev.preventDefault();
  const row = (ev.currentTarget as HTMLElement) ?? undefined;
  slide.open(r.id, {
    mode: props.panelMode,
    flipFrom: flipPayloadFrom(row),
  });
}

const accentClass: Record<string, string> = {
  amber: "bg-amber-50 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200",
  violet: "bg-violet-50 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200",
  red: "bg-red-50 text-red-700 dark:bg-red-500/20 dark:text-red-200",
  orange: "bg-orange-50 text-orange-700 dark:bg-orange-500/20 dark:text-orange-200",
  sky: "bg-sky-50 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200",
};

// The dot speaks for the request's state (waiting, resolved), not its type:
// the type already has its icon.
const stateTone = (r: RequestRow) => requestStateTone(r.type, (r.metadata?.workflow_state as string) || undefined);

const stateLabel = (r: RequestRow) =>
  getStateMeta(r.type, (r.metadata?.workflow_state as string) || undefined).label;

// Other people by the community's name for them, not their login's
// (core/shared/members/display-name.ts).
const { nameOf } = useMemberNames();
const personName = (p: RequestRow["assigned_to"]) => {
  if (!p || typeof p === "string") return null;
  const n = nameOf(p as any, "");
  return n || null;
};

const formatDate = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
</script>

<template>
  <!-- One grouped inset list (docs/plan-ux-rollout.md W1.3): the parent gives no
       card; the skeleton and the empty states bring their own. -->
  <div>
    <div v-if="loading" class="ios-card p-2">
      <WidgetRowSkeleton :rows="5" avatar-shape="square" />
    </div>

    <!-- `filtered` is set by a parent whose filters (not an empty queue) emptied
         the list; first run is the default. CTAs come in through #empty-actions. -->
    <div v-else-if="!requests.length && filtered" class="ios-card">
      <AppEmptyState
        variant="search"
        title="No requests match these filters"
        description="Try a different type or status."
        size="sm"
      />
    </div>

    <div v-else-if="!requests.length" class="ios-card">
      <AppEmptyState
        icon="lucide:clipboard-list"
        :title="emptyTitle ?? 'Track community requests'"
        :description="emptyDescription ?? 'Maintenance, review and complaint requests all land here.'"
        :steps="[
          'Pick the type of request',
          'Describe what is needed',
          'Follow updates here as it moves along',
        ]"
        size="sm"
      >
        <template v-if="$slots['empty-actions']" #actions>
          <slot name="empty-actions" />
        </template>
      </AppEmptyState>
    </div>

    <AppGroupedList v-else as="ul" data-testid="request-list">
      <li v-for="r in requests" :key="r.id">
        <NuxtLink
          :to="`${basePath}/${r.id}`"
          class="request-row ios-press"
          data-record-row
          @click="openRow(r, $event)"
        >
          <span
            class="request-row__icon"
            :class="accentClass[getWorkflow(r.type).accent] || 't-bg-subtle t-text-secondary'"
            aria-hidden="true"
          >
            <Icon :name="getWorkflow(r.type).icon" class="size-4" />
          </span>

          <span class="min-w-0 flex-1">
            <span class="type-card block truncate">{{ r.title }}</span>
            <span class="type-meta block truncate">
              <span v-if="r.priority === 'urgent'" class="font-semibold text-destructive">Urgent · </span>{{ getWorkflow(r.type).label }}<template v-if="personName(r.assigned_to)"> · {{ personName(r.assigned_to) }}</template> · {{ formatDate(r.date_updated || r.date_created) }}
            </span>
          </span>

          <AppStatusDot class="shrink-0" :tone="stateTone(r)" :label="stateLabel(r)" />
          <Icon name="lucide:chevron-right" class="size-4 shrink-0 t-text-muted" aria-hidden="true" />
        </NuxtLink>
      </li>
    </AppGroupedList>
  </div>
</template>

<style scoped>
/* AppGroupedRow's shape, with the type's icon leading and the state trailing. */
.request-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
  color: inherit;
  text-decoration: none;
}
.request-row__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.875rem;
  height: 1.875rem;
  flex-shrink: 0;
  border-radius: 0.5rem;
}
@media (hover: hover) {
  .request-row:hover {
    background: var(--theme-bg-secondary);
  }
}
</style>
