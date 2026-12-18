<script setup lang="ts">
// Appearance (Liquid Glass v2, P2; plan decisions 6 and 9):
//   Appearance — Light, Dark or Auto (follows the device). On the account.
//   Tint — On washes every glass pane in the person's colour and shows the
//     swatches (the first is the community's own colour). Off, the default, is
//     neutral glass. On the account, with the app prefs.
//   Adapt to photos — floating controls change to stay readable over a photo.
//     On the account (default on).
//   Glass — Full, Simple or Solid, per device. Solid is what Reduce
//     Transparency and Increase Contrast give where the device reports them;
//     iOS reports neither to a page, so this is the way to get them there.
import { TINT_SWATCHES, swatchAccent, type TintSwatchId } from "#core/shared/branding/accent";
import type { AppearanceMode } from "#core/app/composables/useAppearance";

const { mode, isDark, setMode, tintOn, tintSwatch, communityColor, setTintOn, setTintSwatch, adapt, setAdapt } =
  useAppearance();
const { glass, setGlass } = useGlass();
import type { GlassMode } from "#core/shared/a11y/solid-surfaces";

const GLASS = [
  { value: "full", label: "Full" },
  { value: "simple", label: "Simple" },
  { value: "solid", label: "Solid" },
];
const GLASS_NOTE: Record<GlassMode, string> = {
  full: "Blur, a light that moves, and bent edges. This device only.",
  simple: "Blur only: the light stays still and edges are not bent. This device only.",
  solid: "No glass: opaque, with clear edges. This device only.",
};

const MODES = [
  { value: "light", label: "Light", icon: "lucide:sun" },
  { value: "dark", label: "Dark", icon: "lucide:moon" },
  { value: "system", label: "Auto", icon: "lucide:sun-moon" },
];

// Each swatch drawn in the ink it will paint in this mode, so what you pick is
// what the buttons become.
const swatches = computed(() =>
  TINT_SWATCHES.map((s) => {
    const ink = swatchAccent(s.id, communityColor.value).ink[isDark.value ? "dark" : "light"];
    return { id: s.id, label: s.id === "community" ? "Community colour" : s.label, color: `hsl(${ink.h} ${ink.s}% ${ink.l}%)` };
  }),
);

const swatchEls = ref<HTMLElement[]>([]);
function onSwatchKey(e: KeyboardEvent, i: number) {
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  e.preventDefault();
  const n = swatches.value.length;
  const next = (i + step + n) % n;
  setTintSwatch(swatches.value[next]!.id as TintSwatchId);
  swatchEls.value[next]?.focus();
}
</script>

<template>
  <div class="appearance">
    <p class="type-micro appearance__heading" id="appearance-mode-label">Appearance</p>
    <AppSegmentedControl
      :model-value="mode"
      :items="MODES"
      size="sm"
      fill
      label="Appearance"
      @update:model-value="(v) => setMode(v as AppearanceMode)"
    />

    <div class="appearance__toggle" @click="setTintOn(!tintOn)">
      <Icon name="lucide:droplet" class="appearance__toggle-icon" />
      <span class="appearance__toggle-body">
        <span class="type-body t-text">Tint</span>
        <span class="type-meta t-text-muted">{{ tintOn ? "Glass carries your colour." : "Neutral glass." }}</span>
      </span>
      <AppSwitch :model-value="tintOn" aria-label="Tint" @update:model-value="setTintOn" @click.stop />
    </div>

    <div v-if="tintOn" class="appearance__swatches" role="radiogroup" aria-label="Tint colour">
      <!-- allow-raw-button: a radio in the tint row, a colour dot with roving tabindex -->
      <button
        v-for="(s, i) in swatches"
        :key="s.id"
        :ref="(el) => { if (el) swatchEls[i] = el as HTMLElement }"
        type="button"
        role="radio"
        class="appearance__swatch"
        :class="{ 'appearance__swatch--on': tintSwatch === s.id }"
        :style="{ '--swatch': s.color }"
        :aria-checked="tintSwatch === s.id"
        :aria-label="s.label"
        :title="s.label"
        :tabindex="tintSwatch === s.id ? 0 : -1"
        @click="setTintSwatch(s.id as TintSwatchId)"
        @keydown="onSwatchKey($event, i)"
      >
        <Icon v-if="s.id === 'community'" name="lucide:house" class="appearance__swatch-icon" aria-hidden="true" />
        <!-- 44px for a finger; both pseudo-elements already draw the dot and ring. -->
        <span class="appearance__swatch-hit" aria-hidden="true" />
      </button>
    </div>

    <div class="appearance__toggle" @click="setAdapt(!adapt)">
      <Icon name="lucide:image" class="appearance__toggle-icon" />
      <span class="appearance__toggle-body">
        <span class="type-body t-text">Adapt to photos</span>
        <span class="type-meta t-text-muted">{{
          adapt ? "Controls over a photo change to stay readable." : "Controls keep one look over photos."
        }}</span>
      </span>
      <AppSwitch :model-value="adapt" aria-label="Adapt to photos" @update:model-value="setAdapt" @click.stop />
    </div>

    <p class="type-micro appearance__heading" data-appearance-glass>Glass</p>
    <AppSegmentedControl
      :model-value="glass"
      :items="GLASS"
      size="sm"
      fill
      label="Glass"
      @update:model-value="(v) => setGlass(v as GlassMode)"
    />
    <p class="type-meta t-text-muted" aria-live="polite">{{ GLASS_NOTE[glass] }}</p>
  </div>
</template>

<style scoped>
.appearance {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.25rem 0;
}
.appearance__heading {
  margin-top: 0.25rem;
}
.appearance__toggle {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.25rem 0;
  cursor: pointer;
}
.appearance__toggle-icon {
  width: 1rem;
  height: 1rem;
  color: var(--theme-text-secondary);
  flex-shrink: 0;
}
.appearance__toggle-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
/* One row of six in the narrowest home (the account menu, ~250px): each
   target takes a sixth, up to 44px, and the dot sits 8px inside it, so the
   ring of the chosen one shares the dot's centre and the dots never move. */
.appearance__swatches {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 2.75rem));
  justify-content: space-between;
  padding-bottom: 0.25rem;
}
.appearance__swatch {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 1;
  border-radius: 9999px;
  background: transparent;
}
.appearance__swatch::before {
  content: "";
  position: absolute;
  inset: 0.5rem;
  border-radius: 9999px;
  background: var(--swatch);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--theme-text-primary) 12%, transparent);
}
.appearance__swatch--on::after {
  content: "";
  position: absolute;
  inset: 0.125rem;
  border-radius: 9999px;
  box-shadow: 0 0 0 2px var(--swatch);
}
.appearance__swatch:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 0;
}
.appearance__swatch-icon {
  position: relative;
  width: 0.875rem;
  height: 0.875rem;
  color: var(--theme-button-text);
}
.appearance__swatch-hit {
  display: none;
}
/* Taller and wider targets under a finger, drawn the same. */
@media (pointer: coarse) {
  .appearance__swatch-hit {
    display: block;
    position: absolute;
    top: 50%;
    left: 50%;
    width: 44px;
    height: 44px;
    transform: translate(-50%, -50%);
  }
  /* The control scrolls sideways when crowded, which would clip the taller
     target; three filled items never need to. */
  .appearance :deep(.segmented) {
    overflow: visible;
  }
  .appearance :deep(.segmented__item)::after {
    content: "";
    position: absolute;
    top: 50%;
    left: 0;
    width: 100%;
    height: 44px;
    transform: translateY(-50%);
  }
}
</style>
