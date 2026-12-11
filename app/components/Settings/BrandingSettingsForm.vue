<template>
  <div class="space-y-6">
    <!-- ONE surface for the tab (docs/ux-standards.md: a settings tab is one
         surface). Each group is a flat `.form-section` — a heading and a
         hairline from the group above — never a card of its own. -->
    <AppCard>
      <CardContent>
        <!-- Logo & Icon -->
        <section class="form-section">
          <h3 class="form-section__title type-card">Logo & Icon</h3>
          <p class="form-section__hint">A logo of any shape, and a square icon for small places</p>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <!-- Logo Upload -->
            <div class="space-y-4">
              <div>
                <Label>Logo</Label>
                <p class="mt-1 text-xs text-muted-foreground">Emails, the app header, sign-in and your public pages.</p>
              </div>
              <div
                class="border-2 border-dashed rounded-lg p-6 text-center hover:border-primary/50 transition-colors cursor-pointer"
                @click="triggerLogoUpload"
                @drop.prevent="handleLogoDrop"
                @dragover.prevent
              >
                <input
                  ref="logoInput"
                  type="file"
                  accept="image/*"
                  class="hidden"
                  @change="handleLogoChange"
                />
                <div v-if="logoPreview || currentLogoUrl" class="mb-4">
                  <img
                    :src="logoPreview || currentLogoUrl"
                    alt="Logo preview"
                    class="max-h-24 mx-auto object-contain"
                  />
                </div>
                <div v-else>
                  <Icon name="lucide:image" class="h-12 w-12 mx-auto text-muted-foreground" />
                </div>
                <p class="text-sm text-muted-foreground mt-2">
                  {{ logoPreview ? "Click to change" : "Click or drag to upload" }}
                </p>
                <p class="text-xs text-muted-foreground">
                  Recommended: 400x100px. Use a transparent PNG for the public site —
                  or an SVG to enable the animated color-fill logo in the header.
                </p>
              </div>
              <AppButton
                v-if="logoPreview || currentLogoUrl"
                variant="outline"
                size="sm"
                @click="removeLogo"
                :disabled="isSaving"
              >
                <Icon name="lucide:trash-2" class="h-4 w-4 mr-1" />
                Remove Logo
              </AppButton>
            </div>

            <!-- Icon Upload -->
            <div class="space-y-4">
              <div>
                <Label>Square icon</Label>
                <p class="mt-1 text-xs text-muted-foreground">The community switcher, the browser tab and the Home Screen.</p>
              </div>
              <div
                class="border-2 border-dashed rounded-lg p-6 text-center hover:border-primary/50 transition-colors cursor-pointer"
                @click="triggerIconUpload"
                @drop.prevent="handleIconDrop"
                @dragover.prevent
              >
                <input
                  ref="iconInput"
                  type="file"
                  accept="image/*"
                  class="hidden"
                  @change="handleIconChange"
                />
                <div v-if="iconPreview || currentIconUrl" class="mb-4">
                  <img
                    :src="iconPreview || currentIconUrl"
                    alt="Icon preview"
                    class="h-16 w-16 mx-auto object-contain"
                  />
                </div>
                <div v-else>
                  <Icon name="lucide:square" class="h-12 w-12 mx-auto text-muted-foreground" />
                </div>
                <p class="text-sm text-muted-foreground mt-2">
                  {{ iconPreview ? "Click to change" : "Click or drag to upload" }}
                </p>
                <p class="text-xs text-muted-foreground">
                  Recommended: a square PNG, at least 512x512px
                </p>
              </div>
              <AppButton
                v-if="iconPreview || currentIconUrl"
                variant="outline"
                size="sm"
                @click="removeIcon"
                :disabled="isSaving"
              >
                <Icon name="lucide:trash-2" class="h-4 w-4 mr-1" />
                Remove Icon
              </AppButton>
            </div>
          </div>
          <SettingsBrandMarkPreview
            :logo-url="logoPreview || currentLogoUrl"
            :icon-url="iconPreview || currentIconUrl"
            :name="organization.name || 'Your community'"
          />
        </section>

        <!-- The public site's theme (Classic / Modern / Luxury) is chosen in ONE
             place: the landing builder's Site settings. It used to be here too, and
             saving this form wrote a stale theme over the builder's choice. -->
        <!-- Brand Palette -->
        <section class="form-section">
          <h3 class="form-section__title type-card">Brand Palette</h3>
          <p class="form-section__hint">Your community's colors — used on your site and to brand outgoing emails</p>
          <div class="space-y-4">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div class="space-y-2">
                <Label for="primaryColor">Primary</Label>
                <div class="flex items-center gap-2">
                  <input
                    id="primaryColor"
                    type="color"
                    v-model="form.primaryColor"
                    class="h-9 w-12 rounded border cursor-pointer bg-background"
                    :disabled="isSaving"
                    @input="markPaletteDirty"
                  />
                  <AppInput
                    v-model="form.primaryColor"
                    class="font-mono"
                    :disabled="isSaving"
                    @input="markPaletteDirty"
                  />
                </div>
                <p class="text-xs text-muted-foreground">Email header &amp; footer bands</p>
              </div>
              <div class="space-y-2">
                <Label for="secondaryColor">Secondary</Label>
                <div class="flex items-center gap-2">
                  <input
                    id="secondaryColor"
                    type="color"
                    v-model="form.secondaryColor"
                    class="h-9 w-12 rounded border cursor-pointer bg-background"
                    :disabled="isSaving"
                    @input="markPaletteDirty"
                  />
                  <AppInput
                    v-model="form.secondaryColor"
                    class="font-mono"
                    :disabled="isSaving"
                    @input="markPaletteDirty"
                  />
                </div>
                <p class="text-xs text-muted-foreground">Site accents</p>
              </div>
              <div class="space-y-2">
                <Label for="accentColor">Accent</Label>
                <div class="flex items-center gap-2">
                  <input
                    id="accentColor"
                    type="color"
                    v-model="form.accentColor"
                    class="h-9 w-12 rounded border cursor-pointer bg-background"
                    :disabled="isSaving"
                    @input="markPaletteDirty"
                  />
                  <AppInput
                    v-model="form.accentColor"
                    class="font-mono"
                    :disabled="isSaving"
                    @input="markPaletteDirty"
                  />
                </div>
                <p class="text-xs text-muted-foreground">Email type badge</p>
              </div>
            </div>
            <div class="flex items-center justify-between gap-4">
              <p class="text-xs text-muted-foreground">
                {{ usingPlatformPalette
                  ? "Using the platform's default email colors. Pick colors above to brand your emails."
                  : "Alert emails keep their red badge regardless of your palette, so urgent messages stay urgent." }}
              </p>
              <AppButton
                v-if="!usingPlatformPalette"
                variant="outline"
                size="sm"
                @click="resetPalette"
                :disabled="isSaving"
              >
                Reset to defaults
              </AppButton>
            </div>
          </div>
        </section>

        <!-- Site Title & Description -->
        <section class="form-section">
          <h3 class="form-section__title type-card">Site Content</h3>
          <p class="form-section__hint">Title and description shown on your landing page</p>
          <div class="space-y-4">
            <!-- Title -->
            <div class="space-y-2">
              <Label for="title">Site Title</Label>
              <AppInput
                id="title"
                v-model="form.title"
                placeholder="Welcome to Our Community"
                :disabled="isSaving"
              />
            </div>

            <!-- App name: the Home Screen label -->
            <div class="space-y-2">
              <Label for="app-name">App Name</Label>
              <AppInput
                id="app-name"
                v-model="form.appName"
                :placeholder="organization?.name || 'Your community'"
                maxlength="40"
                :disabled="isSaving"
              />
              <p class="form-section__hint">
                The name under the icon when someone adds your site to their Home Screen. Keep it short; about 12
                characters show. Blank uses your organization name.
              </p>
            </div>

            <!-- Description -->
            <div class="space-y-2">
              <Label for="description">Site Description</Label>
              <textarea
                id="description"
                v-model="form.description"
                rows="3"
                class="w-full px-3 py-2 border rounded-md bg-background resize-none"
                placeholder="A brief description of your HOA community..."
                :disabled="isSaving"
              />
            </div>
          </div>
        </section>

        <!-- Email Branding -->
        <section class="form-section">
          <h3 class="form-section__title type-card">Email Branding</h3>
          <p class="form-section__hint">Defaults for outgoing emails &amp; the "view on web" page. Each send can override these.</p>
          <div class="space-y-4">
            <!-- Header line -->
            <div class="space-y-2">
              <Label for="header_text">Header line</Label>
              <AppInput
                id="header_text"
                v-model="form.headerText"
                placeholder="Official Communication of {name}"
                :disabled="isSaving"
              />
              <p class="text-xs text-muted-foreground">
                Shown under the logo. Use <code>{name}</code> or <code>{legal_name}</code> as placeholders.
              </p>
            </div>

            <!-- CC/BCC threshold -->
            <div class="space-y-2">
              <Label for="cc_bcc_threshold">CC/BCC visibility cutoff</Label>
              <AppInput
                id="cc_bcc_threshold"
                v-model.number="form.ccBccThreshold"
                type="number"
                min="1"
                class="w-32"
                :disabled="isSaving"
              />
              <p class="text-xs text-muted-foreground">
                At or below this many recipients, CC/BCC are attached to each email so everyone
                sees the copy (e.g. a violation notice). Above it, CC/BCC contacts each get one copy.
              </p>
            </div>

            <!-- Email layout -->
            <div class="space-y-2">
              <Label>Email layout</Label>
              <AppSegmentedControl
                v-model="form.emailLayout"
                :items="emailLayoutItems"
                size="sm"
                label="Email layout"
              />
              <p class="text-xs text-muted-foreground">
                Themed: your brand colors in header and footer bands. Classic: a plain white page with
                your logo centered, thin rules between sections, and a quiet footer, like a letter.
              </p>
            </div>

            <!-- Homepage URL -->
            <div class="space-y-2">
              <Label for="homepage_url">Footer homepage link</Label>
              <AppInput
                id="homepage_url"
                v-model="form.homepageUrl"
                placeholder="https://yourbuilding.com"
                :disabled="isSaving"
              />
              <p class="text-xs text-muted-foreground">
                Optional. Falls back to your external site, then your resident portal.
              </p>
            </div>

            <!-- Footer text -->
            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <Label for="email_footer_text">Footer text</Label>
                <span class="text-xs text-muted-foreground tabular-nums">
                  {{ form.emailFooterText.length }}/{{ FOOTER_TEXT_MAX }}
                </span>
              </div>
              <AppTextarea
                id="email_footer_text"
                v-model="form.emailFooterText"
                rows="3"
                :maxlength="FOOTER_TEXT_MAX"
                placeholder="Questions? Reply to this email or visit https://yourbuilding.com/help"
                :disabled="isSaving"
              />
              <p class="text-xs text-muted-foreground">
                Shown in every email's footer, above the unsubscribe line. Links are clickable.
              </p>
            </div>

            <!-- Footer building photo -->
            <div class="space-y-2">
              <Label>Footer building photo</Label>
              <div
                class="border-2 border-dashed rounded-lg p-6 text-center hover:border-primary/50 transition-colors cursor-pointer"
                @click="triggerFooterUpload"
                @drop.prevent="handleFooterDrop"
                @dragover.prevent
              >
                <input
                  ref="footerInput"
                  type="file"
                  accept="image/*"
                  class="hidden"
                  @change="handleFooterChange"
                />
                <div v-if="footerPreview || currentFooterImageUrl" class="mb-4">
                  <img
                    :src="footerPreview || currentFooterImageUrl"
                    alt="Footer building photo preview"
                    class="max-h-40 w-full mx-auto object-cover rounded"
                  />
                </div>
                <div v-else>
                  <Icon name="lucide:building" class="h-12 w-12 mx-auto text-muted-foreground" />
                </div>
                <p class="text-sm text-muted-foreground mt-2">
                  {{ footerPreview ? "Click to change" : "Click or drag to upload" }}
                </p>
                <p class="text-xs text-muted-foreground">
                  Shown full-width at the bottom of emails. Recommended: 1200px wide.
                </p>
              </div>
              <AppButton
                v-if="footerPreview || currentFooterImageUrl"
                variant="outline"
                size="sm"
                @click="removeFooterImage"
                :disabled="isSaving"
              >
                <Icon name="lucide:trash-2" class="h-4 w-4 mr-1" />
                Remove Photo
              </AppButton>
            </div>

            <!-- Live email preview -->
            <div class="space-y-2 pt-2 border-t">
              <div class="flex items-center justify-between gap-4 pt-2">
                <Label for="emailPreviewType">Email preview</Label>
                <select
                  id="emailPreviewType"
                  v-model="previewType"
                  class="px-3 py-1.5 border rounded-md bg-background text-sm"
                >
                  <option value="notice">Notice</option>
                  <option value="announcement">Announcement</option>
                  <option value="newsletter">Newsletter</option>
                  <option value="reminder">Reminder</option>
                  <option value="alert">Alert</option>
                  <option value="basic">Basic</option>
                  <option value="notification">Notification</option>
                  <option value="invitation">Member invitation</option>
                  <option value="welcome">Welcome (new HOA Admin)</option>
                  <option value="invitation-accepted">Invitation accepted</option>
                  <optgroup label="Reminders">
                    <option value="reminder-dues">Dues reminder</option>
                    <option value="reminder-meeting">Meeting reminder</option>
                    <option value="reminder-violation">Violation reminder</option>
                    <option value="reminder-poll">Poll reminder</option>
                  </optgroup>
                </select>
              </div>
              <div v-if="previewType === 'notification'" class="flex items-center justify-between gap-4">
                <Label for="emailPreviewCategory" class="text-xs text-muted-foreground">Notification about</Label>
                <select
                  id="emailPreviewCategory"
                  v-model="previewCategory"
                  class="px-3 py-1.5 border rounded-md bg-background text-sm"
                >
                  <option v-for="c in NOTIFICATION_CATEGORIES" :key="c.key" :value="c.key">{{ c.label }}</option>
                </select>
              </div>
              <p class="text-xs text-muted-foreground">
                How this email type will look for your community — including unsaved palette changes.
              </p>
              <!-- allow-color-literal: the email's own canvas. Mail clients show it on
                   white in every theme, so the frame must not turn dark around it. -->
              <div class="relative rounded-lg border overflow-hidden bg-white">
                <div
                  v-if="previewLoading"
                  class="absolute inset-0 flex items-center justify-center text-muted-foreground pointer-events-none"
                >
                  <Icon name="lucide:loader-2" class="h-6 w-6 animate-spin" />
                </div>
                <iframe
                  v-if="previewSrc"
                  :src="previewSrc"
                  sandbox=""
                  title="Email preview"
                  data-testid="branding-email-preview"
                  class="w-full h-[560px]"
                  :class="{ 'opacity-60': previewLoading }"
                  @load="previewLoading = false"
                />
              </div>
            </div>
          </div>
        </section>
      </CardContent>
    </AppCard>

    <!-- Save Button -->
    <div class="flex justify-end">
      <AppButton @click="saveChanges" :disabled="isSaving">
        <Icon
          v-if="isSaving"
          name="lucide:loader-2"
          class="mr-2 h-4 w-4 animate-spin"
        />
        {{ isSaving ? "Saving..." : "Save Branding" }}
      </AppButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { HoaOrganization, BlockSetting, DirectusFile } from "#core/types/directus";
