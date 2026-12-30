<!--
  AppButton — HOA Connect's button: the stock shadcn-vue <Button> (left as
  shipped in app/components/ui/, so it can be updated by re-pulling it) as a
  pill wearing the workspace's glass tiers. The classes per variant, and why
  outline / secondary need an unlayered restatement, are in ./button-variants.ts.

  Use <AppButton> in the app; <Button> only inside ui/. `variant` and `size`
  are read here and passed on; `as`, `as-child`, `type`, `disabled`, listeners
  and the rest fall through to the stock component. For an element that is not
  a button component, use `appButtonVariants()` from ./button-variants.

  `saving` (docs/spec-saving-state.md): this button was pressed and its work is
  running. The label becomes "Saving…" (`saving-label` for another word) in a
  button no narrower than it was, so nothing beside it moves. It is
  `aria-disabled`, not `disabled`: a disabled button drops keyboard focus.
-->
<script setup lang="ts">
import { ref, watch, type HTMLAttributes } from "vue";
import type { ButtonVariants } from "@/components/ui/button";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { appButtonClasses } from "./button-variants";

// `disabled` is taken off while saving, so the attributes are bound by hand.
defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    variant?: ButtonVariants["variant"];
    size?: ButtonVariants["size"];
    class?: HTMLAttributes["class"];
    /** Its press is being saved: `:saving="saving.is()"` from useSaving(). */
    saving?: boolean;
    savingLabel?: string;
  }>(),
  { variant: undefined, size: undefined, class: undefined, savingLabel: "Saving…" }
);

// Measured before the label changes, while the button still shows its own.
const button = ref<{ $el?: HTMLElement } | null>(null);
const minWidth = ref<string>();
watch(
  () => props.saving,
  (on) => (minWidth.value = on && button.value?.$el?.offsetWidth ? `${button.value.$el.offsetWidth}px` : undefined)
);

function hold(e: Event) {
  if (!props.saving) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}
</script>

<template>
  <Button
    ref="button"
    v-bind="saving ? { ...$attrs, disabled: undefined } : $attrs"
    :variant="props.variant"
    :size="props.size"
    :class="cn(appButtonClasses({ variant: props.variant }), props.class, saving && 'cursor-default opacity-50')"
    :style="minWidth ? { minWidth } : undefined"
    :data-saving="saving ? '' : undefined"
    :aria-disabled="saving || $attrs['aria-disabled'] || undefined"
    :aria-busy="saving || undefined"
    @click.capture="hold"
  >
    <template v-if="saving">{{ savingLabel }}</template>
    <slot v-else />
  </Button>
</template>
