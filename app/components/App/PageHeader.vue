<script setup lang="ts">
import { appLabelForPath } from "#core/shared/nav/registry";
import { createReusableTemplate } from "@vueuse/core";
import type { Fact, HeaderMoreItem, SplitItem, TabLineItem } from "./header-types";
/**
 * The top of a workspace page.
 *
 * This block — eyebrow, title, description, actions — was copy-pasted into
 * roughly fifteen pages, each with slightly different type sizes and spacing, so
 * the app appeared to change its mind about how a page starts. One component
 * means the page title is the same size everywhere, and changing it is one edit.
 *
 * In the workspace it REGISTERS rather than renders (usePageTitle): it hands
 * {title, eyebrow → kicker, description → blurb, backTo} to the shell's
 * `<AppHeaderOutlet>` and teleports `#actions` / `#meta` into it. The outlet
 * outlives navigation, so the title changes in place while the page slides, and
 * hands itself to the Nav when you scroll past it. The props are unchanged, so
 * no caller had to.
 *
 * It still renders itself inline (a) where no outlet is listening — a layout
 * without one — and (b) on the server and through hydration, because the
 * outlet renders before the page in SSR and cannot know the title (see the
 * docblock in usePageTitle). At mount it hands off, in the same place.
 *
 * Calm shell: one filled primary action (`primary`: one item = a button, several
 * = a split button), everything else behind one ⋯ menu (`more`) at every width,
 * a facts sentence (`facts`) and a tab line (`tabs`) under the title. `actions`
 * stays for pages not yet moved and is counted by the pill-budget audit. `#lead`
 * is one small mark before the title (a status dot, AppStatusPicker), and
 * `#after-title` one right after it (How This Works on a phone). In the
 * outlet, `primary`/`more` teleport into the actions target and `facts`/`tabs`
 * into the meta target (the registration record itself is unchanged).
 *
 * Titles use `type-display`, which is capped at one per page.
 */
const props = withDefaults(
  defineProps<{
    title: string;
    /**
     * Small uppercase line above the title. Leave it out: it defaults to the app
     * the page sits in for this viewer, or Board (registry `appLabelForPath`,
     * §3.3), so it cannot drift from the rail, and none when it would repeat the
     * title. Pass one only where a page names something else (a document's
     * kind), or `""` for none;
     * `audit:page-eyebrow` holds literals.
     */
    eyebrow?: string;
    description?: string;
    /** Renders a back affordance. Use for drill-down pages, not section roots. */
    backTo?: string;
    backLabel?: string;
    primary?: SplitItem | SplitItem[];
    more?: HeaderMoreItem[];
    facts?: Fact[];
    tabs?: { items: TabLineItem[]; modelValue: string };
  }>(),
  { backLabel: "Back" },
);
const emit = defineEmits<{ "update:tabs": [value: string] }>();

const primaryItems = computed(() =>
  props.primary ? (Array.isArray(props.primary) ? props.primary : [props.primary]) : [],
);
const slots = useSlots();
// Read at render, not in a computed: `slots` is not reactive, so a computed
// cached before a page's `<template v-if=… #actions>` turned true would hide
// the actions for good (PB.9: Upload Statement never showed on Past Years).
const hasActions = () => !!(slots.actions || slots.primary || props.more?.length || primaryItems.value.length);
const hasMeta = () => !!(slots.meta || props.facts?.length || props.tabs);
const [DefineActions, ReuseActions] = createReusableTemplate();
const [DefineMeta, ReuseMeta] = createReusableTemplate();

const { setPageTitle, hasOutlet } = usePageTitle();

const route = useRoute();
const nav = useNavContext();
const shownEyebrow = computed(() => {
  if (props.eyebrow !== undefined) return props.eyebrow || null;
  const slug = route.params.slug as string | undefined;
  if (!slug) return null;
  const rel = route.path.replace(new RegExp(`^/${slug}`), "") || "/";
  const label = appLabelForPath(rel, nav.appPages.value);
  // "Board" over "Board" says nothing: a page named for its app goes without.
  return label && label !== props.title ? label : null;
});

// Inline until mounted ONLY when this render is part of hydration: then the
// server's inline markup has to be matched first. A client-side navigation
// hands off from the first render, so the page never draws a header that is
// about to jump into the outlet.
const nuxtApp = useNuxtApp();
const handedOff = ref(import.meta.client && !nuxtApp.isHydrating);
// The slots teleport only once mounted: on a navigation INTO the workspace the
// layout (and the outlet's targets) mount in the same pass as this page, and a
// Teleport that looks for its target before that pass is attached finds none.
const mounted = ref(false);
onMounted(() => {
  handedOff.value = true;
  mounted.value = true;
});
const inOutlet = computed(() => hasOutlet.value && handedOff.value);

watchEffect(() => {
  if (!inOutlet.value) return;
  setPageTitle({
    title: props.title,
    blurb: props.description ?? null,
    kicker: shownEyebrow.value,
    backTo: props.backTo ?? null,
    backLabel: props.backTo ? props.backLabel : null,
  });
});
</script>

