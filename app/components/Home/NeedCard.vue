<script setup lang="ts">
/**
 * HomeNeedCard — one `NeedItem` as a card (the stack's top card) or a row (the
 * fanned list): eyebrow with why-now, the hat word for a person with two or
 * more hats, a plain-sentence title, the detail, the verb and Later. The verb
 * and Later are the visible twins of the swipe, 44 px tall, and tick on iPhone
 * through AppHapticTick. No motion of its own; the stack moves it.
 */
import { HAT_LABEL, type NeedItem } from "#core/shared/home/needs";

const props = withDefaults(
  defineProps<{
    item: NeedItem;
    /** Show the hat word ("Board", "Your home"). */
    showHat?: boolean;
    /** Row in the fanned list rather than the top card. */
    row?: boolean;
    /** The verb is working (a retry, a write). */
    busy?: boolean;
  }>(),
  { showHat: false, row: false, busy: false },
);
const emit = defineEmits<{ do: []; later: [] }>();

const tone = computed(() => (props.item.tier === 0 ? "need-card--t0" : props.item.tier === 1 ? "need-card--t1" : props.item.tier === 3 ? "need-card--t3" : ""));
const stamp = computed(() => (props.item.verb.kind === "instant" ? props.item.verb.label : "Open"));
</script>

<template>
  <div v-if="!row" class="need-card relative px-5 pb-3.5 pt-[1.125rem]" :class="tone" data-testid="need-card">
    <span class="need-card__stamp need-card__stamp--do text-xs" aria-hidden="true">{{ stamp }}</span>
    <span class="need-card__stamp need-card__stamp--later text-xs" aria-hidden="true">Later</span>
    <div class="flex items-center gap-2">
      <span class="need-card__dot" aria-hidden="true" />
      <span class="t-eyebrow need-card__why">{{ item.eyebrow }}</span>
      <span v-if="showHat" class="ml-auto text-xs font-medium t-text-muted" data-testid="need-card-hat">{{ HAT_LABEL[item.hat] }}</span>
    </div>
    <h3 class="mt-2 text-lg font-semibold leading-snug t-text">{{ item.title }}</h3>
    <p v-if="item.detail" class="mt-1 text-sm t-text-secondary">{{ item.detail }}</p>
    <!-- What the card is about, when its source has more to show (an opening list's homes on Review one by one). -->
    <div v-if="$slots.default" class="mt-3"><slot /></div>
    <div class="mt-3.5 flex flex-wrap items-center gap-2">
      <span class="relative inline-flex flex-1 sm:flex-none">
        <AppButton class="min-h-11 w-full" :disabled="busy" data-testid="need-card-do" @click="emit('do')">{{ item.verb.label }}</AppButton>
        <AppHapticTick :idle="busy" @tap="emit('do')" />
      </span>
      <span class="relative inline-flex">
        <AppButton variant="ghost" class="min-h-11 min-w-16" data-testid="need-card-later" @click="emit('later')">Later</AppButton>
        <AppHapticTick @tap="emit('later')" />
      </span>
    </div>
    <p v-if="!item.snoozable" class="mt-2 text-xs t-text-muted">Blocking: Later moves it down for now; it is back on top next visit.</p>
  </div>

  <div v-else class="need-card flex items-center gap-3 py-2.5 pl-4 pr-3" :class="tone" data-testid="need-row">
    <div class="min-w-0 flex-1">
      <div class="flex items-center gap-2">
        <span class="need-card__dot" aria-hidden="true" />
        <span class="t-eyebrow need-card__why truncate">{{ item.eyebrow }}</span>
      </div>
      <span class="mt-0.5 block truncate text-sm font-medium t-text">{{ item.title }}</span>
      <span v-if="item.detail" class="block truncate text-sm t-text-muted">{{ item.detail }}</span>
    </div>
    <div class="flex shrink-0 items-center gap-1">
      <AppButton variant="ghost" size="sm" class="min-h-11" @click="emit('later')">Later</AppButton>
      <AppButton size="sm" class="min-h-11" :disabled="busy" @click="emit('do')">{{ item.verb.label }}</AppButton>
    </div>
  </div>
</template>

<style scoped>
.need-card__dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 9999px;
  background: var(--theme-text-muted);
}
/* Neutral below "due soon": a community's accent can be red, and then a meeting
   date reads like a late bill. */
.need-card__why {
  color: var(--theme-text-muted);
}
.need-card--t0 .need-card__dot {
  background: var(--destructive);
}
.need-card--t0 .need-card__why {
  color: var(--destructive);
}
.need-card--t1 .need-card__dot {
  background: var(--warning);
}
.need-card--t1 .need-card__why {
  color: var(--warning);
}
/* The words that grow under the finger while the card is dragged
   (AppCardStack sets data-swipe and --swipe-progress on the card). */
.need-card__stamp {
  position: absolute;
  top: 14px;
  padding: 3px 8px;
  border-radius: 6px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  opacity: 0;
  pointer-events: none;
}
.need-card__stamp--do {
  left: 16px;
  color: var(--success);
  border: 1.5px solid currentColor;
}
.need-card__stamp--later {
  right: 16px;
  color: var(--theme-text-secondary);
  border: 1.5px solid currentColor;
}
[data-swipe="do"] .need-card__stamp--do,
[data-swipe="later"] .need-card__stamp--later {
  opacity: var(--swipe-progress, 0);
}
</style>
