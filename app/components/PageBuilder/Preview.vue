<!--
  PageBuilderPreview — the page editor's live preview (docs/spec-pages.md,
  "Pages" › Editor): the draft as the chosen audience would see it.

  Written blocks render from the draft as you type, with the landing's own
  section components. Live blocks come from the server's preview of the SAVED
  page (`?preview=<audience>`, samples, never record content): a block the
  audience sees shows as a sample card naming its record; one it doesn't is
  marked so here (viewers see nothing at all). A live block added or changed
  since the last save says to save first. When the audience can't open the
  page at all, the preview says that instead.

  The look follows the page's visibility, as the page itself does: a public
  page at the site theme's scale with its banner; a members-only page as the
  workspace draws it (a plain header, no banner, `.page-workspace-scale`).
-->
<script setup lang="ts">
import { isLivePageBlock, normalizePageBlocks, type PageBlock, type PageLiveBlock } from "#core/shared/pages/blocks";
import { LIVE_BLOCK_TEXT, PAGE_VISIBILITY_TEXT } from "#core/shared/pages/labels";
import type { PagePreviewAudience } from "#core/shared/pages/access";
import type { PageBlockSources, PageRead } from "#core/app/composables/usePages";

const props = defineProps<{
  title: string;
  intro: string;
  coverUrl: string | null;
  visibility: string;
  blocks: PageBlock[];
  /** The saved body, to tell a changed live block from one the server previewed. */
  savedBody: PageBlock[];
  audience: PagePreviewAudience;
  /** The server's preview of the saved page for `audience`; null while loading. */
  preview: PageRead | null;
  previewError?: string | null;
  sources: PageBlockSources;
  imageUrl: (id: string) => string;
}>();

const AUDIENCE_TEXT: Record<PagePreviewAudience, string> = {
  members: "members",
  owners: "owners",
  tenants: "tenants",
  board: "the board",
};
const who = computed(() => AUDIENCE_TEXT[props.audience]);

const opens = computed(() => props.preview?.preview?.opens !== false);
const shownIds = computed(() => new Set((props.preview?.blocks ?? []).map((b) => b.id)));
const savedById = computed(() => new Map(props.savedBody.map((b) => [b.id, JSON.stringify(b)])));

const visible = computed(() => props.blocks.filter((b) => b.enabled));
/** A members-only page is drawn in the workspace, a public one in the site theme. */
const workspace = computed(() => props.visibility !== "public");

// The new written sections draw as a save would store them (empty rows left out).
const stored = (b: PageBlock) => normalizePageBlocks([b])[0] as any;
// The workspace draws no banner: its own header carries the title.
const banner = computed(() =>
  workspace.value ? undefined : (visible.value.find((b) => b.type === "banner") as { eyebrow: string; tagline: string } | undefined)
);
// Backgrounds alternate per section; a continuing block stays in the band above (PageBlocksBody).
const drawn = computed(() => {
  let alt = true;
  return visible.value
    .filter((b) => b.type !== "banner")
    .map((b, i) => {
      const continues = i > 0 && "continues" in b && b.continues === true;
      if (!continues) alt = !alt;
      return { b, alt, continues };
    });
});

type LiveState = "shown" | "hidden" | "unsaved" | "unpicked" | "loading";
function liveState(b: PageLiveBlock): LiveState {
  const unpicked =
    (b.type === "decision" && !b.pollId) ||
    (b.type === "documents" && !b.folderId && !b.categoryId) ||
    (b.type === "space_map" && !b.mapId);
  if (unpicked) return "unpicked";
  if (savedById.value.get(b.id) !== JSON.stringify(b)) return "unsaved";
  if (!props.preview) return "loading";
  return shownIds.value.has(b.id) ? "shown" : "hidden";
}

function recordName(b: PageLiveBlock): string | null {
  const find = (list: { id: string; label: string }[], id: string | null | undefined) =>
    id ? (list.find((s) => s.id === id)?.label ?? null) : null;
  if (b.type === "decision") return find(props.sources.polls, b.pollId);
  if (b.type === "ideas") return b.categoryId ? find(props.sources.ideaCategories, b.categoryId) : "Every category";
  if (b.type === "documents")
    return b.folderId ? find(props.sources.documentFolders, b.folderId) : find(props.sources.documentCategories, b.categoryId);
  return find(props.sources.maps, b.mapId);
}

function sampleLine(b: PageLiveBlock): string {
  const name = recordName(b);
  if (b.type === "decision") return name ? `“${name}”, its options and a button to vote` : "A decision";
  if (b.type === "ideas") return `${b.limit} ${b.sort === "supported" ? "most supported" : "newest"} ideas · ${name ?? "a category"}`;
  if (b.type === "documents") return `Up to ${b.limit} published documents · ${name ?? "a source"}`;
  return `${name ?? "A map"}: each member's own spaces highlighted`;
}

// The landing sections fade in on scroll (`.reveal`), driven by the public
// landing's script; here they show at once.
const root = ref<HTMLElement | null>(null);
function reveal() {
  root.value?.querySelectorAll(".reveal:not(.is-in)").forEach((el) => el.classList.add("is-in"));
}
onMounted(reveal);
onUpdated(reveal);
</script>