import { DEFAULT_CC_BCC_THRESHOLD } from "#core/shared/email/cc";
import { FOOTER_TEXT_MAX } from "#core/shared/email/footer-text";

const emailLayoutItems = [
  { value: "themed", label: "Themed" },
  { value: "classic", label: "Classic" },
];
import { NOTIFICATION_CATEGORIES } from "#core/shared/notifications/preferences";
import { toast } from "vue-sonner";

const props = defineProps<{
  organization: HoaOrganization;
  settings: BlockSetting | null;
}>();

const emit = defineEmits<{
  updated: [settings: BlockSetting];
}>();

const config = useRuntimeConfig();
const { upload: uploadFile } = useDirectusFiles();
const { update: updateSettings, create: createSettings } = useDirectusItems<BlockSetting>("block_settings");
const { update: updateOrganization } = useDirectusItems<HoaOrganization>("hoa_organizations");

const isSaving = ref(false);
const logoInput = ref<HTMLInputElement | null>(null);
const iconInput = ref<HTMLInputElement | null>(null);
const footerInput = ref<HTMLInputElement | null>(null);
const logoFile = ref<File | null>(null);
const iconFile = ref<File | null>(null);
const footerFile = ref<File | null>(null);
const logoPreview = ref<string | null>(null);
const iconPreview = ref<string | null>(null);
const footerPreview = ref<string | null>(null);
const removedLogo = ref(false);
const removedIcon = ref(false);
const removedFooter = ref(false);

