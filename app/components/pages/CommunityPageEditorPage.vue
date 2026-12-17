<script setup lang="ts">
/**
 * One page in the editor (docs/spec-pages.md, "Pages" › Editor; Decided 1–3,
 * 5, 7), for whoever edits pages: /admin/pages/:page and /manage/pages/:page.
 *
 * The landing builder's three panes for one page:
 *   - the canvas (LandingBuilderCanvas, each block a PageBuilderBlockCard),
 *     with the palette offering written blocks (content, FAQ, banner, cards,
 *     comparison) and, on a page that isn't public, the live blocks with their record pickers;
 *   - each block's editor, inline on its card;
 *   - a live preview (LandingBuilderPreview's frame around PageBuilderPreview)
 *     with "Preview as" members, owners, tenants or the board.
 * Page settings sit in a sheet. Save writes the whole page (PATCH) and shows
 * the route's sentence when refused; unsaved work is guarded.
 */
import { toast } from "vue-sonner";
import { nanoid } from "nanoid";
import {
  BuilderImagesKey,
  insertAt,
  makeKindBlock,
  type PaletteAdder,
  type PaletteBuiltin,
} from "#core/app/composables/useLandingBuilder";
import {
  DEFAULT_DOCUMENTS_LIMIT,
  DEFAULT_IDEAS_LIMIT,
  isLivePageBlock,
  type LivePageBlockType,
  type PageBlock,
  type PageLiveBlock,
} from "#core/shared/pages/blocks";
import { PAGE_PREVIEW_AUDIENCES, type PagePreviewAudience } from "#core/shared/pages/access";
import { pageNavSlotOf, pageStatusOf, pageVisibilityOf } from "#core/shared/pages/records";
import { LIVE_BLOCK_TEXT, PAGE_STATUS_TEXT, PAGE_VISIBILITY_TEXT, WRITTEN_BLOCK_TEXT } from "#core/shared/pages/labels";
import { makeWrittenBlock, pageSaveProblem, type NewWrittenBlockType } from "#core/shared/pages/editor";
import type { PageHead, PageRead, PageSettingsDraft } from "#core/app/composables/usePages";

const route = useRoute();
const router = useRouter();
const pagesApi = usePages();
const { buildOrgPath } = useOrgNavigation();
const { confirm } = useConfirm();
const { currentOrg } = await useSelectedOrg();
// Below 768 px the page is read and published, not edited (plan-ux-rollout 2.8).
const phone = usePhoneLayout();

const orgSlug = computed(() => String(route.params.slug ?? ""));
const base = computed(() => (route.path.includes("/manage/") ? "/manage/pages" : "/admin/pages"));
const listPath = computed(() => buildOrgPath(base.value));
const routeSlug = computed(() => String(route.params.page ?? ""));

// ── State ───────────────────────────────────────────────────────────────────
const loading = ref(true);
const loadError = ref<string | null>(null);
const saving = useSaving();
const saved = ref<PageHead | null>(null);
const savedBody = ref<PageBlock[]>([]);
const missing = ref<string[]>([]);
const blocks = ref<PageBlock[]>([]);
const draft = reactive<PageSettingsDraft>({
  title: "",
  pageSlug: "",
  intro: "",
  cover: null,
  visibility: "members",
  status: "draft",
  navSlot: "pages",
  navIcon: "",
});

const isPublic = computed(() => draft.visibility === "public");
const liveCount = computed(() => blocks.value.filter((b) => isLivePageBlock(b)).length);

function apply(head: PageHead, body: PageBlock[]) {
  saved.value = head;
  savedBody.value = structuredClone(body);
  blocks.value = structuredClone(body);
  draft.title = head.title;
  draft.pageSlug = head.slug;
  draft.intro = head.intro ?? "";
  draft.cover = head.cover?.id ?? null;
  draft.visibility = pageVisibilityOf(head.visibility) ?? "members";
  draft.status = pageStatusOf(head.status) ?? "draft";
  draft.navSlot = pageNavSlotOf(head.nav_slot) ?? "pages";
  draft.navIcon = head.nav_icon ?? "";
}