<template>
  <DefineActions>
    <slot name="actions" />
    <AppHeaderMore v-if="more?.length" :items="more" all-widths />
    <slot name="primary">
      <AppSplitButton v-if="primaryItems.length" :items="primaryItems" />
    </slot>
  </DefineActions>
  <DefineMeta>
    <AppFactsLine v-if="facts?.length" :facts="facts" />
    <slot name="meta" />
    <AppTabLine
      v-if="tabs"
      class="mt-3"
      :items="tabs.items"
      :model-value="tabs.modelValue"
      @update:model-value="emit('update:tabs', $event)"
    />
  </DefineMeta>

  <template v-if="inOutlet">
    <Teleport v-if="mounted && $slots.lead" to="#app-header-lead">
      <slot name="lead" />
    </Teleport>
    <Teleport v-if="mounted && $slots['after-title']" to="#app-header-after">
      <slot name="after-title" />
    </Teleport>
    <Teleport v-if="mounted && hasActions()" to="#app-header-actions">
      <ReuseActions />
    </Teleport>
    <Teleport v-if="mounted && hasMeta()" to="#app-header-meta">
      <ReuseMeta />
    </Teleport>
  </template>

  <header v-else class="page-header">
    <!-- In the workspace the back target is the top bar's capsule, from the
         server render on, so the inline header never carries it. -->
    <NuxtLink v-if="backTo && !hasOutlet" :to="backTo" class="page-header__back type-meta">
      <Icon name="lucide:chevron-left" class="size-3.5" />
      {{ backLabel }}
    </NuxtLink>

    <div class="page-header__row">
      <div class="page-header__text">
        <p v-if="shownEyebrow" class="type-micro page-header__eyebrow">{{ shownEyebrow }}</p>
        <div class="page-header__headline">
          <slot name="lead" />
          <h1 class="type-display">{{ title }}</h1>
          <slot name="after-title" />
        </div>
        <p v-if="description" class="type-body page-header__description">
          {{ description }}
        </p>
        <div v-if="hasMeta()" class="page-header__meta"><ReuseMeta /></div>
      </div>

      <div v-if="hasActions()" class="page-header__actions">
        <ReuseActions />
      </div>
    </div>
  </header>
</template>

<style scoped>
.page-header {
  margin-bottom: 1.5rem;
}
.page-header__back {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  margin-bottom: 0.5rem;
  color: var(--theme-text-muted);
  transition: color var(--motion-fast, 160ms) ease;
}
.page-header__back:hover {
  color: var(--theme-text-primary);
}
.page-header__row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
}
.page-header__text {
  min-width: 0;
}
.page-header__headline {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.page-header__eyebrow {
  margin-bottom: 0.25rem;
}
.page-header__description {
  margin-top: 0.25rem;
  max-width: 60ch;
}
.page-header__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}
/* A slot that drew nothing (How This Works with no guides) takes no row. */
.page-header__actions:empty {
  display: none;
}
/* Below 640 px the actions never leave the viewport (plan §3.4, rule 1): they take
   the full width under the title, wrap, and the primary one (the last, by the
   header's own convention) fills its own row. A button's label truncates rather
   than pushing the row wider. */
@media (max-width: 639.98px) {
  .page-header__row {
    flex-direction: column;
    align-items: stretch;
    gap: 0.75rem;
  }
  /* The outlet hides its blurb on a phone; the server's inline header must too, or
     the first paint shows the description and the list jumps up once it hands off. */
  .page-header__description {
    display: none;
  }
  .page-header__actions {
    width: 100%;
  }
  .page-header__actions > :deep(*) {
    flex: 1 1 calc(50% - 0.25rem);
    min-width: 0;
    max-width: 100%;
  }
  .page-header__actions :deep(button) {
    width: 100%;
  }
  .page-header__actions > :deep(*:last-child) {
    flex-basis: 100%;
  }
  /* A More menu shares the primary's row: it keeps its own width, the primary takes the rest.
     `~`, not `+`: desktop-only buttons (hidden here) may sit between the two. */
  .page-header__actions > :deep([data-header-more]) {
    flex: 0 0 auto;
    width: auto;
  }
  .page-header__actions > :deep([data-header-more] ~ *:last-child) {
    flex: 1 1 0;
    min-width: 8rem;
  }
  .page-header__actions :deep(button) {
    min-height: 44px;
  }
  /* A split button keeps its chevron: the main part takes the row, the chevron its own width. */
  .page-header__actions > :deep([data-split-button]) {
    flex: 1 1 0;
    min-width: 8rem;
    display: flex;
  }
  .page-header__actions :deep([data-split-button] button) {
    width: auto;
  }
  .page-header__actions :deep([data-split-button] .split-button__main) {
    flex: 1 1 auto;
    min-width: 0;
  }
  .page-header__actions :deep([data-split-button] .split-button__chevron) {
    flex: 0 0 auto;
    min-width: 44px;
  }
  .page-header__actions :deep([data-header-more] button),
  .page-header__actions :deep(button[data-header-more]) {
    min-width: 44px;
  }
  /* Only a ⋯ to show: it ends the title's own line instead of taking a row below
     it. The text column steps out of the way (`display: contents`) so the facts
     under the title keep the full width. */
  .page-header__row:has(> .page-header__actions > [data-header-more]:only-child) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0 0.5rem;
  }
  .page-header__row:has(> .page-header__actions > [data-header-more]:only-child) > .page-header__text {
    display: contents;
  }
  .page-header__row:has(> .page-header__actions > [data-header-more]:only-child) > .page-header__text > * {
    grid-column: 1 / -1;
  }
  .page-header__row:has(> .page-header__actions > [data-header-more]:only-child) > .page-header__text > .page-header__headline {
    grid-column: 1;
    grid-row: 2;
  }
  .page-header__row:has(> .page-header__actions > [data-header-more]:only-child) > .page-header__text > .page-header__meta {
    grid-row: 3;
  }
  .page-header__row:has(> .page-header__actions > [data-header-more]:only-child) > .page-header__actions {
    grid-column: 2;
    grid-row: 2;
    width: auto;
  }
}
</style>