// Helper to get file ID
const getFileId = (file: DirectusFile | string | null | undefined): string | null => {
  if (!file) return null;
  if (typeof file === "string") return file;
  return file.id || null;
};

// Current image URLs
const currentLogoUrl = computed(() => {
  if (removedLogo.value) return null;
  const logoId = getFileId(props.settings?.logo);
  if (!logoId) return null;
  return `${config.public.directus.url}/assets/${logoId}`;
});

const currentIconUrl = computed(() => {
  if (removedIcon.value) return null;
  const iconId = getFileId(props.settings?.icon);
  if (!iconId) return null;
  return `${config.public.directus.url}/assets/${iconId}`;
});

const currentFooterImageUrl = computed(() => {
  if (removedFooter.value) return null;
  const footerId = getFileId(props.settings?.footer_image);
  if (!footerId) return null;
  return `${config.public.directus.url}/assets/${footerId}`;
});

// Extract colors from settings
const getColors = () => {
  const colors = props.settings?.colors?.[0];
  return {
    primary: colors?.primary || "#2563eb",
    secondary: colors?.secondary || "#64748b",
    accent: colors?.accent || "#f59e0b",
  };
};

// Form data
const form = ref({
  primaryColor: getColors().primary,
  secondaryColor: getColors().secondary,
  accentColor: getColors().accent,
  headingFont: props.settings?.heading_font || "sans-serif",
  bodyFont: props.settings?.body_font || "sans-serif",
  title: props.settings?.title || "",
  appName: props.settings?.app_name || "",
  description: props.settings?.description || "",
  headerText: props.settings?.header_text || "",
  homepageUrl: props.settings?.homepage_url || "",
  emailFooterText: props.settings?.email_footer_text || "",
  emailLayout: props.settings?.email_layout === "classic" ? "classic" : "themed",
  ccBccThreshold: props.settings?.cc_bcc_threshold ?? DEFAULT_CC_BCC_THRESHOLD,
});

