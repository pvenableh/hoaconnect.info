<!--
  Organization › SEO in the settings shape (docs/plan-ux-rollout.md W12.1, 2.9
  Settings): grouped inset rows. Search results, the share image and the
  sitemap each open a sheet; the two indexing switches stay inline and save as
  they flip. Every save writes the same `seo` object this form always wrote, and
  a sheet opens on what is on file, so a cancelled edit never rides along.
-->
<template>
  <div class="space-y-6 max-w-2xl" data-testid="seo-settings">
    <section class="space-y-2" aria-labelledby="seo-listing">
      <h2 id="seo-listing" class="type-meta px-4">How your site is listed</h2>
      <AppGroupedList as="ul">
        <li><AppGroupedRow button icon="lucide:search" title="Search results" :meta="searchSummary" data-testid="seo-row-search" @click="open('search')" /></li>
        <li><AppGroupedRow button icon="lucide:share-2" title="Social share image" :meta="currentOgImageUrl ? 'Set' : 'None yet'" data-testid="seo-row-social" @click="open('social')" /></li>
      </AppGroupedList>
    </section>

    <section class="space-y-2" aria-labelledby="seo-engines">
      <h2 id="seo-engines" class="type-meta px-4">Search engines</h2>
      <AppGroupedList as="ul">
        <li class="seo-settings__switch">
          <span class="min-w-0 flex-1">
            <span class="type-card block">Hide from search engines</span>
            <span class="type-meta block">Prevent search engines from indexing this site</span>
          </span>
          <AppSwitch
            :model-value="saved.noIndex"
            :disabled="isSaving"
            aria-label="Hide from search engines"
            data-testid="seo-noindex-switch"
            @update:model-value="(v: boolean) => saveSwitch('noIndex', v)"
          />
        </li>
        <li class="seo-settings__switch">
          <span class="min-w-0 flex-1">
            <span class="type-card block">No follow links</span>
            <span class="type-meta block">Prevent search engines from following links on this site</span>
          </span>
          <AppSwitch
            :model-value="saved.noFollow"
            :disabled="isSaving"
            aria-label="No follow links"
            data-testid="seo-nofollow-switch"
            @update:model-value="(v: boolean) => saveSwitch('noFollow', v)"
          />
        </li>
        <li><AppGroupedRow button icon="lucide:map" title="Sitemap" :meta="sitemapSummary" data-testid="seo-row-sitemap" @click="open('sitemap')" /></li>
      </AppGroupedList>
    </section>

    <!-- One sheet, its body by group. Each Save writes the form's one `seo` object. -->
    <AppBottomSheet
      :open="sheet !== null"
      :title="sheet ? SHEET_TITLE[sheet] : ''"
      size="md"
      @update:open="(v: boolean) => { if (!v) sheet = null; }"
    >
      <form id="seo-form" class="space-y-4" @submit.prevent="saveChanges">
        <template v-if="sheet === 'search'">
          <!-- SEO Title -->
          <div class="space-y-2">
            <Label for="seoTitle">SEO Title</Label>
            <AppInput
              id="seoTitle"
              v-model="form.title"
              placeholder="Your HOA Name | Community Management"
              :disabled="isSaving"
              maxlength="60"
            />
            <p class="text-xs text-muted-foreground">
              {{ form.title?.length || 0 }}/60 characters (recommended max)
            </p>
          </div>

          <!-- Meta Description -->
          <div class="space-y-2">
            <Label for="metaDescription">Meta Description</Label>
            <textarea
              id="metaDescription"
              v-model="form.metaDescription"
              rows="3"
              class="w-full px-3 py-2 border rounded-md bg-background resize-none"
              placeholder="A compelling description of your HOA community that will appear in search results..."
              :disabled="isSaving"
              maxlength="160"
            />
            <p class="text-xs text-muted-foreground">
              {{ form.metaDescription?.length || 0 }}/160 characters (recommended max)
            </p>
          </div>

          <!-- Search Preview. A results page shows a listing as plain text, not a
               card, so the mock sits flat in the section, set off by a rule. -->
          <div class="border-l-2 t-border pl-4">
            <p class="text-xs font-medium text-muted-foreground mb-2">Search Preview</p>
            <div class="space-y-1">
              <p class="text-blue-600 text-lg hover:underline cursor-pointer">
                {{ form.title || "Your Page Title" }}
              </p>
              <p class="text-green-700 text-sm">
                {{ previewUrl }}
              </p>
              <p class="text-sm text-muted-foreground">
                {{ form.metaDescription || "Your meta description will appear here..." }}
              </p>
            </div>
          </div>
        </template>

        <template v-else-if="sheet === 'social'">
          <p class="type-meta">How your site appears when shared on social media.</p>
          <!-- OG Image Upload -->
          <div class="space-y-2">
            <Label>Social Share Image</Label>
            <div
              class="border-2 border-dashed rounded-lg p-6 text-center hover:border-primary/50 transition-colors cursor-pointer"
              @click="triggerOgImageUpload"
              @drop.prevent="handleOgImageDrop"
              @dragover.prevent
            >
              <input
                ref="ogImageInput"
                type="file"
                accept="image/*"
                class="hidden"
                @change="handleOgImageChange"
              />
              <div v-if="ogImagePreview || currentOgImageUrl" class="mb-4">
                <img
                  :src="ogImagePreview || currentOgImageUrl"
                  alt="OG image preview"
                  class="max-h-40 mx-auto object-cover rounded"
                />
              </div>
              <div v-else>
                <Icon name="lucide:image-plus" class="h-12 w-12 mx-auto text-muted-foreground" />
              </div>
              <p class="text-sm text-muted-foreground mt-2">
                {{ ogImagePreview ? "Click to change" : "Click or drag to upload" }}
              </p>
              <p class="text-xs text-muted-foreground">
                Recommended: 1200x630px, PNG or JPG
              </p>
            </div>
            <AppButton
              type="button"
              v-if="ogImagePreview || currentOgImageUrl"
              variant="outline"
              size="sm"
              @click="removeOgImage"
              :disabled="isSaving"
            >
              <Icon name="lucide:trash-2" class="h-4 w-4 mr-1" />
              Remove Image
            </AppButton>
          </div>

          <!-- Social Preview Card -->
          <div class="border rounded-lg overflow-hidden max-w-md">
            <div class="aspect-[1.91/1] bg-muted flex items-center justify-center">
              <img
                v-if="ogImagePreview || currentOgImageUrl"
                :src="ogImagePreview || currentOgImageUrl"
                alt="Preview"
                class="w-full h-full object-cover"
              />
              <Icon v-else name="lucide:image" class="h-16 w-16 text-muted-foreground" />
            </div>
            <div class="p-3 bg-background">
              <p class="text-xs text-muted-foreground uppercase">{{ previewDomain }}</p>
              <p class="font-semibold text-sm mt-1 line-clamp-1">
                {{ form.title || "Page Title" }}
              </p>
              <p class="text-xs text-muted-foreground mt-1 line-clamp-2">
                {{ form.metaDescription || "Page description..." }}
              </p>
            </div>
          </div>
        </template>

        <template v-else-if="sheet === 'sitemap'">
          <div class="grid grid-cols-2 gap-4">
            <div class="space-y-2">
              <Label for="changeFrequency" class="text-sm">Change Frequency</Label>
              <select
                id="changeFrequency"
                v-model="form.changeFrequency"
                class="w-full px-3 py-2 border rounded-md bg-background text-sm"
                :disabled="isSaving"
              >
                <option value="always">Always</option>
                <option value="hourly">Hourly</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
                <option value="never">Never</option>
              </select>
            </div>
            <div class="space-y-2">
              <Label for="priority" class="text-sm">Priority</Label>
              <select
                id="priority"
                v-model="form.priority"
                class="w-full px-3 py-2 border rounded-md bg-background text-sm"
                :disabled="isSaving"
              >
                <option value="1.0">1.0 (Highest)</option>
                <option value="0.9">0.9</option>
                <option value="0.8">0.8</option>
                <option value="0.7">0.7</option>
                <option value="0.6">0.6</option>
                <option value="0.5">0.5 (Default)</option>
                <option value="0.4">0.4</option>
                <option value="0.3">0.3</option>
                <option value="0.2">0.2</option>
                <option value="0.1">0.1 (Lowest)</option>
              </select>
            </div>
          </div>
        </template>
      </form>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="sheet = null">Cancel</AppButton>
        <AppButton type="submit" form="seo-form" :disabled="isSaving" data-testid="seo-save">
          {{ isSaving ? "Saving..." : "Save" }}
        </AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>

