<script setup lang="ts">
// Inline editor for a written section: what it says, its lists and photos. The
// design follows the kind of section (docs/plan-public-site-match.md §4); the
// few overrides sit in a closed Fine tune group. Binds the block in place, so
// every change reaches the live preview. Edits `lists` only: the older
// `features` fields are written from it when the config is normalized.
import { MAX_CONTENT_LINKS, MAX_LISTS_PER_BLOCK, listColumns, type LandingBlock } from "#core/shared/utils/landing";
import { CONTENT_KINDS, applyContentKind, contentKind, itemsForLook, lookHasIcons, photoLimit, type ContentKind } from "#core/shared/landing/section-kinds";
import { pullBullets } from "#core/shared/landing/paste";
import { iconFor } from "#core/shared/landing/icons";
import { useOptionalLandingBuilderContext } from "#core/app/composables/useLandingBuilder";

const props = withDefaults(
  defineProps<{
    block: LandingBlock;
    /** The landing: a menu link, and numbers that follow the order. A page's sections have neither (false). */
    menuLink?: boolean;
  }>(),
  { menuLink: true }
);
const b = computed(() => props.block);
const ctx = useOptionalLandingBuilderContext();
const id = useId();

const lists = computed({ get: () => b.value.lists ?? [], set: (v) => (b.value.lists = v) });
const photos = computed({ get: () => b.value.images ?? [], set: (v) => (b.value.images = v) });
const stats = computed({ get: () => b.value.stats ?? [], set: (v) => (b.value.stats = v) });

// ── Kind ────────────────────────────────────────────────────────────────────
const kind = computed(() => contentKind(b.value));
const kindText = computed(() => CONTENT_KINDS.find((k) => k.kind === kind.value)!);
const choosing = ref(false);
function setKind(next: ContentKind) {
  applyContentKind(b.value, next);
  choosing.value = false;
}

// ── Lines typed as bullets ──────────────────────────────────────────────────
const bullets = computed(() => pullBullets(b.value.body));
/** The list they go in: an empty one already here, else a new one. */
const emptyList = computed(() => lists.value.find((l) => l.items.every((x) => !x.text.trim() && !x.title?.trim())));
const canTurn = computed(() => !!bullets.value && (!!emptyList.value || lists.value.length < MAX_LISTS_PER_BLOCK));
function turnIntoList() {
  const found = bullets.value;
  if (!found) return;
  const items = found.items.map((text) => ({ text }));
  const into = emptyList.value;
  if (into) into.items = itemsForLook(items, into.look).map((x, n) => (lookHasIcons(into.look) ? { ...x, icon: iconFor(found.items[n]!) } : x));
  else lists.value = [...lists.value, { look: "bullets", items }];
  b.value.body = found.body;
}

// ── Numbers (the stat band) ─────────────────────────────────────────────────
const addStat = () => (stats.value = [...stats.value, { value: "", unit: "", label: "" }]);

// ── Fine tune ───────────────────────────────────────────────────────────────
const beside = computed(() => b.value.layout === "text-image" || b.value.layout === "image-text");
const photoPlace = computed(() => b.value.layout as string);
const PLACES = [
  ["text-image", "Right of the words"],
  ["image-text", "Left of the words"],
  ["image-below", "Under the words, wide"],
] as const;
const canPlacePhoto = computed(() => (beside.value || b.value.layout === "image-below") && !b.value.full_width);
function setNumber(value: string | number) {
  ctx?.builder.pinnedNumbers.add(b.value.id);
  b.value.number_label = String(value);
}
const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
</script>