// Palette state. The form has always carried colour values (defaulted when the
// org has none), but emails now consume the palette — so `colors` is only
// written when the org already had one or the user actually touched a picker,
// and never silently defaulted into existence by an unrelated save.
const paletteDirty = ref(false);
const paletteCleared = ref(false);
const hadPalette = computed(() => !!props.settings?.colors?.length);
const usingPlatformPalette = computed(
  () => paletteCleared.value || (!paletteDirty.value && !hadPalette.value)
);

const markPaletteDirty = () => {
  paletteDirty.value = true;
  paletteCleared.value = false;
};

const resetPalette = () => {
  const defaults = { primary: "#2563eb", secondary: "#64748b", accent: "#f59e0b" };
  form.value.primaryColor = defaults.primary;
  form.value.secondaryColor = defaults.secondary;
  form.value.accentColor = defaults.accent;
  paletteDirty.value = false;
  paletteCleared.value = true;
};

// The palette to save/preview: null = platform defaults, undefined = keep stored.
const effectivePalette = computed(() => {
  if (paletteCleared.value) return null;
  if (paletteDirty.value || hadPalette.value) {
    return [
      {
        primary: form.value.primaryColor,
        secondary: form.value.secondaryColor,
        accent: form.value.accentColor,
      },
    ];
  }
  return undefined;
});

