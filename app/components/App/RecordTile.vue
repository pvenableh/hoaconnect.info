<!--
  AppRecordTile — a Record tile (plan §3.5): a thing you open (a unit, a vendor,
  a project) as one solid card.

  The WHOLE tile is the link (the title's anchor is stretched over it), so there
  are no footer buttons. Edit and Delete live in the overflow menu: pass
  <DropdownMenuItem>s in the `#menu` slot and the ⋯ button appears; leave the slot
  out and the tile has no menu. It shows what you would open it to learn: a title,
  an optional second line (who), a meta line (their role), an optional figure
  (a balance) and a status dot — the dot's meaning is always spelled in text for
  assistive tech via `statusLabel`.

  The material is `.ios-card` (one token set, earnest-ui.css) with `.card-press`,
  so it sinks on press and springs back.
-->
<script setup lang="ts">
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

defineProps<{
  /** Where the tile opens. */
  to: string;
  title: string;
  /** The second line, e.g. who lives here. */
  subtitle?: string;
  /** A quiet third line, e.g. "Owner" or "Tenant". */
  meta?: string;
  /** A figure the record is judged by, e.g. a balance. Omit when there is nothing to say. */
  figure?: { label: string; value: string; tone?: "default" | "bad" };
  status?: "ok" | "warn" | "bad" | "neutral";
  /** What the dot means, in words ("Active"). Required when `status` is set. */
  statusLabel?: string;
  /** The ⋯ button's accessible name. */
  menuLabel?: string;
}>();

const slots = useSlots();
</script>

<template>
  <div class="record-tile ios-card card-press">
    <div class="record-tile__top">
      <span class="record-tile__title type-section">
        <span
          v-if="status"
          class="status-dot"
          :class="`status-dot--${status}`"
          role="img"
          :aria-label="statusLabel"
        />
        <NuxtLink :to="to" class="record-tile__link">{{ title }}</NuxtLink>
      </span>
      <DropdownMenu v-if="slots.menu">
        <DropdownMenuTrigger
          class="record-tile__more"
          :aria-label="menuLabel ?? `More actions for ${title}`"
          data-no-press
        >
          <Icon name="lucide:ellipsis" class="size-4" />
        </DropdownMenuTrigger>
        <AppDropdownMenuContent align="end" class="w-40">
          <slot name="menu" />
        </AppDropdownMenuContent>
      </DropdownMenu>
    </div>

    <div v-if="subtitle || meta" class="record-tile__who">
      <p v-if="subtitle" class="type-card truncate">{{ subtitle }}</p>
      <p v-if="meta" class="type-meta truncate">{{ meta }}</p>
    </div>

    <p
      v-if="figure"
      class="record-tile__figure type-meta"
      :class="{ 'record-tile__figure--bad': figure.tone === 'bad' }"
    >
      <span>{{ figure.label }}</span>
      <span class="record-tile__value">{{ figure.value }}</span>
    </p>
  </div>
</template>

<style scoped>
.record-tile {
  position: relative;
  display: grid;
  gap: 0.5rem;
  align-content: start;
  padding: calc(var(--card-inset) + 0.25rem);
}
.record-tile__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
.record-tile__title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}
/* The stretched link: its box covers the whole tile; the menu sits above it. */
.record-tile__link {
  color: inherit;
  text-decoration: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.record-tile__link::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: var(--card-radius);
}
.record-tile__link:focus-visible {
  outline: none;
}
.record-tile__link:focus-visible::after {
  outline: 2px solid hsl(var(--app-accent-h) var(--app-accent-s) var(--app-accent-l));
  outline-offset: 2px;
}
.record-tile__more {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  margin: -0.25rem -0.25rem -0.25rem 0;
  border-radius: 999px;
  color: var(--theme-text-muted);
}
.record-tile__more:hover,
.record-tile__more[data-state="open"] {
  background: color-mix(in srgb, var(--theme-text-primary) 8%, transparent);
}
.record-tile__who {
  min-width: 0;
}
/* Concentric: the chip's radius is the card's minus the inset it sits in. */
.record-tile__figure {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.3rem 0.5rem;
  border-radius: var(--card-radius-inner);
  background: color-mix(in srgb, var(--theme-text-primary) 6%, transparent);
}
.record-tile__value {
  font-variant-numeric: tabular-nums;
  color: var(--theme-text-primary);
}
.record-tile__figure--bad .record-tile__value {
  color: var(--destructive);
  font-weight: 600;
}
</style>
