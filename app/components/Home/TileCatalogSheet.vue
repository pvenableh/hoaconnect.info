<!--
  HomeTileCatalogSheet — "Add a tile" (docs/plan-home-hybrid.md (b)): the
  catalog for the person's hats on AppBottomSheet. Each row says what the tile
  is and offers `Add`, or says `Added ✓`. At the cap (6) every Add is disabled
  and the sheet says "Remove one to add another".

  Locked rows (`entry.locked`, which `tilesFor` only produces for an admin, the
  person who pays) are greyed with what unlocks them and a link to it (See
  plans, Turn on payments). Residents and the board never see one.

  Slot `preview` (`{ def }`): an optional tiny preview at the row's end.
-->
<script setup lang="ts">
import { TILE_CAP, type CatalogEntry, type TileKey } from "#core/shared/home/tiles";

const props = withDefaults(
  defineProps<{
    open: boolean;
    /** `offer.catalog` from useHomeTiles / tilesFor. */
    catalog: CatalogEntry[];
    /** The tiles on the home now. */
    tiles: readonly string[];
    atCap?: boolean;
  }>(),
  { atCap: false },
);
const emit = defineEmits<{ "update:open": [value: boolean]; add: [key: TileKey] }>();
defineSlots<{ preview?: (props: { def: CatalogEntry["def"] }) => unknown }>();

const { buildOrgPath } = useOrgNavigation();

const full = computed(() => props.atCap || props.tiles.length >= TILE_CAP);
const added = (key: string) => props.tiles.includes(key);
const summary = computed(() => {
  const n = props.tiles.length;
  return `${n} of ${TILE_CAP} tiles. Saved to your account, so they follow you to your other devices.`;
});
</script>

<template>
  <AppBottomSheet
    :open="open"
    title="Add a tile"
    :description="summary"
    :confirm-discard="false"
    close-button
    @update:open="emit('update:open', $event)"
  >
    <p v-if="full" class="type-meta tile-catalog__full" data-tile-cap>Remove one to add another.</p>
    <ul class="tile-catalog" aria-label="Tiles">
      <li
        v-for="entry in catalog"
        :key="entry.def.key"
        class="tile-catalog__row"
        :class="{ 'tile-catalog__row--locked': entry.locked }"
        :data-tile-key="entry.def.key"
      >
        <span class="tile-catalog__text">
          <span class="type-card">{{ entry.def.label }}</span>
          <span class="type-meta">{{ entry.locked && entry.def.unlock ? entry.def.unlock.reason : entry.def.blurb }}</span>
        </span>
        <span v-if="$slots.preview && !entry.locked" class="tile-catalog__preview" aria-hidden="true">
          <slot name="preview" :def="entry.def" />
        </span>

        <AppButton
          v-if="entry.locked && entry.def.unlock"
          as-child
          variant="outline"
          size="sm"
        >
          <NuxtLink :to="buildOrgPath(entry.def.unlock.path)" data-tile-unlock @click="emit('update:open', false)">
            {{ entry.def.unlock.action }}
          </NuxtLink>
        </AppButton>
        <span v-else-if="added(entry.def.key)" class="type-meta tile-catalog__added" data-tile-added>Added ✓</span>
        <AppButton
          v-else-if="!entry.locked"
          type="button"
          variant="secondary"
          size="sm"
          :disabled="full"
          :aria-label="`Add ${entry.def.label}`"
          data-tile-add-key
          @click="emit('add', entry.def.key)"
        >
          Add
        </AppButton>
      </li>
    </ul>
  </AppBottomSheet>
</template>

<style scoped>
.tile-catalog {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}
.tile-catalog__full {
  margin-bottom: 0.5rem;
}
.tile-catalog__row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding: 8px 0;
}
.tile-catalog__row + .tile-catalog__row {
  border-top: 0.5px solid var(--theme-border-primary);
}
.tile-catalog__row--locked .tile-catalog__text {
  opacity: 0.6;
}
.tile-catalog__text {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
}
.tile-catalog__preview {
  flex: 0 0 auto;
  width: 64px;
}
.tile-catalog__added {
  flex: 0 0 auto;
  padding-inline: 0.5rem;
}
</style>