<template>
  <div ref="root" class="page-preview" :class="workspace ? 'page-workspace-scale' : ''" :data-look="workspace ? 'workspace' : 'site'" data-testid="page-preview">
    <div v-if="previewError" class="m-4 rounded-lg bg-destructive/10 text-destructive text-sm px-3 py-2" role="alert">
      {{ previewError }}
    </div>
    <div v-if="!opens" class="p-8 text-center grid gap-2 justify-items-center" data-testid="preview-closed">
      <Icon name="lucide:lock" class="size-6 t-text-muted" />
      <p class="type-card t-text">{{ who[0]!.toUpperCase() + who.slice(1) }} can't open this page</p>
      <p class="text-sm t-text-muted max-w-xs">
        It is for {{ (PAGE_VISIBILITY_TEXT[visibility] ?? visibility).toLowerCase() }}. To them, its address is a page that
        doesn't exist.
      </p>
    </div>

    <template v-else>
      <PageBlocksBanner v-if="banner" :title="title || 'Untitled page'" :eyebrow="banner.eyebrow" :tagline="banner.tagline" :image="coverUrl" />
      <p v-if="banner && intro" class="landing-lede px-6 lg:px-16 py-8 text-center whitespace-pre-line">{{ intro }}</p>
      <header v-if="workspace" class="px-4 sm:px-6 py-6 space-y-5">
        <div>
          <h1 class="text-2xl font-semibold t-text">{{ title || "Untitled page" }}</h1>
          <p v-if="intro" class="mt-1 text-sm t-text-secondary whitespace-pre-line">{{ intro }}</p>
          <p class="mt-3 inline-flex items-center gap-1.5 text-sm t-text-tertiary">
            <Icon name="lucide:lock" class="size-3.5" aria-hidden="true" />{{ PAGE_VISIBILITY_TEXT[visibility] ?? visibility }} only
          </p>
        </div>
        <div
          v-if="coverUrl"
          class="aspect-[21/9] rounded-xl bg-cover bg-center"
          :style="{ backgroundImage: `url('${coverUrl}')` }"
          role="img"
          aria-label="Cover image"
        />
      </header>
      <header v-else-if="!banner" class="px-6 lg:px-16 pt-12 pb-8">
        <div
          v-if="coverUrl"
          class="mb-8 aspect-[21/9] rounded-xl bg-cover bg-center"
          :style="{ backgroundImage: `url('${coverUrl}')` }"
          role="img"
          aria-label="Cover image"
        />
        <h1 class="landing-heading text-4xl sm:text-5xl t-text">{{ title || "Untitled page" }}</h1>
        <p v-if="intro" class="landing-lede mt-4 max-w-2xl whitespace-pre-line">{{ intro }}</p>
      </header>

      <p v-if="!visible.length" class="pb-12 text-sm t-text-muted" :class="workspace ? 'px-4 sm:px-6' : 'px-6 lg:px-16'">Add a section to see it here.</p>

      <template v-for="{ b, alt, continues } in drawn" :key="b.id">
        <OrgLandingContentSection v-if="b.type === 'content'" :block="b" :alt="alt" :continues="continues" :image-url="imageUrl" />
        <PageBlocksSection
          v-else-if="b.type === 'faq' || b.type === 'info_cards' || b.type === 'option_cards' || b.type === 'compare'"
          :head="b.type === 'faq' ? { ...b, title: b.title || 'Frequently Asked' } : b"
          :alt="alt"
          :continues="continues"
        >
          <OrgLandingFAQ v-if="b.type === 'faq'" :items="b.items" bare />
          <PageBlocksInfoCards v-else-if="b.type === 'info_cards'" :block="stored(b)" />
          <PageBlocksOptionCards v-else-if="b.type === 'option_cards'" :block="stored(b)" :image-url="imageUrl" />
          <PageBlocksCompare v-else :block="stored(b)" />
        </PageBlocksSection>
        <PageBlocksCustom v-else-if="b.type === 'custom'" :block="b" :image-url="imageUrl" :alt="alt" :continues="continues" />
        <section
          v-else-if="isLivePageBlock(b)"
          class="py-6 border-t t-border"
          :class="workspace ? 'px-4 sm:px-6' : 'px-6 lg:px-16'"
          :data-preview-block="b.id"
          :data-preview-state="liveState(b)"
        >
          <!-- allow-hairline-surface: a sample stand-in, dashed when the audience doesn't see it -->
          <div
            class="rounded-xl border p-4 flex items-start gap-3"
            :class="liveState(b) === 'shown' ? 't-border t-bg-subtle' : 'border-dashed t-border opacity-70'"
          >
            <Icon :name="LIVE_BLOCK_TEXT[b.type].icon" class="size-5 t-text-accent shrink-0 mt-0.5" />
            <div class="min-w-0 grid gap-0.5">
              <p class="text-xs uppercase tracking-wide font-semibold t-text-muted">
                Live · {{ LIVE_BLOCK_TEXT[b.type].label }}
              </p>
              <p class="t-text font-medium">{{ b.heading || recordName(b) || LIVE_BLOCK_TEXT[b.type].label }}</p>
              <p class="text-sm t-text-muted">{{ sampleLine(b) }}</p>
              <p v-if="liveState(b) === 'hidden'" class="text-sm t-text-secondary">
                Hidden from {{ who }}: they don't see this record, so this section isn't shown to them.
              </p>
              <p v-else-if="liveState(b) === 'unsaved'" class="text-sm t-text-secondary">
                Save to see whether {{ who }} see this block.
              </p>
              <p v-else-if="liveState(b) === 'unpicked'" class="text-sm t-text-secondary">Pick a record; until then it shows nothing.</p>
              <p v-else-if="liveState(b) === 'shown'" class="text-sm t-text-secondary">
                {{ who[0]!.toUpperCase() + who.slice(1) }} see this, with their own data.
              </p>
            </div>
          </div>
        </section>
      </template>
    </template>
  </div>
</template>
