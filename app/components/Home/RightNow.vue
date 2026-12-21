<!--
  HomeRightNow — the building's situation at the top of the home
  (docs/plan-home-right-now.md §1): one plain sentence and one button a row,
  red first, then amber, then the rest; calm rows carry a check and no button.
  Owns no data: Page.vue ranks the rows from the tiles' reads.
-->
<script setup lang="ts">
import type { RightNowRow } from "#core/shared/home/right-now";
import { rightNowSummary, rightNowTone } from "#core/shared/home/right-now";

const props = withDefaults(defineProps<{ rows: RightNowRow[]; loading?: boolean; place?: string | null }>(), { loading: false, place: null });

const { buildOrgPath } = useOrgNavigation();
const summary = computed(() => rightNowSummary(props.rows));
/** Green only when every row is calm; amber when one is red or amber. */
const SUMMARY_CLASS = { clear: "text-success", warn: "text-warning", plain: "t-text-secondary" } as const;
const summaryClass = computed(() => SUMMARY_CLASS[rightNowTone(props.rows)]);
/** An in-page step ("#needs-you") stays on this page; any other is a page of the community. */
const linkTo = (route: string) => (route.startsWith("#") ? { hash: route } : buildOrgPath(route));
/** Rows that ask for something, shown; the calm ones fold into one line that opens. */
const asks = computed(() => props.rows.filter((r) => r.level !== "calm"));
const calm = computed(() => props.rows.filter((r) => r.level === "calm"));
const calmOpen = ref(false);
const calmId = useId();
const calmLine = computed(() => {
  const n = calm.value.length;
  if (!asks.value.length) return n === 1 ? calm.value[0]!.say : `You're all set: ${n} things checked`;
  return n === 1 ? `Also fine: ${calm.value[0]!.say.charAt(0).toLowerCase()}${calm.value[0]!.say.slice(1)}` : `${n} more things are fine`;
});
const titleId = useId();

const DOT: Record<RightNowRow["level"], string> = {
  urgent: "text-destructive",
  attention: "text-warning",
  info: "right-now__dot--info",
  calm: "text-success",
};
const SR: Record<RightNowRow["level"], string> = { urgent: "Urgent: ", attention: "Needs attention: ", info: "", calm: "" };
</script>

<template>
  <section class="right-now" :aria-labelledby="titleId" data-home-band="right-now" :aria-busy="loading || undefined">
    <div class="right-now__head">
      <h2 :id="titleId" class="t-eyebrow">Right now{{ place ? ` at ${place}` : "" }}</h2>
      <span
        v-if="!loading && summary"
        class="type-meta right-now__summary"
        :class="summaryClass"
        data-testid="right-now-summary"
      >{{ summary }}</span>
    </div>

    <div v-if="loading" class="ios-card right-now__list" aria-hidden="true">
      <div v-for="n in 3" :key="n" class="right-now__row">
        <span class="river-skeleton right-now__ghost" />
      </div>
    </div>

    <div v-else-if="rows.length" class="ios-card right-now__list">
    <ul v-if="asks.length" class="right-now__ul" role="list">
      <li
        v-for="row in asks"
        :key="row.key"
        class="right-now__row"
        :class="{ 'right-now__row--calm': row.level === 'calm' }"
        :data-right-now="row.key"
        :data-level="row.level"
      >
        <Icon v-if="row.level === 'calm'" name="lucide:check" class="right-now__check size-4 text-success" aria-hidden="true" />
        <span v-else class="right-now__dot" :class="DOT[row.level]" aria-hidden="true" />
        <span class="right-now__say" :class="row.level === 'calm' ? 't-text-secondary' : 't-text'">
          <span class="sr-only">{{ SR[row.level] }}</span>{{ row.say }}
        </span>
        <NuxtLink
          v-if="row.action"
          :to="linkTo(row.action.route)"
          class="right-now__go"
          :class="{ 'right-now__go--strong': row.level === 'urgent' }"
          :aria-label="`${row.action.label}: ${row.say}`"
          data-right-now-action
        >
          {{ row.action.label }}
        </NuxtLink>
      </li>
    </ul>
    <div v-if="calm.length" class="right-now__calm" :class="{ 'right-now__calm--alone': !asks.length }">
      <!-- allow-raw-button: a full-width disclosure row inside the card -->
      <button
        v-if="calm.length > 1"
        type="button"
        class="right-now__row right-now__toggle"
        :aria-expanded="calmOpen"
        :aria-controls="calmId"
        data-testid="right-now-calm-toggle"
        @click="calmOpen = !calmOpen"
      >
        <Icon name="lucide:check" class="right-now__check size-4 text-success" aria-hidden="true" />
        <span class="right-now__say t-text-secondary">{{ calmLine }}</span>
        <Icon name="lucide:chevron-down" class="size-4 t-text-muted right-now__chev" :class="{ 'right-now__chev--open': calmOpen }" aria-hidden="true" />
      </button>
      <ul v-show="calm.length === 1 || calmOpen" :id="calmId" class="right-now__ul" role="list">
        <li v-for="row in calm" :key="row.key" class="right-now__row right-now__row--calm" :data-right-now="row.key" data-level="calm">
          <Icon name="lucide:check" class="right-now__check size-4 text-success" aria-hidden="true" />
          <span class="right-now__say t-text-secondary">{{ calm.length === 1 ? calmLine : row.say }}</span>
        </li>
      </ul>
    </div>
    </div>
  </section>