<template>
  <div class="space-y-4">
    <!-- Kind -->
    <div class="space-y-2">
      <div class="flex items-center gap-3">
        <LandingBuilderSketch :kind="kind" class="w-14 shrink-0 rounded border t-border t-text" />
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium t-text">{{ kindText.label }}</p>
          <p class="text-xs t-text-muted">{{ kindText.hint }}</p>
        </div>
        <AppButton type="button" variant="outline" size="sm" :aria-expanded="choosing" @click="choosing = !choosing">{{ choosing ? "Close" : "Change" }}</AppButton>
      </div>
      <LandingBuilderKindGrid v-if="choosing" :kinds="CONTENT_KINDS" :current="kind" @pick="setKind($event as ContentKind)" />
    </div>

    <!-- Words -->
    <p v-if="b.continues" class="text-sm t-text-muted">Joined to the section above, so it has no label of its own.</p>
    <div v-else-if="kind !== 'intro' || b.category" class="space-y-1.5">
      <Label :for="`${id}-label`">Label</Label>
      <AppInput :id="`${id}-label`" v-model="b.category" placeholder="Location" />
      <p class="text-xs t-text-muted">A word or two beside the section.{{ menuLink ? " Its number follows the order." : "" }}</p>
    </div>
    <div class="space-y-1.5">
      <Label :for="`${id}-title`">Title</Label>
      <AppInput :id="`${id}-title`" v-model="b.title" placeholder="Steps from the beach" />
    </div>
    <div class="space-y-1.5">
      <Label :for="`${id}-subtitle`">Subtitle</Label>
      <AppInput :id="`${id}-subtitle`" v-model="b.eyebrow" placeholder="Optional" />
    </div>
    <div class="space-y-1.5">
      <Label :for="`${id}-body`">Words</Label>
      <AppTextarea :id="`${id}-body`" v-model="b.body" rows="4" placeholder="Tell visitors about it." />
      <div v-if="canTurn" class="flex flex-wrap items-center gap-2" role="status">
        <span class="text-sm t-text-muted">{{ bullets!.items.length }} of these lines look like a list.</span>
        <AppButton type="button" variant="outline" size="sm" data-testid="turn-into-list" @click="turnIntoList">Turn these lines into a list</AppButton>
      </div>
    </div>

    <!-- Numbers -->
    <div v-if="kind === 'numbers'" class="space-y-2">
      <p class="text-sm font-medium t-text">Numbers</p>
      <LandingBuilderRows v-model="stats" noun="number" :name-of="(s) => `${s.value} ${s.label}`">
        <template #default="{ item, index }">
          <LandingBuilderIconPicker v-model="item.icon" :text="`${item.unit ?? ''} ${item.label}`" />
          <div class="grid min-w-0 flex-1 grid-cols-[4rem_5rem_minmax(0,1fr)] gap-1.5">
            <AppInput v-model="item.value" placeholder="6" :aria-label="`Number ${index + 1}`" />
            <AppInput v-model="item.unit" placeholder="min" :aria-label="`Unit of number ${index + 1}`" />
            <AppInput v-model="item.label" placeholder="to the beach" :aria-label="`What number ${index + 1} means`" />
          </div>
        </template>
        <template #footer>
          <AppButton type="button" variant="outline" size="sm" data-add-row @click="addStat"><Icon name="lucide:plus" class="mr-1.5 size-4" /> Add number</AppButton>
        </template>
      </LandingBuilderRows>
    </div>

    <LandingBuilderLists v-model="lists" />
    <LandingBuilderPhotos v-if="kind !== 'numbers'" v-model="photos" :limit="photoLimit(b.layout)" @show-all="setKind('photos')" />

    <div class="space-y-1.5">
      <Label :for="`${id}-tagline`">Closing line</Label>
      <AppInput :id="`${id}-tagline`" v-model="b.tagline" placeholder="Boutique scale. Big beach lifestyle." />
    </div>
    <PageBuilderLinksField v-model="b.links" :max="MAX_CONTENT_LINKS" />

    <!-- Menu link -->
    <div v-if="menuLink" class="flex flex-wrap items-center gap-3">
      <div class="min-w-0 flex-1">
        <Label :for="`${id}-menu`">Show in the site menu</Label>
        <p class="text-xs t-text-muted">Visitors can jump straight to this section.</p>
      </div>
      <LandingBuilderIconPicker v-if="b.show_in_menu" v-model="b.menu_icon" label="Menu icon" :text="`${b.category ?? ''} ${b.title ?? ''}`" />
      <AppSwitch :id="`${id}-menu`" v-model="b.show_in_menu" />
    </div>

    <!-- Fine tune: closed, since the kind already decides all of this -->
    <details class="group rounded-lg border t-border">
      <summary class="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm t-text-secondary">
        Fine tune
        <Icon name="lucide:chevron-down" class="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div class="space-y-3 px-3 pb-3">
        <p class="text-xs t-text-muted">You can leave all of this alone. The layout is worked out for you.</p>
        <div v-if="canPlacePhoto && photos.length" class="space-y-1.5">
          <Label :for="`${id}-place`">Where the photo sits</Label>
          <select :id="`${id}-place`" v-model="b.layout" :class="selectClass">
            <option v-for="[value, text] in PLACES" :key="value" :value="value">{{ text }}</option>
          </select>
        </div>
        <div v-for="(list, i) in lists" :key="i" class="space-y-1.5">
          <Label :for="`${id}-columns-${i}`">Columns{{ lists.length > 1 ? ` in list ${i + 1}` : "" }}</Label>
          <select
            :id="`${id}-columns-${i}`"
            :value="list.columns ?? ''"
            :class="selectClass"
            @change="list.columns = Number(($event.target as HTMLSelectElement).value) || undefined"
          >
            <option value="">Automatic ({{ listColumns(list.look, list.items, photoPlace) }})</option>
            <option v-for="n in 4" :key="n" :value="n">{{ n }}</option>
          </select>
        </div>
        <div v-if="!b.continues" class="space-y-1.5">
          <Label :for="`${id}-number`">{{ menuLink ? "Fixed number" : "Number" }}</Label>
          <AppInput :id="`${id}-number`" :model-value="b.number_label" :placeholder="menuLink ? 'Automatic' : '01'" @update:model-value="setNumber" />
        </div>
        <label v-for="(img, i) in kind === 'numbers' ? [] : photos" :key="i" class="flex cursor-pointer items-center gap-2 text-sm t-text-secondary">
          <input
            type="checkbox"
            :checked="img.fit === 'contain'"
            @change="img.fit = ($event.target as HTMLInputElement).checked ? 'contain' : 'cover'"
          />
          Show all of photo {{ i + 1 }}, without cropping
        </label>
      </div>
    </details>
  </div>
</template>
