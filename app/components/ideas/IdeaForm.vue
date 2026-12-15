<!--
  IdeasIdeaForm — "Share an idea", and the author's edit of it (docs/spec-ideas.md,
  "Pages"): title, category from the community's offered list, the idea in
  plain words, up to four photos, and "Don't show my name to neighbours".

  New: the idea is created first, then each photo is uploaded to it (photos are
  record files of the idea, so they need its id). A photo that fails is named in
  a toast; the idea stays. A photo over 4 MB is redrawn to fit first (fitPhoto). Edit: only the fields the route says the caller may
  change (`editableFields`); whoever runs ideas changes only the category.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { Idea, IdeaCategory, IdeaImage } from "#core/app/composables/useIdeas";
import type { IdeaEditableField } from "#core/shared/ideas/access";
import { MAX_IDEA_BODY_LENGTH, MAX_IDEA_IMAGE_BYTES, MAX_IDEA_IMAGES, MAX_IDEA_TITLE_LENGTH } from "#core/shared/ideas/records";
import { PREPARING_PHOTO, WEB_PHOTO_TYPES, fitPhoto } from "#core/app/utils/photo-upload";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  open: boolean;
  /** Every category of the community (archived too, so an old idea's still shows). */
  categories: IdeaCategory[];
  /** Ids a new idea may take. */
  offered: string[];
  /** The idea being edited; null for a new one. */
  idea?: Idea | null;
  images?: IdeaImage[];
  editableFields?: IdeaEditableField[];
  canEditImages?: boolean;
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; saved: [id: string] }>();

const ideas = useIdeas();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });
const editing = computed(() => !!props.idea);
const may = (f: IdeaEditableField) => !editing.value || (props.editableFields ?? []).includes(f);
const mayImages = computed(() => !editing.value || props.canEditImages === true);

// No category is allowed (it shows as "Other"); the Select then shows its placeholder.
const form = reactive<{ title: string; body: string; category: string | undefined; isAnonymous: boolean }>({ title: "", body: "", category: undefined, isAnonymous: false });
const picked = ref<{ file: File; url: string }[]>([]);
const removed = ref<string[]>([]);
const saving = useSaving();
const picker = ref<HTMLInputElement | null>(null);

const choices = computed(() => {
  const current = props.idea?.category?.id ?? null;
  return props.categories.filter((c) => props.offered.includes(c.id) || c.id === current);
});
const keptImages = computed(() => (props.images ?? []).filter((i) => !removed.value.includes(i.id)));
const room = computed(() => MAX_IDEA_IMAGES - keptImages.value.length - picked.value.length);

function clearPicked() {
  for (const p of picked.value) URL.revokeObjectURL(p.url);
  picked.value = [];
}

watch(
  () => [props.open, props.idea?.id] as const,
  ([open]) => {
    if (!open) return;
    const i = props.idea;
    form.title = i?.title ?? "";
    form.body = i?.body ?? "";
    form.category = i?.category?.id ?? undefined;
    form.isAnonymous = i?.isAnonymous ?? false;
    clearPicked();
    removed.value = [];
  },
  { immediate: true }
);
onBeforeUnmount(clearPicked);

/** Photos being redrawn to fit the 4 MB cap (fitPhoto). */
const preparing = ref(false);

async function onPicked(e: Event) {
  const input = e.target as HTMLInputElement;
  const chosen = Array.from(input.files ?? []);
  input.value = "";
  preparing.value = true;
  const files: File[] = [];
  try {
    for (const f of chosen.slice(0, Math.max(0, room.value) + 1)) {
      files.push((await fitPhoto(f, { maxBytes: MAX_IDEA_IMAGE_BYTES, types: WEB_PHOTO_TYPES })).file);
    }
  } finally {
    preparing.value = false;
  }
  for (const file of files) {
    if (room.value <= 0) {
      toast.error(`Up to ${MAX_IDEA_IMAGES} photos.`);
      break;
    }
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      toast.error(`${file.name}: a JPEG, PNG or WebP photo, please.`);
      continue;
    }
    if (file.size > MAX_IDEA_IMAGE_BYTES) {
      toast.error(`${file.name} is over 4 MB.`);
      continue;
    }
    picked.value.push({ file, url: URL.createObjectURL(file) });
  }
}
function unpick(i: number) {
  const [p] = picked.value.splice(i, 1);
  if (p) URL.revokeObjectURL(p.url);
}

const canSave = computed(() => {
  if (preparing.value) return false;
  if (may("title") && !form.title.trim()) return false;
  if (may("body") && !form.body.trim()) return false;
  return true;
});

async function uploadPhotos(id: string): Promise<number> {
  let failed = 0;
  for (const p of picked.value) {
    try {
      await ideas.addImage(id, p.file);
    } catch (e: any) {
      failed++;
      toast.error(`${p.file.name} was not added: ${failureReason(e, "try again from the idea's page.")}`);
    }
  }
  return failed;
}