// Live email preview — GET /api/email/preview-mjml renders the real builders
// (the MJML partials) with this form's unsaved palette and header line, so the
// iframe shows the email as it will go out. Debounced; the iframe's own load
// event ends the loading state.
const previewType = ref("notice");
const previewCategory = ref("task");
const previewSrc = ref("");
const previewLoading = ref(true);

const buildPreviewSrc = () => {
  const params = new URLSearchParams({ org: props.organization.id, template: previewType.value, format: "html" });
  if (previewType.value === "notification") params.set("category", previewCategory.value);
  const palette = effectivePalette.value;
  if (palette === null) params.set("palette", "none");
  else if (palette?.[0]) {
    for (const k of ["primary", "secondary", "accent"] as const) if (palette[0][k]) params.set(k, palette[0][k]!);
  }
  params.set("headerText", form.value.headerText || "");
  return `/api/email/preview-mjml?${params.toString()}`;
};

const refreshPreview = () => {
  const next = buildPreviewSrc();
  if (next === previewSrc.value) return;
  previewLoading.value = true;
  previewSrc.value = next;
};

const refreshPreviewDebounced = useDebounceFn(refreshPreview, 400);

watch([previewType, previewCategory, effectivePalette, () => form.value.headerText], () => refreshPreviewDebounced(), { deep: true });
onMounted(refreshPreview);