<script setup lang="ts">
import type { BlockSetting, ExtensionSeoMetadata } from "#core/types/directus";
import { toast } from "vue-sonner";

const props = defineProps<{
  /** Its library folder files the share image with the community's other files. */
  organization?: { folder?: string | { id: string } | null } | null;
  settings: BlockSetting | null;
}>();

const emit = defineEmits<{
  updated: [settings: BlockSetting];
}>();

const config = useRuntimeConfig();
const { upload: uploadFile } = useDirectusFiles();
const { update: updateSettings } = useDirectusItems<BlockSetting>("block_settings");

const isSaving = ref(false);
const ogImageInput = ref<HTMLInputElement | null>(null);
const ogImageFile = ref<File | null>(null);
const ogImagePreview = ref<string | null>(null);
const removedOgImage = ref(false);

// Current OG image URL
const currentOgImageUrl = computed(() => {
  if (removedOgImage.value) return null;
  const ogImage = props.settings?.seo?.og_image;
  if (!ogImage) return null;
  // Check if it's a full URL or just a file ID
  if (ogImage.startsWith("http")) return ogImage;
  return `${config.public.directus.url}/assets/${ogImage}`;
});

// Preview URL
const previewUrl = computed(() => {
  const baseUrl = config.public.appUrl || `https://${config.public.mainDomain}`;
  return baseUrl;
});