async function save() {
  if (!canSave.value) return;
  await saving.run(async () => {
    try {
      const category = form.category ?? null;
      let id: string;
      if (props.idea) {
        const i = props.idea;
        const patch: Record<string, unknown> = {};
        if (may("title") && form.title.trim() !== i.title) patch.title = form.title.trim();
        if (may("body") && form.body.trim() !== i.body) patch.body = form.body.trim();
        if (may("category") && category !== (i.category?.id ?? null)) patch.category = category;
        if (may("is_anonymous") && form.isAnonymous !== i.isAnonymous) patch.isAnonymous = form.isAnonymous;
        if (Object.keys(patch).length) await ideas.update(i.id, patch);
        for (const fileId of removed.value) await ideas.removeImage(i.id, fileId);
        id = i.id;
      } else {
        const created = await ideas.create({ title: form.title.trim(), body: form.body.trim(), category, isAnonymous: form.isAnonymous });
        id = created.idea.id;
      }
      await uploadPhotos(id);
      clearPicked();
      toast.success(editing.value ? "Idea saved" : "Idea shared. Your neighbours can see it now.");
      emit("saved", id);
      isOpen.value = false;
    } catch (e: any) {
      toast.error(failureReason(e, "Your idea could not be saved. Try again."));
    }
  });
}
</script>

<template>
  <AppBottomSheet
    v-model:open="isOpen"
    :title="editing ? 'Edit idea' : 'Share an idea'"
    :description="
      editing
        ? 'You can change your idea until someone supports it or comments on it.'
        : 'Something you would like the community to do. Neighbours can support it, and the board can put it to a vote.'
    "
    size="md"
  >
    <form id="idea-form" :ref="saving.root" class="grid gap-4 py-4" data-testid="idea-form" @submit.prevent="save">
      <div v-if="may('title')" class="grid gap-2">
        <Label for="idea-title">Your idea</Label>
        <AppInput id="idea-title" v-model="form.title" placeholder="A bike rack by the side door" :maxlength="MAX_IDEA_TITLE_LENGTH" />
      </div>

      <div v-if="may('category')" class="grid gap-2">
        <Label for="idea-category">Category</Label>
        <Select v-model="form.category">
          <AppSelectTrigger id="idea-category" class="w-full">
            <SelectValue placeholder="Choose a category" />
          </AppSelectTrigger>
          <AppSelectContent>
            <SelectItem v-for="c in choices" :key="c.id" :value="c.id">{{ c.label }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>

      <div v-if="may('body')" class="grid gap-2">
        <Label for="idea-body">Tell your neighbours more</Label>
        <AppTextarea
          id="idea-body"
          v-model="form.body"
          rows="5"
          :maxlength="MAX_IDEA_BODY_LENGTH"
          placeholder="What would it be, where, and why would it help?"
        />
      </div>

      <div v-if="mayImages" class="grid gap-2">
        <span class="text-sm font-medium t-text">Photos (optional)</span>
        <div class="flex flex-wrap gap-2">
          <div v-for="img in keptImages" :key="img.id" class="idea-form__thumb relative rounded-lg overflow-hidden t-bg-subtle">
            <img :src="ideas.imageUrl(img.id, { width: 160, height: 160, fit: 'cover' })" alt="" class="size-full object-cover" />
            <AppButton type="button" size="icon" variant="secondary" class="absolute top-1 right-1 size-6" aria-label="Remove this photo" @click="removed.push(img.id)">
              <Icon name="lucide:x" class="size-3.5" />
            </AppButton>
          </div>
          <div v-for="(p, i) in picked" :key="p.url" class="idea-form__thumb relative rounded-lg overflow-hidden t-bg-subtle">
            <img :src="p.url" alt="" class="size-full object-cover" />
            <AppButton type="button" size="icon" variant="secondary" class="absolute top-1 right-1 size-6" :aria-label="`Remove ${p.file.name}`" @click="unpick(i)">
              <Icon name="lucide:x" class="size-3.5" />
            </AppButton>
          </div>
          <!-- allow-shape: a photo tile in the thumbnail row -->
          <AppButton v-if="room > 0" type="button" variant="outline" class="idea-form__thumb rounded-lg flex-col gap-1" data-testid="idea-add-photo" @click="picker?.click()">
            <Icon name="lucide:image-plus" class="size-5" />
            <span class="text-xs">Add</span>
          </AppButton>
        </div>
        <p v-if="preparing" class="text-xs t-text-muted" role="status" data-testid="idea-photo-preparing">{{ PREPARING_PHOTO }}</p>
        <p v-else class="text-xs t-text-muted">Up to {{ MAX_IDEA_IMAGES }} photos, JPEG, PNG or WebP, 4 MB each.</p>
        <input ref="picker" type="file" class="sr-only" accept="image/jpeg,image/png,image/webp" multiple tabindex="-1" aria-hidden="true" data-testid="idea-photo-input" @change="onPicked" />
      </div>

      <label v-if="may('is_anonymous')" class="flex items-start justify-between gap-4">
        <span class="grid gap-0.5">
          <span class="text-sm font-medium t-text">Don't show my name to neighbours</span>
          <span class="text-xs t-text-muted">
            Neighbours see "A neighbour". The board still sees your name, and your own comments on the idea still show it.
          </span>
        </span>
        <AppSwitch v-model="form.isAnonymous" data-testid="idea-anonymous" />
      </label>
    </form>
    <template #footer>
      <AppButton type="button" variant="outline" @click="isOpen = false">Cancel</AppButton>
      <AppButton :saving="saving.is()" :disabled="!canSave" type="submit" form="idea-form" data-testid="idea-save">
        {{ editing ? "Save idea" : "Share idea" }}
      </AppButton>
    </template>
  </AppBottomSheet>
</template>

<style scoped>
.idea-form__thumb {
  width: 4.5rem;
  height: 4.5rem;
}
</style>
