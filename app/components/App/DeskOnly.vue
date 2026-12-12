<!--
  AppDeskOnly — the phone shell of a page whose editor stays at the desk
  (docs/plan-ux-rollout.md 2.8, decision D7: "view and approve on the phone,
  edit on a computer"). The default slot holds the read-only view and the verbs
  that make sense away from a desk (Preview, Publish, Present …); below it, one
  line names the desk job with Copy link. No phone editor is built.

  Render it where the page branches on `usePhoneLayout()`; the desk keeps the
  full editor. Used without a slot it is just the line, for a page whose phone
  view is already its own.
-->
<script setup lang="ts">
const props = withDefaults(defineProps<{
  /** The desk job, as a sentence: "Edit this on a computer". */
  label?: string;
  /** The toast's second line once the link is copied. */
  hint?: string;
  /** The link to copy (a path or URL); the page being read by default. */
  to?: string;
}>(), {
  label: "Edit this on a computer",
  hint: "Open it on a computer.",
});

const { copyDeskLink } = useDeskLink();
const copy = () => copyDeskLink(props.label, props.hint, props.to);
</script>

<template>
  <div class="desk-only space-y-4" data-desk-only>
    <slot />
    <div class="flex items-center justify-between gap-3 px-1">
      <p class="type-meta flex items-center gap-1.5 min-w-0">
        <Icon name="lucide:monitor" class="size-4 shrink-0" aria-hidden="true" />
        <span>{{ label }}</span>
      </p>
      <AppButton type="button" size="sm" variant="outline" class="shrink-0" data-testid="desk-only-copy" @click="copy">
        <Icon name="lucide:link" class="size-3.5" aria-hidden="true" />
        Copy link
      </AppButton>
    </div>
  </div>
</template>
