<script setup lang="ts">
// Chooses a folder of the community's file library by name. The model is the
// folder's id, which is never shown; null means none was chosen.
// The library itself and its private folders (records, what people attached to
// messages) are not offered: the public gallery never shows them.
import { isPrivateLibraryFolder } from "#core/shared/landing/gallery-folders";
import type { StorageFolder } from "#core/app/composables/useOrgStorage";

const model = defineModel<string | null>({ default: null });
const storage = useOrgStorage();

type Crumb = { id: string; name: string };
const chosenPath = ref<Crumb[]>([]);
const missing = ref(false);
const browsing = ref(false);
const loading = ref(false);
const failed = ref(false);
const atRoot = ref(true);
const crumbs = ref<Crumb[]>([]);
const folders = ref<StorageFolder[]>([]);
const photos = ref(0);

const here = computed(() => crumbs.value.at(-1));
/** The library itself is "Files"; its stored name is the community's own. */
const crumbName = (c: Crumb, i: number) => (i === 0 ? "Files" : c.name);
const chosenName = computed(() => chosenPath.value.slice(1).map((c) => c.name).join(" / "));

// The button just pressed goes away with the list it was in, so the keyboard
// is handed to the chooser itself instead of the top of the page.
const box = ref<HTMLElement | null>(null);
const keepFocus = () => nextTick(() => box.value?.focus({ preventScroll: true }));
async function browse(folderId: string | null) {
  await open(folderId);
  await keepFocus();
}

let asked = 0;
async function open(folderId: string | null) {
  const mine = ++asked;
  browsing.value = true;
  loading.value = true;
  failed.value = false;
  try {
    const res = await storage.list({ folderId, scope: "library" });
    if (mine !== asked) return;
    atRoot.value = res.isRoot ?? !folderId;
    crumbs.value = res.breadcrumb ?? [];
    folders.value = (res.folders ?? []).filter((f) => !atRoot.value || !isPrivateLibraryFolder(f.name));
    photos.value = res.files.filter((f) => f.type?.startsWith("image/")).length;
  } catch {
    if (mine === asked) failed.value = true;
  } finally {
    if (mine === asked) loading.value = false;
  }
}

/** The stored folder's name. One that can't be read while the library can is gone. */
async function readChosen() {
  missing.value = false;
  chosenPath.value = [];
  const id = model.value;
  if (!id) return void open(null);
  try {
    const path = (await storage.list({ folderId: id, scope: "library", limit: 1 })).breadcrumb ?? [];
    if (model.value === id) chosenPath.value = path;
  } catch {
    await open(null);
    if (model.value === id) missing.value = !failed.value;
  }
}
onMounted(readChosen);

function choose() {
  if (!here.value || atRoot.value) return;
  chosenPath.value = [...crumbs.value];
  missing.value = false;
  browsing.value = false;
  model.value = here.value.id;
  void keepFocus();
}
</script>

<template>
  <div ref="box" role="group" aria-label="Photo folder" tabindex="-1" class="space-y-3 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <div v-if="model && !missing" class="flex items-center gap-3 rounded-lg border t-border px-3 py-2">
      <Icon name="lucide:folder" class="size-5 shrink-0 t-text-accent" />
      <p class="min-w-0 flex-1 truncate text-sm font-medium t-text" data-testid="chosen-folder">{{ chosenName || "Your chosen folder" }}</p>
      <AppButton v-if="!browsing" type="button" variant="outline" size="sm" @click="browse(null)">Change</AppButton>
      <AppButton v-else type="button" variant="ghost" size="sm" @click="browsing = false; keepFocus()">Keep this one</AppButton>
    </div>
    <p v-if="missing" class="text-sm text-destructive" role="alert">The folder you chose is no longer there. Choose another one.</p>

    <div v-if="browsing" class="rounded-lg border t-border" :aria-busy="loading">
      <nav aria-label="Folders" class="flex flex-wrap items-center gap-1 border-b t-border px-2 py-1.5">
        <template v-for="(c, i) in crumbs" :key="c.id">
          <Icon v-if="i" name="lucide:chevron-right" class="size-3.5 t-text-muted" />
          <AppButton type="button" variant="ghost" size="sm" :disabled="i === crumbs.length - 1" @click="browse(i ? c.id : null)">{{ crumbName(c, i) }}</AppButton>
        </template>
        <span v-if="!crumbs.length" class="px-2 text-sm t-text-muted">Files</span>
      </nav>

      <div v-if="failed" class="flex items-center justify-between gap-3 p-3">
        <p class="text-sm text-destructive" role="alert">Your files could not be opened.</p>
        <AppButton type="button" variant="outline" size="sm" @click="browse(null)">Try again</AppButton>
      </div>
      <p v-else-if="loading && !crumbs.length" class="p-3 text-sm t-text-muted">Opening your files…</p>
      <template v-else>
        <ul v-if="folders.length" class="max-h-64 overflow-y-auto p-1">
          <li v-for="f in folders" :key="f.id">
            <AppButton type="button" variant="ghost" class="min-h-[44px] w-full justify-start gap-2" @click="browse(f.id)">
              <Icon name="lucide:folder" class="size-4 shrink-0 t-text-muted" />
              <span class="min-w-0 flex-1 truncate text-left">{{ f.name }}</span>
              <Icon name="lucide:chevron-right" class="size-4 shrink-0 t-text-muted" />
            </AppButton>
          </li>
        </ul>
        <p v-else class="p-3 text-sm t-text-muted">No folders inside this one.</p>
        <div v-if="!atRoot && here" class="flex flex-wrap items-center justify-between gap-2 border-t t-border p-3">
          <p class="text-sm t-text-muted">{{ photos }} {{ photos === 1 ? "photo" : "photos" }} here</p>
          <AppButton type="button" size="sm" :disabled="loading" data-testid="use-folder" @click="choose">Use {{ here.name }}</AppButton>
        </div>
      </template>
    </div>
    <p class="text-xs t-text-muted">
      Every photo in the folder, and in any folder inside it, shows on your public site. Photos you add later appear on their own.
    </p>
  </div>
</template>