// Watch for prop changes
watch(
  () => props.settings,
  (newSettings) => {
    if (newSettings) {
      const colors = newSettings.colors?.[0];
      form.value = {
        primaryColor: colors?.primary || "#2563eb",
        secondaryColor: colors?.secondary || "#64748b",
        accentColor: colors?.accent || "#f59e0b",
        headingFont: newSettings.heading_font || "sans-serif",
        bodyFont: newSettings.body_font || "sans-serif",
        title: newSettings.title || "",
        appName: newSettings.app_name || "",
        description: newSettings.description || "",
        headerText: newSettings.header_text || "",
        homepageUrl: newSettings.homepage_url || "",
        emailFooterText: newSettings.email_footer_text || "",
        emailLayout: newSettings.email_layout === "classic" ? "classic" : "themed",
        ccBccThreshold: newSettings.cc_bcc_threshold ?? DEFAULT_CC_BCC_THRESHOLD,
      };
      paletteDirty.value = false;
      paletteCleared.value = false;
    }
  },
  { deep: true }
);

// File upload handlers
const triggerLogoUpload = () => {
  logoInput.value?.click();
};

const triggerIconUpload = () => {
  iconInput.value?.click();
};

const handleLogoChange = (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    logoFile.value = file;
    logoPreview.value = URL.createObjectURL(file);
    removedLogo.value = false;
  }
};

const handleIconChange = (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    iconFile.value = file;
    iconPreview.value = URL.createObjectURL(file);
    removedIcon.value = false;
  }
};

const handleLogoDrop = (event: DragEvent) => {
  const file = event.dataTransfer?.files?.[0];
  if (file && file.type.startsWith("image/")) {
    logoFile.value = file;
    logoPreview.value = URL.createObjectURL(file);
    removedLogo.value = false;
  }
};

const handleIconDrop = (event: DragEvent) => {
  const file = event.dataTransfer?.files?.[0];
  if (file && file.type.startsWith("image/")) {
    iconFile.value = file;
    iconPreview.value = URL.createObjectURL(file);
    removedIcon.value = false;
  }
};

const removeLogo = () => {
  logoFile.value = null;
  logoPreview.value = null;
  removedLogo.value = true;
  if (logoInput.value) logoInput.value.value = "";
};

const removeIcon = () => {
  iconFile.value = null;
  iconPreview.value = null;
  removedIcon.value = true;
  if (iconInput.value) iconInput.value.value = "";
};

