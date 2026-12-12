<!--
  ResponsibilitiesRowMore — a job row's ⋯ on a phone (docs/plan-ux-rollout.md
  W11.3, 2.8: the map's drag-to-assign is a desk tool, so the phone list
  assigns through a sheet). Its items are the holder verbs the job's panel
  offers: Assign when nobody holds it, otherwise Hand over from each open
  holder, and Add a holder. Picking one emits `act`; the page opens the same
  ResponsibilitiesHolderForm sheet a drop opens, so nothing writes from here.
  Never a swipe: no instant, reversible verb lives on a job.
-->
<script lang="ts">
import type { HolderView, RegisterRow } from "#core/shared/responsibilities/views";

export interface HolderVerb {
  key: string;
  label: string;
  icon: string;
  mode: "hand-over" | "assign";
  /** hand-over: the open holder row it ends. */
  holder: HolderView | null;
}

/** The holder verbs for one job: none when it is retired. */
export function holderVerbs(row: Pick<RegisterRow, "status" | "assignees">): HolderVerb[] {
  if (row.status === "retired") return [];
  const open = (row.assignees ?? []).filter((a) => !a.end_date);
  if (!open.length) return [{ key: "assign", label: "Assign", icon: "lucide:user-plus", mode: "assign", holder: null }];
  return [
    ...open.map((h) => ({
      key: `hand-over:${h.id}`,
      label: open.length > 1 ? `Hand over from ${h.name}` : "Hand over",
      icon: "lucide:repeat",
      mode: "hand-over" as const,
      holder: h,
    })),
    { key: "add", label: "Add a holder", icon: "lucide:user-plus", mode: "assign", holder: null },
  ];
}
</script>

<script setup lang="ts">
const props = defineProps<{ row: RegisterRow }>();
const emit = defineEmits<{ act: [verb: HolderVerb] }>();

const verbs = computed(() => holderVerbs(props.row));
</script>

<template>
  <!-- A control here must not also open the row. -->
  <span v-if="verbs.length" class="inline-flex shrink-0" data-testid="responsibility-row-more" @click.stop @keydown.stop>
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <AppButton variant="ghost" size="icon-sm" :aria-label="`Assign or hand over ${row.title}`" title="Assign or hand over">
          <Icon name="lucide:ellipsis" />
        </AppButton>
      </DropdownMenuTrigger>
      <AppDropdownMenuContent align="end" class="min-w-52">
        <DropdownMenuItem
          v-for="v in verbs"
          :key="v.key"
          class="min-h-[44px] cursor-pointer gap-2"
          :data-verb="v.key"
          @select="emit('act', v)"
        >
          <Icon :name="v.icon" class="size-4" />
          {{ v.label }}
        </DropdownMenuItem>
      </AppDropdownMenuContent>
    </DropdownMenu>
  </span>
</template>
