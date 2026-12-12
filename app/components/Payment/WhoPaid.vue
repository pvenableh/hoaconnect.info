<!--
  PaymentWhoPaid — the collections desk's phone list (docs/spec-payments-desk.md
  §5.3, grown from docs/plan-ux-rollout.md W10.1): one stage's households as
  grouped rows (name, amount, a status dot and one line). A row opens the
  household; Select, or a long press, chooses several. The desk itself
  (`PaymentCollectionsDesk`) owns the sheets and the selection bar. No money
  verb is on a swipe: these rows have no swipe.
-->
<script setup lang="ts">
import { useLongPress } from "#core/app/composables/useLongPress";
import { dollars } from "#core/shared/money/who-paid";
import type { DeskHousehold } from "#core/shared/money/desk";

const props = defineProps<{
  households: readonly DeskHousehold[];
  /** One line under a name: units, how late, the last reminder. */
  metaOf: (h: DeskHousehold) => string;
  selecting: boolean;
  selected: ReadonlySet<string>;
  /** May choose several (whoever can remind or send statements). */
  canSelect: boolean;
  emptyText: string;
}>();
const emit = defineEmits<{ open: [h: DeskHousehold]; toggle: [h: DeskHousehold]; enter: [h?: DeskHousehold] }>();

const statusOf = (h: DeskHousehold) => (h.stage === "current" ? "neutral" : h.stage === "reminded" ? "warn" : "bad");
const isSelected = (h: DeskHousehold) => props.selected.has(h.key);
const press = useLongPress(
  (el) => {
    const h = props.households.find((x) => x.key === el.getAttribute("data-household"));
    if (h) emit("enter", h);
  },
  { match: (t) => t.closest("[data-household]"), enabled: () => props.canSelect && !props.selecting },
);
function onTap(h: DeskHousehold) {
  if (props.selecting) emit("toggle", h);
  else emit("open", h);
}
</script>

<template>
  <section class="space-y-2" data-testid="who-paid">
    <div v-if="canSelect && households.length && !selecting" class="flex justify-end">
      <AppButton variant="ghost" size="sm" data-testid="who-paid-select" @click="emit('enter')">Select</AppButton>
    </div>
    <p v-if="!households.length" class="type-body t-text-muted" data-testid="who-paid-none">{{ emptyText }}</p>
    <div
      v-else
      @pointerdown="press.onPointerdown"
      @pointermove="press.onPointermove"
      @pointerup="press.onPointerup"
      @pointercancel="press.onPointercancel"
      @click.capture="press.onClickCapture"
      @contextmenu="press.onContextmenu"
    >
      <AppGroupedList as="ul" aria-label="Households that owe" data-testid="who-paid-list">
        <li v-for="h in households" :key="h.key" :data-household="h.key">
          <AppGroupedRow
            button
            :title="h.name"
            :meta="metaOf(h)"
            :trailing="selecting ? undefined : dollars(h.owedCents / 100)"
            :status="statusOf(h)"
            :status-label="h.stage === 'current' ? 'Not late' : 'Late'"
            :aria-pressed="selecting ? isSelected(h) : undefined"
            data-testid="who-paid-row"
            @click="onTap(h)"
          >
            <template v-if="selecting" #trailing>
              <span class="tabular-nums t-text-muted">{{ dollars(h.owedCents / 100) }}</span>
              <Icon :name="isSelected(h) ? 'lucide:circle-check' : 'lucide:circle'" class="size-5 shrink-0" :class="isSelected(h) ? 't-text-accent' : 't-text-muted'" />
            </template>
          </AppGroupedRow>
        </li>
      </AppGroupedList>
      <div v-if="selecting" class="h-20" aria-hidden="true" />
    </div>
  </section>
</template>