const triggerFooterUpload = () => {
  footerInput.value?.click();
};

const handleFooterChange = (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    footerFile.value = file;
    footerPreview.value = URL.createObjectURL(file);
    removedFooter.value = false;
  }
};

const handleFooterDrop = (event: DragEvent) => {
  const file = event.dataTransfer?.files?.[0];
  if (file && file.type.startsWith("image/")) {
    footerFile.value = file;
    footerPreview.value = URL.createObjectURL(file);
    removedFooter.value = false;
  }
};

const removeFooterImage = () => {
  footerFile.value = null;
  footerPreview.value = null;
  removedFooter.value = true;
  if (footerInput.value) footerInput.value.value = "";
};

// Save changes
const saveChanges = async () => {
  isSaving.value = true;

  try {
    // Get org folder ID for file uploads
    const folderId = typeof props.organization.folder === "object"
      ? props.organization.folder?.id
      : props.organization.folder;

    // Upload new logo if provided
    let logoId = removedLogo.value ? null : getFileId(props.settings?.logo);
    if (logoFile.value) {
      const uploadedLogo = await uploadFile(logoFile.value, {
        title: `${props.organization.name} Logo`,
        folder: folderId || undefined,
      });
      logoId = (uploadedLogo as any)?.id || null;
    }

    // Upload new icon if provided
    let iconId = removedIcon.value ? null : getFileId(props.settings?.icon);
    if (iconFile.value) {
      const uploadedIcon = await uploadFile(iconFile.value, {
        title: `${props.organization.name} Icon`,
        folder: folderId || undefined,
      });
      iconId = (uploadedIcon as any)?.id || null;
    }

    // Upload new footer building photo if provided
    let footerImageId = removedFooter.value ? null : getFileId(props.settings?.footer_image);
    if (footerFile.value) {
      const uploadedFooter = await uploadFile(footerFile.value, {
        title: `${props.organization.name} Email Footer Photo`,
        folder: folderId || undefined,
      });
      footerImageId = (uploadedFooter as any)?.id || null;
    }

    // Prepare settings data
    const settingsData: Partial<BlockSetting> = {
      title: form.value.title,
      app_name: form.value.appName.trim() || null,
      description: form.value.description,
      heading_font: form.value.headingFont as "serif" | "sans-serif",
      body_font: form.value.bodyFont as "serif" | "sans-serif",
      logo: logoId,
      icon: iconId,
      header_text: form.value.headerText || null,
      homepage_url: form.value.homepageUrl || null,
      email_footer_text: form.value.emailFooterText.trim() || null,
      email_layout: form.value.emailLayout === "classic" ? "classic" : null,
      footer_image: footerImageId,
      cc_bcc_threshold: Number(form.value.ccBccThreshold) || DEFAULT_CC_BCC_THRESHOLD,
      status: "published",
    };

    // Only write the palette when it means something (see the note above).
    if (effectivePalette.value !== undefined) {
      settingsData.colors = effectivePalette.value;
    }

    let updatedSettings: BlockSetting;

    if (props.settings?.id) {
      // Update existing settings
      updatedSettings = await updateSettings(props.settings.id, settingsData);
    } else {
      // Create new settings
      const newSettings = await createSettings({
        ...settingsData,
        organization: props.organization.id,
      });

      // Link settings to organization
      await updateOrganization(props.organization.id, {
        settings: newSettings.id,
      });

      updatedSettings = newSettings;
    }

    // Clear file refs
    logoFile.value = null;
    iconFile.value = null;
    footerFile.value = null;
    logoPreview.value = null;
    iconPreview.value = null;
    footerPreview.value = null;
    removedLogo.value = false;
    removedIcon.value = false;
    removedFooter.value = false;
    paletteDirty.value = false;
    paletteCleared.value = false;

    emit("updated", updatedSettings);
    refreshPreviewDebounced();
  } catch (error: any) {
    console.error("Failed to save branding:", error);
    toast.error(error.message || "Failed to save branding settings");
  } finally {
    isSaving.value = false;
  }
};
</script>