const previewDomain = computed(() => {
  try {
    const url = new URL(previewUrl.value);
    return url.hostname;
  } catch {
    return config.public.mainDomain;
  }
});

// Form data, as the settings row holds it (the defaults where nothing is saved).
const formOf = (settings: BlockSetting | null) => ({
  title: settings?.seo?.title || "",
  metaDescription: settings?.seo?.meta_description || "",
  noIndex: settings?.seo?.no_index || false,
  noFollow: settings?.seo?.no_follow || false,
  changeFrequency: settings?.seo?.sitemap?.change_frequency || "weekly",
  priority: settings?.seo?.sitemap?.priority || "0.5",
});
const form = ref(formOf(props.settings));

// ---- The settings shape: a row per group, a sheet per row (W12.1) ----
type SeoGroup = "search" | "social" | "sitemap";
const SHEET_TITLE: Record<SeoGroup, string> = {
  search: "Search results",
  social: "Social share image",
  sitemap: "Sitemap",
};
const sheet = ref<SeoGroup | null>(null);

// The rows read what is on file.
const saved = computed(() => formOf(props.settings));
const searchSummary = computed(() => saved.value.title.trim() || "No SEO title");
const FREQUENCY: Record<string, string> = {
  always: "Always", hourly: "Hourly", daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly", never: "Never",
};
const sitemapSummary = computed(
  () => `${FREQUENCY[saved.value.changeFrequency] ?? saved.value.changeFrequency} · priority ${saved.value.priority}`,
);

/** A sheet (or a switch) starts from what is on file, so a cancelled edit never rides along. */
function resetToSaved() {
  form.value = formOf(props.settings);
  ogImageFile.value = null;
  ogImagePreview.value = null;
  removedOgImage.value = false;
}
function open(group: SeoGroup) {
  resetToSaved();
  sheet.value = group;
}
async function saveSwitch(field: "noIndex" | "noFollow", value: boolean) {
  resetToSaved();
  form.value[field] = value;
  await saveChanges();
}

// Watch for prop changes
watch(
  () => props.settings,
  (newSettings) => {
    if (newSettings?.seo) {
      form.value = {
        title: newSettings.seo.title || "",
        metaDescription: newSettings.seo.meta_description || "",
        noIndex: newSettings.seo.no_index || false,
        noFollow: newSettings.seo.no_follow || false,
        changeFrequency: newSettings.seo.sitemap?.change_frequency || "weekly",
        priority: newSettings.seo.sitemap?.priority || "0.5",
      };
    }
  },
  { deep: true }
);

// File upload handlers
const triggerOgImageUpload = () => {
  ogImageInput.value?.click();
};

const handleOgImageChange = (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    ogImageFile.value = file;
    ogImagePreview.value = URL.createObjectURL(file);
    removedOgImage.value = false;
  }
};

const handleOgImageDrop = (event: DragEvent) => {
  const file = event.dataTransfer?.files?.[0];
  if (file && file.type.startsWith("image/")) {
    ogImageFile.value = file;
    ogImagePreview.value = URL.createObjectURL(file);
    removedOgImage.value = false;
  }
};

const removeOgImage = () => {
  ogImageFile.value = null;
  ogImagePreview.value = null;
  removedOgImage.value = true;
  if (ogImageInput.value) ogImageInput.value.value = "";
};

// Save changes
const saveChanges = async () => {
  if (!props.settings?.id) {
    toast.error("Please save branding settings first");
    return;
  }

  isSaving.value = true;

  try {
    // Upload OG image if provided
    let ogImageUrl = removedOgImage.value ? undefined : props.settings?.seo?.og_image;
    if (ogImageFile.value) {
      const folder = props.organization?.folder;
      const uploaded = await uploadFile(ogImageFile.value, {
        title: "Social Share Image",
        folder: (typeof folder === "object" ? folder?.id : folder) || undefined,
      });
      ogImageUrl = (uploaded as any)?.id || undefined;
    }

    // Build SEO object
    const seoData: ExtensionSeoMetadata = {
      title: form.value.title || undefined,
      meta_description: form.value.metaDescription || undefined,
      og_image: ogImageUrl,
      no_index: form.value.noIndex || undefined,
      no_follow: form.value.noFollow || undefined,
      sitemap: {
        change_frequency: form.value.changeFrequency as any,
        priority: form.value.priority,
      },
    };

    // Update settings
    const updated = await updateSettings(props.settings.id, {
      seo: seoData,
    });

    // Clear file refs
    ogImageFile.value = null;
    ogImagePreview.value = null;
    removedOgImage.value = false;

    emit("updated", updated);
    sheet.value = null;
  } catch (error: any) {
    console.error("Failed to save SEO settings:", error);
    toast.error(error.message || "Failed to save SEO settings");
  } finally {
    isSaving.value = false;
  }
};
</script>

<style scoped>
.seo-settings__switch {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
}
</style>