</template>

<style scoped>
.right-now__head {
  display: flex;
  min-height: 2.75rem;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.5rem;
  padding-inline: 0.25rem;
}
.right-now__summary {
  font-weight: 600;
}
.right-now__list {
  overflow: hidden;
  padding: 0;
  margin: 0;
  list-style: none;
}
.right-now__ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.right-now__ul > .right-now__row + .right-now__row,
.right-now__calm:not(.right-now__calm--alone) {
  border-top: 1px solid var(--theme-border-primary);
}
.right-now__toggle {
  width: 100%;
  border: 0;
  background: none;
  text-align: left;
  cursor: pointer;
  color: inherit;
  font: inherit;
}
.right-now__toggle:focus-visible {
  outline: 2px solid var(--theme-accent-primary, currentColor);
  outline-offset: -2px;
}
.right-now__chev {
  flex: none;
  transition: transform 0.2s ease;
}
.right-now__chev--open {
  transform: rotate(180deg);
}
.right-now__toggle + .right-now__ul .right-now__row {
  padding-left: 42px;
}
.right-now__row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 56px;
  padding: 10px 14px;
}
.right-now__row--calm {
  min-height: 44px;
}
.right-now__dot {
  flex: none;
  width: 10px;
  height: 10px;
  margin-inline: 3px;
  border-radius: 50%;
  background: currentColor;
}
/* Neutral: a community's accent can be red, and then a row that only informs
   looked as urgent as one that is. */
.right-now__dot--info {
  color: var(--theme-text-muted);
}
.right-now__check {
  flex: none;
}
.right-now__say {
  flex: 1;
  min-width: 0;
  font-size: 0.9375rem;
  line-height: 1.35;
}
.right-now__go {
  flex: none;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding-inline: 14px;
  border-radius: 999px;
  /* In the dark the hairline is nearly the card's own colour; the button needs an edge. */
  border: 1px solid light-dark(var(--theme-border-primary), color-mix(in srgb, var(--theme-text-primary) 24%, transparent));
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--theme-text-primary);
  text-decoration: none;
  white-space: nowrap;
}
.right-now__go:hover {
  background: color-mix(in srgb, var(--theme-text-primary) 6%, transparent);
}
.right-now__go--strong {
  /* Dimmed in the dark like .glass-btn-primary: the full ink glares there. */
  --go-ink: light-dark(var(--theme-text-primary), color-mix(in srgb, var(--theme-text-primary) 85%, var(--theme-bg-elevated)));
  background: var(--go-ink);
  border-color: var(--go-ink);
  color: var(--theme-bg-primary);
}
.right-now__go--strong:hover {
  background: color-mix(in srgb, var(--go-ink) 88%, transparent);
}
.right-now__go:focus-visible {
  outline: 2px solid var(--theme-accent-primary, currentColor);
  outline-offset: 2px;
}
.right-now__ghost {
  display: block;
  height: 1rem;
  width: 60%;
}
@media (max-width: 480px) {
  .right-now__row {
    flex-wrap: wrap;
  }
  .right-now__go {
    margin-left: auto;
    min-height: 40px;
  }
}
</style>
