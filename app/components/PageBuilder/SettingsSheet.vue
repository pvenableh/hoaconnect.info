<!--
  PageBuilderSettingsSheet — a page's settings (docs/spec-pages.md, "Pages" ›
  Editor, "Nav"; Decided 2, 5, 7): title, address, intro, cover, who sees it,
  draft or published, where it is offered, and its icon. Edits the editor's
  draft in place; the editor's Save writes them with the blocks.

    - Turning a PUBLISHED page public asks first: anyone on the internet will
      see it.
    - A page in the site menu that stops being public moves to the Pages list
      in the same change (the menu holds public pages only).
    - A public page holds no live blocks: the sheet says so, and saving such a
      page is refused by the route with its own sentence.
    - The cover uploads at once (the route sets it); removing it is saved
      with the page.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { PREPARING_PHOTO, WEB_PHOTO_TYPES, fitForUpload } from "#core/app/utils/photo-upload";
import {
  MAX_PAGE_INTRO_LENGTH,
  MAX_PAGE_SLUG_LENGTH,
  MAX_PAGE_TITLE_LENGTH,
  PAGE_NAV_SLOTS,
  PAGE_VISIBILITIES,
  type PageNavSlot,
  type PageVisibility,
} from "#core/shared/pages/records";
import {
  PAGE_NAV_SLOT_HINT,
  PAGE_NAV_SLOT_TEXT,
  PAGE_VISIBILITY_HINT,
  PAGE_VISIBILITY_TEXT,
} from "#core/shared/pages/labels";
import type { PageSettingsDraft } from "#core/app/composables/usePages";

