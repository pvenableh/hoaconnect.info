<!--
  PageBuilderLiveBlockEditor — a live block's settings in the page editor
  (docs/spec-pages.md, "PageBlock"; Decided 1): an optional heading and the
  record it names, picked from the record's own list as the editor sees it.

    decision   a decision (drafts render nothing until they open)
    ideas      a category or every idea, how many (3–12), newest or most supported
    documents  a category or a folder of the library, how many (1–20)
    space_map  a map

  The block names the record, never copies it: viewers see it resolved for
  them by the record's own rule. Edits the block in place.
-->
<script setup lang="ts">
import {
  MAX_BLOCK_HEADING_LENGTH,
  MAX_DOCUMENTS_LIMIT,
  MAX_IDEAS_LIMIT,
  MIN_DOCUMENTS_LIMIT,
  MIN_IDEAS_LIMIT,
  type PageLiveBlock,
} from "#core/shared/pages/blocks";
import type { PageBlockSource, PageBlockSources } from "#core/app/composables/usePages";

const props = defineProps<{ block: PageLiveBlock; sources: PageBlockSources; loading?: boolean }>();

const b = computed(() => props.block as any);
const NONE = "__none";
const ALL = "__all";

/** The picked id with the select's sentinel for "nothing picked". */
const pick = (field: string, empty = NONE) =>
  computed<string>({
    get: () => (b.value[field] ? String(b.value[field]) : empty),
    set: (v) => {
      b.value[field] = v === NONE || v === ALL ? null : v;
    },
  });
const pollId = pick("pollId");
const mapId = pick("mapId");
const ideaCategory = pick("categoryId", ALL);

// Documents: one source, a category or a folder (the folder wins on save).
const docSource = ref<"category" | "folder">(props.block.type === "documents" && props.block.folderId ? "folder" : "category");
const docCategory = pick("categoryId");
const docFolder = pick("folderId");
watch(docSource, (s) => {
  if (s === "category") b.value.folderId = null;
  else b.value.categoryId = null;
});

const limitText = computed({
  get: () => String(b.value.limit ?? ""),
  set: (v: string) => {
    const n = Number(v);
    if (Number.isInteger(n)) b.value.limit = n;
  },
});
const limits = computed(() =>
  props.block.type === "ideas" ? [MIN_IDEAS_LIMIT, MAX_IDEAS_LIMIT] : [MIN_DOCUMENTS_LIMIT, MAX_DOCUMENTS_LIMIT]
);

/** A picked record the list no longer offers (gone, or the editor can't see it) still shows. */
function withPicked(list: PageBlockSource[], id: string | null | undefined): PageBlockSource[] {
  if (!id || list.some((s) => s.id === id)) return list;
  return [...list, { id, label: "A record you can't see here", hint: null }];
}
const pollOptions = computed(() => withPicked(props.sources.polls, b.value.pollId));
const mapOptions = computed(() => withPicked(props.sources.maps, b.value.mapId));
const ideaOptions = computed(() => withPicked(props.sources.ideaCategories, b.value.categoryId));
const docCategoryOptions = computed(() => withPicked(props.sources.documentCategories, b.value.categoryId));
const docFolderOptions = computed(() => withPicked(props.sources.documentFolders, b.value.folderId));

const failedHere = computed(() => {
  const key: Record<string, string[]> = {
    decision: ["decisions"],
    ideas: ["idea categories"],
    documents: ["document categories", "document folders"],
    space_map: ["maps"],
  };
  return props.sources.failed.filter((f) => key[props.block.type]?.includes(f));
});
</script>

