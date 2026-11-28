<!--
  AppHapticTick — lets a tap tick on iPhone.

  iOS Safari has no Vibration API, so `useHaptic()` is silent there. What it does
  have is the switch control (`<input type="checkbox" switch>`, Safari 17.4+),
  which plays the system haptic when it flips. Session 1's probe on a device
  (2026-11-28, `public/haptic-probe.html`) found it ticks only when the person's
  own tap lands on the switch or a `<label>` for it, even a `display: none` one;
  a flip from script (`label.click()`, `input.click()`, now or after a timer)
  never does. So the haptic cannot be fired; the tap has to land on a label.

  Put this BESIDE the control, inside a `position: relative` wrapper, not inside
  a `<button>` (a label is interactive content, which a button may not hold).
  It lays a transparent label over the wrapper for a switch that is never
  rendered; the tap lands on the label, the switch flips and ticks, and `tap`
  is emitted so the control can do what its own click would have done.

  Keep it MOUNTED through the tap: use `idle`, not `v-if`, for a state where a
  tap should do nothing. The label's listeners run first, and Vue's re-render
  runs in the microtask after them, before the label hands the click to its
  switch; a `v-if` that drops the switch there means it never flips (checked in
  the pane, session 9: zero clicks reached the switch until this changed).

  Only under `pointer: coarse`. With a mouse the label is not drawn, so the
  control keeps its own hover and click. Keys go to the control and never reach
  the label. Snaps, detents and swipes land after the finger lifts, so they
  cannot tick on iOS at all. The tick follows the phone's System Haptics
  setting, not Reduce Motion (which `useHaptic()` honours).
-->
<script setup lang="ts">
defineProps<{
  /** Leave the control's own pointer handling alone (the selected segment). */
  idle?: boolean;
}>();
const emit = defineEmits<{ tap: [] }>();
const id = useId();
</script>

<template>
  <input :id="id" type="checkbox" switch class="haptic-tick__switch" tabindex="-1" aria-hidden="true" @click.stop />
  <label :for="id" class="haptic-tick" :class="{ 'haptic-tick--idle': idle }" aria-hidden="true" @click="emit('tap')" />
</template>

<style scoped>
.haptic-tick__switch,
.haptic-tick {
  display: none;
}
@media (pointer: coarse) {
  .haptic-tick {
    display: block;
    position: absolute;
    inset: 0;
    z-index: 2;
    border-radius: inherit;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .haptic-tick--idle {
    pointer-events: none;
  }
}
</style>
