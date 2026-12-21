<!--
  HomeTile — one of the home's tiles (docs/plan-home-hybrid.md (b) "The tiles"):
  an eyebrow label, one number in tabular figures, an optional line under it
  and an optional small mark (slot `mark`: the caller picks AppChartSparkline,
  AppChartRing, AppChartMeter, AppChartBars or AppChartHeatstrip).

  At rest it is a link to its page (`route` is org-relative). In edit mode the
  link is off, the tile takes focus, `Delete` / `Backspace` removes it and a
  `−` badge with a 44 × 44 hit area does the same; it jiggles (owner decision
  vi; earnest-ui.css stops it under reduced motion and html.lite). The lift
  and jiggle are `.tile-liftable` / `.tile-lifted` / `.tile-jiggle`.

  A tile whose source failed reads "—" with a Retry; it never disappears (the
  layout is the person's, not the data's).
-->
<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    label: string;
    value: string;
    sub?: string | null;
    tone?: "bad" | "warn" | "good" | null;
    /** Org-relative page the tile opens. */
    route?: string | null;
    loading?: boolean;
    error?: boolean;
    editing?: boolean;
    removable?: boolean;
    /** Held by a long press or a drag: lifted (scale + deeper shadow), still. */
    lifted?: boolean;
    /** The plain next step the tile opens ("Follow up"), shown at its foot (docs/plan-home-right-now.md §3). */
    action?: string | null;
  }>(),
  { sub: null, tone: null, route: null, loading: false, error: false, editing: false, removable: true, lifted: false, action: null },
);
const emit = defineEmits<{ remove: []; retry: [] }>();

const { buildOrgPath } = useOrgNavigation();

const linked = computed(() => !!props.route && !props.editing && !props.error);
const shown = computed(() => (props.error ? "—" : props.value));
const ariaLabel = computed(() => {
  const head = props.error ? `${props.label}: not available` : `${props.label}: ${props.value}`;
  const sub = props.sub && !props.error ? `, ${props.sub}` : "";
  const act = props.action && linked.value ? `. ${props.action}` : "";
  return props.editing ? `${head}${sub}. Delete to remove.` : `${head}${sub}${act}`;
});

function onKeydown(e: KeyboardEvent) {
  if (!props.editing || !props.removable) return;
  if (e.key !== "Delete" && e.key !== "Backspace") return;
  // Only the tile itself: a key in a control inside it is that control's.
  if (e.target !== e.currentTarget) return;
  e.preventDefault();
  emit("remove");
}
</script>

<template>
  <component
    :is="linked ? 'NuxtLink' : 'div'"
    :to="linked ? buildOrgPath(route!) : undefined"
    class="home-tile ios-card tile-liftable"
    :class="{
      'home-tile--editing': editing,
      'home-tile--link ios-press': linked,
      'tile-jiggle': editing && !lifted,
      'tile-lifted': lifted,
    }"
    :role="editing ? 'group' : undefined"
    :tabindex="editing ? 0 : undefined"
    :aria-label="ariaLabel"
    :aria-busy="loading || undefined"
    data-home-tile
    @keydown="onKeydown"
  >
    <span class="type-micro truncate">{{ label }}</span>
    <div v-if="loading" class="river-skeleton home-tile__ghost" aria-hidden="true" />
    <span
      v-else
      class="home-tile__value type-section"
      :class="{
        'text-destructive': tone === 'bad' && !error,
        'text-warning': tone === 'warn' && !error,
        'text-success': tone === 'good' && !error,
      }"
    >{{ shown }}</span>
    <span v-if="sub && !error && !loading" class="type-meta home-tile__sub">{{ sub }}</span>
    <AppButton
      v-if="error && !editing"
      type="button"
      variant="link"
      size="sm"
      class="home-tile__retry"
      :aria-label="`Retry ${label}`"
      @click="emit('retry')"
    >
      Retry
    </AppButton>
    <div v-if="$slots.mark && !error && !loading" class="home-tile__mark" aria-hidden="true">
      <slot name="mark" />
    </div>
    <span v-if="action && linked && !loading" class="home-tile__action type-meta" aria-hidden="true" data-tile-action>
      {{ action }}
      <Icon name="lucide:chevron-right" class="size-3.5" />
    </span>

    <!-- allow-raw-button: the edit-mode badge, a 24px disc on a 44 × 44 hit area at the tile's corner -->
    <button
      v-if="editing && removable"
      type="button"
      class="home-tile__remove"
      :aria-label="`Remove ${label}`"
      data-tile-remove
      @click.stop.prevent="emit('remove')"
    >
      <span class="home-tile__remove-disc" aria-hidden="true">−</span>
    </button>
  </component>
</template>

<style scoped>
.home-tile {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-height: 108px;
  min-width: 0;
  padding: 12px 14px;
  text-align: left;
  color: inherit;
  text-decoration: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
.home-tile--editing {
  cursor: grab;
  outline: 1.5px dashed var(--theme-border-primary);
  outline-offset: 2px;
}
.home-tile--editing:focus-visible {
  outline: 2px solid var(--theme-accent-primary, currentColor);
}
.home-tile--editing.tile-lifted {
  cursor: grabbing;
}
.home-tile__value {
  margin-top: 2px;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}
.home-tile__sub {
  line-height: 1.35;
}
.home-tile__ghost {
  height: 1.5rem;
  width: 3.5rem;
  margin-top: 4px;
}
.home-tile__mark {
  margin-top: auto;
  padding-top: 6px;
}
.home-tile__action {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-top: auto;
  padding-top: 8px;
  font-weight: 600;
  /* Ink, not the accent: a community's red made "See requests" look like the
     overdue figure beside it. */
  color: var(--theme-text-primary);
}
.home-tile__mark + .home-tile__action {
  margin-top: 0;
}
.home-tile__retry {
  align-self: flex-start;
  margin-top: auto;
  padding-inline: 0;
}
.home-tile__remove {
  position: absolute;
  top: -10px;
  right: -10px;
  z-index: 3;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}
.home-tile__remove-disc {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--theme-text-secondary);
  color: var(--theme-bg-primary);
  font-weight: 700;
  line-height: 1;
}
.home-tile__remove:focus-visible {
  outline: none;
}
.home-tile__remove:focus-visible .home-tile__remove-disc {
  outline: 2px solid var(--theme-accent-primary, currentColor);
  outline-offset: 2px;
}
</style>