// ── Dirty tracking ──────────────────────────────────────────────────────────
const snapshot = () => JSON.stringify({ draft, blocks: blocks.value });
const baseline = ref("");
const dirty = computed(() => !loading.value && snapshot() !== baseline.value);
useUnsavedWork().guardUnsaved(dirty);
useLeaveWarning(dirty);

// ── Pickers ─────────────────────────────────────────────────────────────────
const { sources, loading: sourcesLoading, loaded: sourcesLoaded, load: loadSources } = usePageBlockSources();
function ensureSources() {
  if (sourcesLoaded.value || sourcesLoading.value) return;
  const org = (currentOrg.value as any)?.organization ?? null;
  const folder = org?.folder ? (typeof org.folder === "object" ? org.folder.id : org.folder) : null;
  void loadSources({ id: org?.id ?? null, folder });
}

// ── Load ────────────────────────────────────────────────────────────────────
async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    const res = await pagesApi.get(routeSlug.value);
    if (!res.canEdit || !res.body) {
      loadError.value = "You don't edit this community's pages.";
      return;
    }
    apply(res.page, res.body);
    missing.value = res.missing ?? [];
    await nextTick();
    baseline.value = snapshot();
    if (liveCount.value) ensureSources();
    void loadPreview();
  } catch (e) {
    loadError.value = pageErrorOf(e, "The page could not be loaded.").message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

// ── Images ──────────────────────────────────────────────────────────────────
// Every image here is a page upload (a record file), served through the asset
// proxy to the editor. The org library isn't offered: a page may only name
// its own uploads (the route refuses others, `bad_file`).
//
// A block image just uploaded is named by no saved page yet, and the asset
// proxy serves a page image only to those who may open a page naming it
// (`mayOpenPageFile`), so until the save it would draw as a blank tile. It is
// shown from the picked file instead, for as long as the editor is open.
const justUploaded = new Map<string, string>();
onBeforeUnmount(() => justUploaded.forEach((url) => URL.revokeObjectURL(url)));
const imageUrl = (id: string, width = 1400) => justUploaded.get(id) ?? pagesApi.imageUrl(id, draft.visibility, width, true);
provide(BuilderImagesKey, {
  uploadImage: async (file: File) => {
    if (!saved.value) return null;
    try {
      const { file: up } = await pagesApi.upload(saved.value.id, file, "block");
      justUploaded.set(up.id, URL.createObjectURL(file));
      return up.id;
    } catch (e) {
      toast.error(pageErrorOf(e, "Image upload failed").message);
      return null;
    }
  },
  fileUrl: (id, key) => (id ? imageUrl(id, key === "small" ? 400 : 1400) : ""),
  library: false,
});
const coverUrl = computed(() => (draft.cover ? imageUrl(draft.cover, 1600) : null));

async function uploadCover(file: File) {
  if (!saved.value) return;
  try {
    const { file: up } = await pagesApi.upload(saved.value.id, file, "cover");
    // The route set the cover already: the saved state moves with it.
    draft.cover = up.id;
    const base = JSON.parse(baseline.value);
    base.draft.cover = up.id;
    baseline.value = JSON.stringify(base);
    if (saved.value) saved.value = { ...saved.value, cover: { id: up.id, width: up.width, height: up.height } };
    toast.success("Cover saved");
  } catch (e) {
    toast.error(pageErrorOf(e, "The cover could not be uploaded.").message);
  }
}

// ── Canvas ──────────────────────────────────────────────────────────────────
const expandedId = ref<string | null>(null);
const showPalette = ref(false);
const showSettings = ref(false);

const adder: PaletteAdder = {
  addKind(kind, at) {
    const block = makeKindBlock(kind) as PageBlock;
    blocks.value = insertAt(blocks.value, block, at);
    return block.id;
  },
  addBuiltinBlock(type, at) {
    const block = makeWrittenBlock(type as NewWrittenBlockType, `b_${nanoid(8)}`);
    // The banner is the page's header, so it goes first.
    blocks.value = insertAt(blocks.value, block, type === "banner" ? 0 : at);
    return block.id;
  },
  has: (type) => type === "banner" && blocks.value.some((b) => b.type === "banner"),
};
// A custom section is placed by HOA Connect: never in the list of sections to add.
const PAGE_BUILTINS: PaletteBuiltin[] = (Object.keys(WRITTEN_BLOCK_TEXT).filter((t) => t !== "custom") as NewWrittenBlockType[]).map((type) => ({
  type,
  ...WRITTEN_BLOCK_TEXT[type],
}));
const LIVE_TYPES: LivePageBlockType[] = ["decision", "ideas", "documents", "space_map"];

function addLive(type: LivePageBlockType): string {
  const id = `b_${nanoid(8)}`;
  const block: PageLiveBlock =
    type === "decision"
      ? { id, type, enabled: true, heading: "", pollId: null }
      : type === "ideas"
        ? { id, type, enabled: true, heading: "", categoryId: null, limit: DEFAULT_IDEAS_LIMIT, sort: "new" }
        : type === "documents"
          ? { id, type, enabled: true, heading: "", categoryId: null, folderId: null, limit: DEFAULT_DOCUMENTS_LIMIT }
          : { id, type, enabled: true, heading: "", mapId: null };
  blocks.value = insertAt(blocks.value, block, addAt.value);
  ensureSources();
  return id;
}

/** Where the next section goes: between two cards, or the end (undefined). */
const addAt = ref<number>();
function openPalette(at?: number) {
  addAt.value = at;
  showPalette.value = true;
}
function onAdded(id: string) {
  expandedId.value = id;
}
function removeBlock(id: string) {
  const i = blocks.value.findIndex((b) => b.id === id);
  const gone = blocks.value[i];
  if (!gone) return;
  // What was joined to it stands on its own, not joined to whatever is above.
  const next = blocks.value[i + 1];
  const parted = next && "continues" in next && next.continues && !("continues" in gone && gone.continues) ? next : null;
  if (parted) parted.continues = false;
  blocks.value = blocks.value.filter((b) => b.id !== id);
  if (expandedId.value === id) expandedId.value = null;
  toast("Section removed", {
    action: {
      label: "Undo",
      onClick: () => {
        if (blocks.value.some((b) => b.id === id)) return;
        blocks.value = insertAt(blocks.value, gone, i);
        if (parted) parted.continues = true;
      },
    },
  });
}
function moveBlock(id: string, direction: "up" | "down") {
  const i = blocks.value.findIndex((b) => b.id === id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= blocks.value.length) return;
  const next = [...blocks.value];
  [next[i], next[j]] = [next[j]!, next[i]!];
  blocks.value = next;
}
watch(expandedId, (id) => {
  const b = blocks.value.find((x) => x.id === id);
  if (b && isLivePageBlock(b)) ensureSources();
});

// ── Preview ─────────────────────────────────────────────────────────────────
const audience = ref<PagePreviewAudience>("members");
const AUDIENCE_LABEL: Record<PagePreviewAudience, string> = { members: "Members", owners: "Owners", tenants: "Tenants", board: "Board" };
const preview = ref<PageRead | null>(null);
const previewError = ref<string | null>(null);
let previewSeq = 0;
async function loadPreview() {
  if (!saved.value) return;
  const seq = ++previewSeq;
  preview.value = null;
  previewError.value = null;
  try {
    const res = await pagesApi.get(saved.value.slug, audience.value);
    if (seq === previewSeq) preview.value = res;
  } catch (e) {
    if (seq === previewSeq) previewError.value = pageErrorOf(e, "The preview could not be loaded.").message;
  }
}
watch(audience, () => void loadPreview());

// ── Save ────────────────────────────────────────────────────────────────────
async function save(key: "save" | "publish" | "unpublish" = "save") {
  if (!saved.value) return;
  const problem = pageSaveProblem(blocks.value);
  if (problem) {
    expandedId.value = problem.id;
    toast.error(problem.message);
    return;
  }
  const { id, slug: slugBefore } = saved.value;
  const sent = snapshot();
  await saving.run(key, async () => {
    try {
      const { page, body } = await pagesApi.update(id, {
        title: draft.title.trim(),
        pageSlug: draft.pageSlug.trim().toLowerCase(),
        intro: draft.intro.trim() || null,
        cover: draft.cover,
        visibility: draft.visibility,
        status: draft.status,
        navSlot: draft.navSlot,
        navIcon: draft.navIcon.trim() || null,
        blocks: blocks.value,
      });
      // The answer is the page as stored: start again from it.
      const head: PageHead = {
        id: page.id,
        slug: page.slug,
        title: page.title,
        intro: page.intro,
        cover: page.cover,
        visibility: page.visibility,
        nav_slot: page.nav_slot,
        nav_icon: page.nav_icon,
        status: page.status,
        sort: page.sort,
        published_at: page.published_at,
        date_updated: page.date_updated,
      };
      // Unless a picture finished uploading meanwhile: then the draft stays as
      // it is on the screen, and counts as unsaved.
      if (snapshot() === sent) {
        apply(head, body);
        await nextTick();
        baseline.value = snapshot();
      } else {
        saved.value = head;
        savedBody.value = structuredClone(body);
        baseline.value = sent;
      }
      toast.success(page.status === "published" ? "Page saved and published" : "Draft saved");
      if (page.slug !== slugBefore) {
        await router.replace(buildOrgPath(`${base.value}/${encodeURIComponent(page.slug)}`));
      }
      // Refetch the flags and the preview for the saved body.
      const res = await pagesApi.get(page.slug).catch(() => null);
      if (res?.missing) missing.value = res.missing;
      void loadPreview();
    } catch (e) {
      toast.error(pageErrorOf(e, "The page could not be saved.").message);
    }
  });
}

async function publish() {
  draft.status = "published";
  await save("publish");
  // A refused save leaves the draft saying published: put it back.
  if (dirty.value && saved.value?.status !== "published") draft.status = "draft";
}

async function unpublish() {
  const ok = await confirm({
    title: "Unpublish this page?",
    body: "It goes back to a draft: members stop seeing it until it is published again.",
    confirmLabel: "Unpublish",
  });
  if (!ok) return;
  draft.status = "draft";
  await save("unpublish");
  if (dirty.value && saved.value?.status === "published") draft.status = "published";
}

async function removePage() {
  if (!saved.value) return;
  const ok = await confirm({
    title: `Delete “${saved.value.title}”?`,
    body: "The page and its images are deleted, and its address stops working. This cannot be undone.",
    confirmLabel: "Delete",
    destructive: true,
  });
  if (!ok) return;
  const { id } = saved.value;
  await saving.run("delete", async () => {
    try {
      await pagesApi.remove(id);
      baseline.value = snapshot();
      toast.success("Page deleted");
      await navigateTo(listPath.value);
    } catch (e) {
      toast.error(pageErrorOf(e, "The page could not be deleted.").message);
    }
  });
}

onBeforeRouteLeave(async () => {
  if (!dirty.value) return;
  return await confirm({ title: "Leave without saving?", body: "Your changes to this page will be lost.", confirmLabel: "Leave", destructive: true });
});

const viewHref = computed(() => (saved.value ? `/${orgSlug.value}/p/${saved.value.slug}` : null));
useHead({ title: computed(() => (draft.title ? `${draft.title} · Pages` : "Page")) });
</script>

<template>
  <div :ref="saving.root" class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-5">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <AppButton variant="ghost" size="sm" class="mb-2 -ml-2" as-child>
            <NuxtLink :to="listPath"><Icon name="lucide:arrow-left" class="w-4 h-4 mr-1.5" /> Pages</NuxtLink>
          </AppButton>
          <h1 class="text-2xl font-semibold t-text flex items-center gap-2 min-w-0">
            <span class="truncate">{{ draft.title || "Untitled page" }}</span>
            <span v-if="dirty" class="w-2 h-2 rounded-full bg-warning shrink-0" title="Unsaved changes" />
          </h1>
          <p v-if="saved" class="text-sm t-text-muted mt-0.5 flex flex-wrap gap-x-3">
            <span>{{ PAGE_STATUS_TEXT[saved.status ?? "draft"] }}</span>
            <span>{{ PAGE_VISIBILITY_TEXT[saved.visibility] ?? saved.visibility }}</span>
            <span class="font-mono">/p/{{ saved.slug }}</span>
          </p>
        </div>
        <div v-if="saved && !phone" class="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <AppButton variant="outline" size="sm" data-testid="page-settings-open" @click="showSettings = true">
            <Icon name="lucide:settings-2" class="w-4 h-4 mr-1.5" /> Page settings
          </AppButton>
          <AppButton
            v-if="saved.status === 'published' && viewHref"
            as="a"
            :href="viewHref"
            target="_blank"
            rel="noopener"
            variant="ghost"
            size="sm"
          >
            <Icon name="lucide:external-link" class="w-4 h-4 mr-1.5" /> View
          </AppButton>
          <AppButton variant="ghost" size="sm" class="text-destructive" :saving="saving.is('delete')" saving-label="Deleting…" data-testid="page-delete" @click="removePage">
            <Icon name="lucide:trash-2" class="w-4 h-4 mr-1.5" /> Delete
          </AppButton>
          <AppButton
            v-if="saved.status !== 'published'"
            variant="outline"
            size="sm"
            :saving="saving.is('publish')"
            saving-label="Publishing…"
            data-testid="page-publish"
            @click="publish"
          >
            <Icon name="lucide:send" class="w-4 h-4 mr-1.5" /> Publish
          </AppButton>
          <AppButton size="sm" :saving="saving.is()" :disabled="!dirty" data-testid="page-save" @click="save()">
            <Icon name="lucide:check" class="w-4 h-4 mr-1.5" />
            Save
          </AppButton>
        </div>
      </div>

      <div v-if="loading" class="flex justify-center py-16"><div class="spinner-ios" /></div>

      <div v-else-if="loadError" class="ios-card">
        <AppEmptyState icon="lucide:file-x" title="This page isn't available" :description="loadError" size="sm">
          <template #actions>
            <AppButton variant="outline" as-child><NuxtLink :to="listPath">Back to Pages</NuxtLink></AppButton>
          </template>
        </AppEmptyState>
      </div>

      <AppDeskOnly
        v-else-if="phone"
        label="Edit this page on a computer"
        hint="Open it on a computer to change its sections and settings."
      >
        <div v-if="saved" class="flex flex-wrap items-center gap-2" data-testid="page-phone-verbs">
          <AppButton
            v-if="saved.status !== 'published'"
            type="button"
            size="sm"
            :saving="saving.is('publish')"
            saving-label="Publishing…"
            data-testid="page-phone-publish"
            @click="publish"
          >
            <Icon name="lucide:send" class="w-4 h-4 mr-1.5" /> Publish
          </AppButton>
          <AppButton
            v-else
            type="button"
            variant="outline"
            size="sm"
            :saving="saving.is('unpublish')"
            data-testid="page-phone-unpublish"
            @click="unpublish"
          >
            <Icon name="lucide:eye-off" class="w-4 h-4 mr-1.5" /> Unpublish
          </AppButton>
          <AppButton v-if="saved.status === 'published' && viewHref" as="a" :href="viewHref" target="_blank" rel="noopener" variant="ghost" size="sm">
            <Icon name="lucide:external-link" class="w-4 h-4 mr-1.5" /> View
          </AppButton>
        </div>
        <div class="ios-card overflow-hidden" data-testid="page-phone-preview">
          <PageBuilderPreview
            :title="draft.title"
            :intro="draft.intro"
            :cover-url="coverUrl"
            :visibility="draft.visibility"
            :blocks="blocks"
            :saved-body="savedBody"
            :audience="audience"
            :preview="preview"
            :preview-error="previewError"
            :sources="sources"
            :image-url="(id: string) => imageUrl(id)"
          />
        </div>
      </AppDeskOnly>

      <div v-else class="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(380px,46%)] gap-6 items-start">
        <!-- Canvas -->
        <div class="space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="font-semibold t-text">Sections</h2>
            <AppButton variant="outline" size="sm" data-testid="page-add-block" @click="openPalette()">
              <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add section
            </AppButton>
          </div>
          <p v-if="isPublic && liveCount" class="text-sm text-destructive" role="alert">
            A public page can't hold live sections: they show member data. Remove {{ liveCount === 1 ? "it" : "them" }}, or make
            the page for members, before you save.
          </p>
          <LandingBuilderCanvas
            v-model:expanded-id="expandedId"
            :blocks="blocks"
            empty-title="No sections yet"
            empty-hint="Add written sections, and on a members' page live decisions, ideas, documents and maps."
            @remove="removeBlock"
            :joinable="(b: PageBlock) => !isLivePageBlock(b) && b.type !== 'banner'"
            @insert="openPalette"
            @move="moveBlock($event.id, $event.direction)"
            @reorder="blocks = $event"
          >
            <template #card="{ block, isFirst, isLast, expanded, setExpanded }">
              <PageBuilderBlockCard
                :block="block"
                :is-first="isFirst"
                :is-last="isLast"
                :expanded="expanded"
                :missing="missing.includes(block.id)"
                :sources="sources"
                :sources-loading="sourcesLoading"
                @update:expanded="setExpanded"
                @remove="removeBlock"
              />
            </template>
          </LandingBuilderCanvas>
        </div>

        <!-- Preview -->
        <div class="xl:sticky xl:top-[calc(var(--app-chrome-h,4rem)+1rem)]">
          <LandingBuilderPreview :slug="orgSlug" style="height: calc(100vh - var(--app-chrome-h, 4rem) - 2rem)" @reload="loadPreview">
            <template #toolbar>
              <label class="sr-only" for="page-preview-as">Preview as</label>
              <span class="text-xs t-text-muted hidden sm:inline">Preview as</span>
              <select
                id="page-preview-as"
                v-model="audience"
                data-testid="page-preview-as"
                class="h-7 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option v-for="a in PAGE_PREVIEW_AUDIENCES" :key="a" :value="a">{{ AUDIENCE_LABEL[a] }}</option>
              </select>
            </template>
            <PageBuilderPreview
              :title="draft.title"
              :intro="draft.intro"
              :cover-url="coverUrl"
              :visibility="draft.visibility"
              :blocks="blocks"
              :saved-body="savedBody"
              :audience="audience"
              :preview="preview"
              :preview-error="previewError"
              :sources="sources"
              :image-url="(id: string) => imageUrl(id)"
            />
          </LandingBuilderPreview>
        </div>
      </div>
    </PageContainer>

    <LandingBuilderPalette
      v-model:open="showPalette"
      :at="addAt"
      :adder="adder"
      :builtins="PAGE_BUILTINS"
      builtins-label="Written"
      title="Add a section"
      description="Written sections are yours to write. Live sections show a community record as each member would see it."
      @added="onAdded"
    >
      <template #extra="{ add }">
        <div>
          <p class="text-[11px] uppercase tracking-wide font-semibold t-text-muted mb-2">Live</p>
          <p v-if="isPublic" class="text-sm t-text-muted" data-testid="palette-live-off">
            Live sections show member data, so a public page can't hold them. Make the page for members to add one.
          </p>
          <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <!-- allow-raw-button: a block tile in the add-a-block grid -->
            <!-- allow-shape: a block tile in the add-a-block grid -->
            <button
              v-for="t in LIVE_TYPES"
              :key="t"
              type="button"
              :data-live="t"
              class="text-left rounded-lg border t-border p-3 hover:border-primary/50 hover:t-bg-subtle transition-colors flex items-start gap-3"
              @click="add(() => addLive(t))"
            >
              <Icon :name="LIVE_BLOCK_TEXT[t].icon" class="w-5 h-5 t-text-accent shrink-0 mt-0.5" />
              <span class="min-w-0">
                <span class="block text-sm font-medium t-text">{{ LIVE_BLOCK_TEXT[t].label }}</span>
                <span class="block text-xs t-text-muted">{{ LIVE_BLOCK_TEXT[t].desc }}</span>
              </span>
            </button>
          </div>
        </div>
      </template>
    </LandingBuilderPalette>

    <PageBuilderSettingsSheet
      v-if="saved"
      v-model:open="showSettings"
      :draft="draft"
      :saved-status="saved.status ?? 'draft'"
      :live-block-count="liveCount"
      :cover-url="coverUrl"
      :upload-cover="uploadCover"
      :slug="orgSlug"
    />
  </div>
</template>
