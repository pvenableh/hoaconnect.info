<!--
  AppSwitch — the shadcn Switch, ticking on iPhone (plan session 14).

  Takes and emits exactly what `ui/switch` does (`v-model`, `default-value`,
  `disabled`, `id`, `aria-label`, `class`, `@click.stop`…), so a use moves over by
  its tag name alone. `ui/` stays stock: the tick is laid over it from here.

  How the tick works is in AppHapticTick: under a coarse pointer a transparent
  label for a hidden native switch covers this one, and iOS ticks when a finger
  lands on it. The label's tap then clicks the shadcn switch from script, so the
  switch flips through its own handler and its click goes up the page as it
  always did: a consumer's `@click.stop` (a switch inside a clickable row) still
  stops it, and a menu item around it still hears it. The label's own click is
  stopped here, so nothing above sees two clicks for one tap.

  Disabled, the tick is `idle` (kept mounted, see AppHapticTick) and the tap falls
  through to the disabled switch, which ignores it. Mouse and keyboard never meet
  the label: it is not drawn for a fine pointer, and keys go to the switch.
-->
<script setup lang="ts">
import type { SwitchRootEmits, SwitchRootProps } from "reka-ui";
import type { HTMLAttributes } from "vue";
import { useForwardPropsEmits } from "reka-ui";
import { Switch } from "@/components/ui/switch";

// aria-label, title, data-* and a consumer's @click belong on the switch, not the wrapper.
defineOptions({ inheritAttrs: false });

const props = defineProps<SwitchRootProps & { class?: HTMLAttributes["class"] }>();
const emits = defineEmits<SwitchRootEmits>();
const forwarded = useForwardPropsEmits(props, emits);

const control = useTemplateRef<{ $el?: HTMLElement }>("control");

function onTap() {
  control.value?.$el?.click();
}

/** The tick label's click: its job ends with the native switch and `onTap`. */
function swallowTickClick(e: MouseEvent) {
  if ((e.target as Element | null)?.classList?.contains("haptic-tick")) e.stopPropagation();
}
</script>

<template>
  <span class="app-switch" @click="swallowTickClick">
    <Switch ref="control" v-bind="{ ...$attrs, ...forwarded }" />
    <AppHapticTick :idle="!!disabled" @tap="onTap" />
  </span>
</template>

<style scoped>
.app-switch {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  border-radius: 999px;
}
/* The switch draws 34x19; under a finger its tap target is 44x44. */
@media (pointer: coarse) {
  .app-switch :deep(.haptic-tick) {
    inset: -12.5px -5px;
  }
}
</style>