<template>
  <div class="grid gap-3">
    <div class="grid gap-1.5">
      <Label :for="`live-heading-${block.id}`">Heading</Label>
      <AppInput
        :id="`live-heading-${block.id}`"
        v-model="b.heading"
        :maxlength="MAX_BLOCK_HEADING_LENGTH"
        placeholder="Leave empty to use the record's own title"
      />
    </div>

    <!-- Decision -->
    <div v-if="block.type === 'decision'" class="grid gap-1.5">
      <Label>Decision</Label>
      <Select v-model="pollId">
        <AppSelectTrigger aria-label="Decision" data-testid="live-pick-decision"><SelectValue /></AppSelectTrigger>
        <AppSelectContent>
          <SelectItem :value="NONE">Choose a decision</SelectItem>
          <SelectItem v-for="p in pollOptions" :key="p.id" :value="p.id">
            {{ p.label }}<span v-if="p.hint" class="t-text-muted"> · {{ p.hint }}</span>
          </SelectItem>
        </AppSelectContent>
      </Select>
      <p class="text-xs t-text-muted">
        Each member sees it as on the decision's own page: a decision for owners shows nothing to a tenant, and results
        follow the decision's results rule. A draft shows nothing until it opens.
      </p>
    </div>

    <!-- Ideas -->
    <template v-else-if="block.type === 'ideas'">
      <div class="grid gap-1.5">
        <Label>Category</Label>
        <Select v-model="ideaCategory">
          <AppSelectTrigger aria-label="Idea category" data-testid="live-pick-ideas"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">Every category</SelectItem>
            <SelectItem v-for="c in ideaOptions" :key="c.id" :value="c.id">
              {{ c.label }}<span v-if="c.hint" class="t-text-muted"> · {{ c.hint }}</span>
            </SelectItem>
          </AppSelectContent>
        </Select>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div class="grid gap-1.5">
          <Label :for="`live-limit-${block.id}`">How many</Label>
          <AppInput :id="`live-limit-${block.id}`" v-model="limitText" type="number" :min="limits[0]" :max="limits[1]" />
        </div>
        <div class="grid gap-1.5">
          <Label>Order</Label>
          <Select v-model="b.sort">
            <AppSelectTrigger aria-label="Order"><SelectValue /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem value="new">Newest</SelectItem>
              <SelectItem value="supported">Most supported</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
      </div>
      <p class="text-xs t-text-muted">The ideas each member would see on the board, {{ limits[0] }}–{{ limits[1] }} of them, with a link to the board and to share an idea.</p>
    </template>

    <!-- Documents -->
    <template v-else-if="block.type === 'documents'">
      <div class="grid gap-1.5">
        <Label>From</Label>
        <AppSegmentedControl
          v-model="docSource"
          :items="[
            { value: 'category', label: 'A category', icon: 'lucide:tag' },
            { value: 'folder', label: 'A folder', icon: 'lucide:folder' },
          ]"
          size="sm"
          fill
          label="Documents from"
        />
      </div>
      <div v-if="docSource === 'category'" class="grid gap-1.5">
        <Label>Category</Label>
        <Select v-model="docCategory">
          <AppSelectTrigger aria-label="Document category" data-testid="live-pick-doc-category"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="NONE">Choose a category</SelectItem>
            <SelectItem v-for="c in docCategoryOptions" :key="c.id" :value="c.id">{{ c.label }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>
      <div v-else class="grid gap-1.5">
        <Label>Folder</Label>
        <Select v-model="docFolder">
          <AppSelectTrigger aria-label="Document folder" data-testid="live-pick-doc-folder"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="NONE">Choose a folder</SelectItem>
            <SelectItem v-for="f in docFolderOptions" :key="f.id" :value="f.id">
              <span v-if="f.hint" class="t-text-muted">{{ f.hint }} › </span>{{ f.label }}
            </SelectItem>
          </AppSelectContent>
        </Select>
        <p class="text-xs t-text-muted">Only documents directly in this folder, not in its subfolders.</p>
      </div>
      <div class="grid gap-1.5 max-w-[10rem]">
        <Label :for="`live-limit-${block.id}`">How many</Label>
        <AppInput :id="`live-limit-${block.id}`" v-model="limitText" type="number" :min="limits[0]" :max="limits[1]" />
      </div>
      <p class="text-xs t-text-muted">The published documents in it, newest first, each opening on the Documents page.</p>
    </template>

    <!-- Space map -->
    <div v-else-if="block.type === 'space_map'" class="grid gap-1.5">
      <Label>Map</Label>
      <Select v-model="mapId">
        <AppSelectTrigger aria-label="Map" data-testid="live-pick-map"><SelectValue /></AppSelectTrigger>
        <AppSelectContent>
          <SelectItem :value="NONE">Choose a map</SelectItem>
          <SelectItem v-for="m in mapOptions" :key="m.id" :value="m.id">{{ m.label }}</SelectItem>
        </AppSelectContent>
      </Select>
      <p class="text-xs t-text-muted">
        Each member sees the map as on their Spaces page: their own spaces highlighted, every other space a blank shape.
        A member with no space on it doesn't see the block.
      </p>
    </div>

    <p v-if="loading" class="text-xs t-text-muted">Loading the list…</p>
    <p v-else-if="failedHere.length" class="text-xs text-destructive" role="alert">
      The {{ failedHere.join(" and ") }} couldn't be read for you, so the list is empty.
    </p>
  </div>
</template>