const props = defineProps<{
  open: boolean;
  draft: PageSettingsDraft;
  /** The page as saved: its status decides whether going public asks first. */
  savedStatus: string;
  liveBlockCount: number;
  coverUrl: string | null;
  uploadCover: (file: File) => Promise<void>;
  slug: string;
}>();
const emit = defineEmits<{ "update:open": [value: boolean] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const { confirm } = useConfirm();
const d = computed(() => props.draft);

const ICONS = [
  "file-text", "info", "building-2", "hammer", "car", "trees", "waves", "calendar-days",
  "megaphone", "heart", "star", "sparkles", "key-round", "map", "vote", "lightbulb",
];

async function setVisibility(next: PageVisibility) {
  const draft = d.value;
  if (next === draft.visibility) return;
  // Decided 2 + spec "Who may edit": a published page going public asks first.
  if (next === "public" && draft.status === "published") {
    const ok = await confirm({
      title: "Make this page public?",
      body: "Anyone on the internet will see this page, signed in or not, and search engines may list it.",
      confirmLabel: "Make public",
    });
    if (!ok) return;
  }
  const wasMenu = draft.navSlot === "public_menu";
  draft.visibility = next;
  if (next !== "public" && wasMenu) {
    draft.navSlot = "pages";
    toast.info("The site menu holds public pages only, so this page moves to the Pages list.");
  }
}

function setNavSlot(next: PageNavSlot) {
  if (next === "public_menu" && d.value.visibility !== "public") return;
  d.value.navSlot = next;
}

const uploading = ref(false);
const coverInput = ref<HTMLInputElement | null>(null);
/** The cover photo being redrawn to fit the 4 MB upload cap (fitForUpload). */
const preparing = ref(false);
async function onCover(e: Event) {
  const input = e.target as HTMLInputElement;
  const picked = input.files?.[0];
  if (!picked) return;
  uploading.value = true;
  try {
    const out = await fitForUpload(picked, { types: WEB_PHOTO_TYPES, preparing });
    if (out.error) {
      toast.error(out.error);
      return;
    }
    await props.uploadCover(out.file);
  } finally {
    uploading.value = false;
    input.value = "";
  }
}

const address = computed(() => `/${props.slug}/p/${d.value.pageSlug || "…"}`);
</script>

<template>
  <!-- recede off: it opens over the block editor canvas (plan-ux-rollout W0.5). -->
  <AppBottomSheet v-model:open="isOpen" :recede="false" title="Page settings" description="Saved with the page when you press Save." size="md">
    <div class="grid gap-5 py-4" data-testid="page-settings">
      <div class="grid gap-1.5">
        <Label for="page-title">Title</Label>
        <AppInput id="page-title" v-model="d.title" :maxlength="MAX_PAGE_TITLE_LENGTH" placeholder="Garage renovation" />
      </div>

      <div class="grid gap-1.5">
        <Label for="page-slug">Address</Label>
        <AppInput
          id="page-slug"
          v-model="d.pageSlug"
          :maxlength="MAX_PAGE_SLUG_LENGTH"
          placeholder="garage-renovation"
          autocapitalize="off"
          spellcheck="false"
        />
        <p class="text-xs t-text-muted">
          <span class="font-mono">{{ address }}</span> · lowercase letters, digits and dashes. Changing it breaks links
          already shared.
        </p>
      </div>

      <div class="grid gap-1.5">
        <Label for="page-intro">Intro</Label>
        <AppTextarea id="page-intro" v-model="d.intro" :maxlength="MAX_PAGE_INTRO_LENGTH" rows="3" placeholder="A line under the title" />
      </div>

      <div class="grid gap-1.5">
        <Label>Cover</Label>
        <div class="flex items-center gap-3">
          <!-- allow-hairline-surface: an image well, framed so a light cover reads against the sheet -->
          <div
            v-if="coverUrl"
            class="h-16 w-28 rounded-lg bg-cover bg-center border t-border shrink-0"
            :style="{ backgroundImage: `url('${coverUrl}')` }"
          />
          <div v-else class="h-16 w-28 rounded-lg border border-dashed t-border shrink-0 flex items-center justify-center t-text-muted">
            <Icon name="lucide:image" class="size-5" />
          </div>
          <input
            ref="coverInput"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            class="hidden"
            data-testid="page-cover-input"
            @change="onCover"
          />
          <AppButton type="button" variant="outline" size="sm" :disabled="uploading" @click="coverInput?.click()">
            <Icon :name="uploading ? 'lucide:loader-circle' : 'lucide:upload'" class="size-3.5" :class="{ 'animate-spin': uploading }" />
            {{ preparing ? PREPARING_PHOTO : d.cover ? "Replace" : "Upload" }}
          </AppButton>
          <AppButton v-if="d.cover" type="button" variant="ghost" size="sm" @click="d.cover = null">Remove</AppButton>
        </div>
        <p class="text-xs t-text-muted">JPEG, PNG or WebP. A new cover is saved at once.</p>
      </div>

      <div class="grid gap-1.5">
        <Label>Who sees it</Label>
        <div class="grid gap-1.5" role="radiogroup" aria-label="Who sees it">
          <!-- allow-shape: a choice card in a radio group -->
          <!-- allow-raw-button: a choice card in a radio group -->
          <button
            v-for="v in PAGE_VISIBILITIES"
            :key="v"
            type="button"
            role="radio"
            :aria-checked="d.visibility === v"
            :data-visibility="v"
            class="text-left rounded-lg border px-3 py-2 transition-colors flex items-start gap-3"
            :class="d.visibility === v ? 'border-primary t-bg-subtle' : 't-border hover:t-bg-subtle'"
            @click="setVisibility(v)"
          >
            <Icon :name="v === 'public' ? 'lucide:globe' : 'lucide:users'" class="size-4 mt-0.5 shrink-0 t-text-muted" />
            <span class="min-w-0">
              <span class="block text-sm font-medium t-text">{{ PAGE_VISIBILITY_TEXT[v] }}</span>
              <span class="block text-xs t-text-muted">{{ PAGE_VISIBILITY_HINT[v] }}</span>
            </span>
          </button>
        </div>
        <p v-if="d.visibility === 'public' && liveBlockCount" class="text-sm text-destructive" role="alert">
          This page holds {{ liveBlockCount }} live {{ liveBlockCount === 1 ? "block" : "blocks" }}. Live blocks show member
          data, so a public page can't hold them: remove them, or saving will be refused.
        </p>
      </div>

      <div class="grid gap-1.5">
        <Label>Status</Label>
        <AppSegmentedControl
          v-model="d.status"
          :items="[
            { value: 'draft', label: 'Draft', icon: 'lucide:pencil-line' },
            { value: 'published', label: 'Published', icon: 'lucide:circle-check' },
          ]"
          size="sm"
          fill
          label="Status"
        />
        <p class="text-xs t-text-muted">A draft is seen only by those who edit pages.</p>
      </div>

      <div class="grid gap-1.5">
        <Label>Where it's offered</Label>
        <div class="grid gap-1.5" role="radiogroup" aria-label="Where it's offered">
          <!-- allow-shape: a choice card in a radio group -->
          <!-- allow-raw-button: a choice card in a radio group -->
          <button
            v-for="s in PAGE_NAV_SLOTS"
            :key="s"
            type="button"
            role="radio"
            :aria-checked="d.navSlot === s"
            :disabled="s === 'public_menu' && d.visibility !== 'public'"
            :data-nav-slot="s"
            class="text-left rounded-lg border px-3 py-2 transition-colors flex items-start gap-3 disabled:opacity-50 disabled:cursor-not-allowed"
            :class="d.navSlot === s ? 'border-primary t-bg-subtle' : 't-border hover:t-bg-subtle'"
            @click="setNavSlot(s)"
          >
            <span class="min-w-0">
              <span class="block text-sm font-medium t-text">{{ PAGE_NAV_SLOT_TEXT[s] }}</span>
              <span class="block text-xs t-text-muted">{{ PAGE_NAV_SLOT_HINT[s] }}</span>
            </span>
          </button>
        </div>
      </div>

      <div v-if="d.navSlot === 'pinned' || d.navSlot === 'public_menu'" class="grid gap-1.5">
        <Label for="page-icon">Icon</Label>
        <div class="flex items-center gap-2">
          <span class="size-9 shrink-0 rounded-md border t-border flex items-center justify-center">
            <Icon :name="`lucide:${d.navIcon || 'file-text'}`" class="size-4 t-text-muted" />
          </span>
          <AppInput id="page-icon" v-model="d.navIcon" placeholder="file-text" />
        </div>
        <div class="flex flex-wrap gap-1.5">
          <!-- allow-raw-button: an icon picker swatch, already a circle -->
          <button
            v-for="ic in ICONS"
            :key="ic"
            type="button"
            class="size-8 rounded-full border flex items-center justify-center transition-colors"
            :class="d.navIcon === ic ? 't-border-accent t-text-accent' : 't-border t-text-muted hover:t-bg-subtle'"
            :title="ic"
            :aria-label="`Icon ${ic}`"
            @click="d.navIcon = ic"
          >
            <Icon :name="`lucide:${ic}`" class="size-4" />
          </button>
        </div>
        <p class="text-xs t-text-muted">A Lucide icon name.</p>
      </div>
    </div>
    <template #footer>
      <AppButton type="button" @click="isOpen = false">Done</AppButton>
    </template>
  </AppBottomSheet>
</template>
