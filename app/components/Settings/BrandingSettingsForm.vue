<!--
  Organization › Branding in the settings shape (docs/plan-ux-rollout.md W12.1,
  2.9 Settings): grouped inset rows, each opening a sheet for its group. Every
  sheet's Save writes the same settings payload this form always wrote; a sheet
  opens on what is on file, so a cancelled edit never rides along with the next.
-->
<template>
  <div class="settings-cols settings-cols--pass" data-testid="branding-settings">
    <section class="space-y-2" aria-labelledby="branding-brand">
      <h2 id="branding-brand" class="type-meta px-4">Brand</h2>
      <AppGroupedList as="ul">
        <li><AppGroupedRow button icon="lucide:image" title="Logo and icon" :meta="marksSummary" data-testid="branding-row-marks" @click="open('marks')" /></li>
        <li>
          <AppGroupedRow button icon="lucide:palette" title="Colors" :meta="paletteSummary" data-testid="branding-row-palette" @click="open('palette')">
            <template #trailing>
              <span v-if="savedSwatches.length" class="flex gap-1" aria-hidden="true">
                <span v-for="(c, i) in savedSwatches" :key="i" class="branding__swatch" :style="{ background: c }" />
              </span>
            </template>
          </AppGroupedRow>
        </li>
      </AppGroupedList>
    </section>

    <section class="space-y-2" aria-labelledby="branding-site">
      <h2 id="branding-site" class="type-meta px-4">Site</h2>
      <AppGroupedList as="ul">
        <li><AppGroupedRow button icon="lucide:type" title="Site content" :meta="siteSummary" data-testid="branding-row-site" @click="open('site')" /></li>
      </AppGroupedList>
      <p class="type-meta px-4">The title and description on your landing page, and the Home Screen name.</p>
    </section>

    <section v-if="email" class="space-y-2" aria-labelledby="branding-email">
      <h2 id="branding-email" class="type-meta px-4">Email branding</h2>
      <AppGroupedList as="ul">
        <li><AppGroupedRow button icon="lucide:panel-top" title="Header and layout" :meta="headerSummary" data-testid="branding-row-header" @click="open('header')" /></li>
        <li><AppGroupedRow button icon="lucide:panel-bottom" title="Footer" :meta="footerSummary" data-testid="branding-row-footer" @click="open('footer')" /></li>
        <li><AppGroupedRow button icon="lucide:share-2" title="Social links" :meta="socialSummary" data-testid="branding-row-social" @click="open('social')" /></li>
        <li><AppGroupedRow button icon="lucide:message-circle-heart" title="Closing callout" :meta="calloutSummary" data-testid="branding-row-callout" @click="open('callout')" /></li>
        <li><AppGroupedRow button icon="lucide:users" title="CC and BCC cutoff" :meta="ccSummary" data-testid="branding-row-cc" @click="open('cc')" /></li>
        <li><AppGroupedRow button icon="lucide:eye" title="Preview an email" meta="Each email type, as your community gets it" data-testid="branding-row-preview" @click="open('preview')" /></li>
      </AppGroupedList>
      <p class="type-meta px-4">Defaults for outgoing emails and the "view on web" page. Each send can override these.</p>
    </section>

    <!-- One sheet, its body by group. Each Save writes the form's one payload. -->
    <AppBottomSheet
      :open="sheet !== null"
      :title="sheet ? SHEET_TITLE[sheet] : ''"
      :size="sheet === 'preview' || sheet === 'marks' ? 'lg' : 'md'"
      :confirm-discard="sheet !== 'preview'"
      @update:open="(v: boolean) => { if (!v) sheet = null; }"
    >
      <form id="branding-form" :ref="savers().saving.root" class="space-y-4" @submit.prevent="saveChanges">
        <p v-if="preparingImage" class="text-sm t-text-muted" role="status" data-testid="branding-preparing">{{ PREPARING_PHOTO }}</p>
        <template v-if="sheet === 'marks'">
          <p class="type-meta">A logo of any shape, a square icon for small places, and a picture for the top of the app.</p>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <!-- Logo Upload -->
            <div class="space-y-4">
              <div>
                <Label>Logo</Label>
                <p class="mt-1 text-xs text-muted-foreground">Emails, sign-in and your public pages.</p>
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
                type="button"
                v-if="logoPreview || currentLogoUrl"
                variant="outline"
                size="sm"
                @click="removeLogo"
              >
                <Icon name="lucide:trash-2" class="h-4 w-4 mr-1" />
                Remove Logo
              </AppButton>
            </div>

            <!-- Icon Upload -->
            <div class="space-y-4">
              <div>
                <Label>Square icon</Label>
                <p class="mt-1 text-xs text-muted-foreground">The community switcher, the browser tab and the Home Screen. Also the top of the app, until you add a header image.</p>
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
                type="button"
                v-if="iconPreview || currentIconUrl"
                variant="outline"
                size="sm"
                @click="removeIcon"
              >
                <Icon name="lucide:trash-2" class="h-4 w-4 mr-1" />
                Remove Icon
              </AppButton>
            </div>

            <!-- Header image -->
            <div class="space-y-4 md:col-span-2">
              <div>
                <Label>Header image</Label>
                <p class="mt-1 text-xs text-muted-foreground">The top of every page in the app. An all-white or all-black picture with a clear background changes color by itself, so it shows in light and dark mode.</p>
              </div>
              <div
                class="border-2 border-dashed rounded-lg p-6 text-center hover:border-primary/50 transition-colors cursor-pointer"
                data-testid="branding-header-image"
                @click="headerInput?.click()"
                @drop.prevent="(e: DragEvent) => pickHeader(e.dataTransfer?.files?.[0])"
                @dragover.prevent
              >
                <input
                  ref="headerInput"
                  type="file"
                  accept="image/*"
                  class="hidden"
                  @change="(e: Event) => pickHeader((e.target as HTMLInputElement).files?.[0])"
                />
                <!-- A mid grey ground: a white picture and a black one both show on it. -->
                <div v-if="headerPreview || currentHeaderUrl" class="mx-auto mb-4 w-fit rounded-lg bg-muted-foreground px-6 py-4">
                  <img :src="(headerPreview || currentHeaderUrl)!" alt="Header image preview" class="max-h-16 object-contain" />
                </div>
                <div v-else>
                  <Icon name="lucide:panel-top" class="h-12 w-12 mx-auto text-muted-foreground" />
                </div>
                <p class="text-sm text-muted-foreground mt-2">
                  {{ headerPreview ? "Click to change" : "Click or drag to upload" }}
                </p>
                <p class="text-xs text-muted-foreground">
                  Recommended: a wide PNG with a clear background, at least 150px tall
                </p>
              </div>
              <AppButton
                type="button"
                v-if="headerPreview || currentHeaderUrl"
                variant="outline"
                size="sm"
                @click="removeHeader"
              >
                <Icon name="lucide:trash-2" class="h-4 w-4 mr-1" />
                Remove Header Image
              </AppButton>
            </div>
          </div>
          <SettingsBrandMarkPreview
            :logo-url="logoPreview || currentLogoUrl"
            :icon-url="iconPreview || currentIconUrl"
            :header-url="headerPreview || currentHeaderUrl"
            :name="organization.name || 'Your community'"
          />
        </template>

        <!-- The public site's theme (Classic / Modern / Luxury) is chosen in ONE
             place: the landing builder's Site settings. -->
        <template v-else-if="sheet === 'palette'">
          <p class="type-meta">Your community's colors, used in the app and to brand outgoing emails. Your public site's colors are picked in the site builder; until you pick colors here, the app uses the site's.</p>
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
                    @input="markPaletteDirty"
                  />
                  <AppInput
                    v-model="form.primaryColor"
                    class="font-mono"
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
                    @input="markPaletteDirty"
                  />
                  <AppInput
                    v-model="form.secondaryColor"
                    class="font-mono"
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
                    @input="markPaletteDirty"
                  />
                  <AppInput
                    v-model="form.accentColor"
                    class="font-mono"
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
                type="button"
                v-if="!usingPlatformPalette"
                variant="outline"
                size="sm"
                @click="resetPalette"
              >
                Reset to defaults
              </AppButton>
            </div>
          </div>
        </template>

        <template v-else-if="sheet === 'site'">
          <!-- Title -->
          <div class="space-y-2">
            <Label for="title">Site Title</Label>
            <AppInput
              id="title"
              v-model="form.title"
              placeholder="Welcome to Our Community"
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
            />
            <p class="type-meta">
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
            />
          </div>
        </template>

        <template v-else-if="sheet === 'header'">
          <!-- Header line -->
          <div class="space-y-2">
            <Label for="header_text">Header line</Label>
            <AppInput
              id="header_text"
              v-model="form.headerText"
              placeholder="Official Communication of {name}"
            />
            <p class="text-xs text-muted-foreground">
              Shown under the logo. Use <code>{name}</code> or <code>{legal_name}</code> as placeholders.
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
        </template>

        <template v-else-if="sheet === 'social'">
          <p class="type-meta">Shown as icons at the foot of your agenda and minutes emails. Leave one blank to leave it out.</p>
          <div v-for="site in SOCIAL_SITES" :key="site.key" class="space-y-2">
            <Label :for="`social-${site.key}`">{{ site.label }}</Label>
            <AppInput
              :id="`social-${site.key}`"
              v-model="form.social[site.key]"
              :placeholder="site.placeholder"
              maxlength="300"
              autocapitalize="off"
              spellcheck="false"
              :aria-invalid="wrongSocial.includes(site.key) || undefined"
              :aria-describedby="wrongSocial.includes(site.key) ? `social-${site.key}-error` : undefined"
              @update:model-value="wrongSocial = wrongSocial.filter((k) => k !== site.key)"
            />
            <p v-if="wrongSocial.includes(site.key)" :id="`social-${site.key}-error`" class="text-xs text-destructive" role="alert">
              Enter your {{ site.label }} page's address, like {{ site.placeholder }}.
            </p>
          </div>
        </template>

        <template v-else-if="sheet === 'footer'">
          <!-- Homepage URL -->
          <div class="space-y-2">
            <Label for="homepage_url">Footer homepage link</Label>
            <AppInput
              id="homepage_url"
              v-model="form.homepageUrl"
              placeholder="https://yourbuilding.com"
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
              type="button"
              v-if="footerPreview || currentFooterImageUrl"
              variant="outline"
              size="sm"
              @click="removeFooterImage"
            >
              <Icon name="lucide:trash-2" class="h-4 w-4 mr-1" />
              Remove Photo
            </AppButton>
          </div>
        </template>

        <template v-else-if="sheet === 'callout'">
          <div class="flex items-center justify-between gap-4">
            <div>
              <Label for="callout-on">Show the callout</Label>
              <p class="text-xs text-muted-foreground">Below the board's names in your agenda and minutes emails.</p>
            </div>
            <AppSwitch id="callout-on" v-model="form.callout.on" />
          </div>
          <template v-if="form.callout.on">
            <div class="branding__callout" :style="calloutLook" data-testid="branding-callout-preview">
              <p class="text-lg font-medium">{{ form.callout.heading.trim() || CALLOUT_HEADING }}</p>
              <ul v-if="calloutLinks.length" class="flex flex-wrap justify-center gap-5" aria-label="Links in the callout">
                <li v-for="l in calloutLinks" :key="l.label" class="grid justify-items-center gap-1 text-xs"><img :src="l.icon" alt="" class="size-4" />{{ l.label }}</li>
              </ul>
              <p v-if="form.callout.message.trim()" class="text-sm">{{ form.callout.message.trim() }}</p>
            </div>
            <div class="space-y-2">
              <Label for="callout-heading">Heading</Label>
              <AppInput id="callout-heading" v-model="form.callout.heading" :maxlength="CALLOUT_HEADING_MAX" :placeholder="CALLOUT_HEADING" />
            </div>
            <div class="space-y-2">
              <Label for="callout-message">Message (optional)</Label>
              <AppTextarea id="callout-message" v-model="form.callout.message" rows="2" :maxlength="CALLOUT_MESSAGE_MAX" />
              <p class="text-xs text-muted-foreground">{{ calloutNote }}</p>
            </div>
            <div class="space-y-2">
              <Label for="callout-photo">Photo</Label>
              <input id="callout-photo" ref="calloutInput" type="file" accept="image/*" class="hidden" @change="handleCalloutChange" />
              <div class="flex flex-wrap gap-2">
                <AppButton type="button" variant="outline" size="sm" @click="calloutInput?.click()">
                  <Icon name="lucide:image" class="h-4 w-4 mr-1" />
                  Choose a photo
                </AppButton>
                <AppButton v-if="ownCalloutPhoto" type="button" variant="outline" size="sm" data-testid="branding-callout-default-photo" @click="removeCalloutPhoto">
                  Use the default
                </AppButton>
              </div>
              <p class="text-xs text-muted-foreground">Without one, it uses your public page's photo, or your primary color. Photos are darkened so the words stay readable.</p>
            </div>
          </template>
        </template>

        <template v-else-if="sheet === 'cc'">
          <!-- CC/BCC threshold -->
          <div class="space-y-2">
            <Label for="cc_bcc_threshold">CC/BCC visibility cutoff</Label>
            <AppInput
              id="cc_bcc_threshold"
              v-model.number="form.ccBccThreshold"
              type="number"
              min="1"
              class="w-32"
            />
            <p class="text-xs text-muted-foreground">
              At or below this many recipients, CC/BCC are attached to each email so everyone
              sees the copy (e.g. a violation notice). Above it, CC/BCC contacts each get one copy.
            </p>
          </div>
        </template>

        <!-- Not a field group: a look, so its sheet has Done and nothing to discard. -->
        <template v-else-if="sheet === 'preview'">
          <!-- Live email preview -->
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-4">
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
        </template>
      </form>
      <template #footer>
        <AppButton v-if="sheet === 'preview'" type="button" @click="sheet = null">Done</AppButton>
        <template v-else>
          <AppButton type="button" variant="ghost" @click="sheet = null">Cancel</AppButton>
          <AppButton type="submit" form="branding-form" :saving="savers().saving.is()" data-testid="branding-save">Save</AppButton>
        </template>
      </template>
    </AppBottomSheet>
  </div>
</template>

<script setup lang="ts">
import type { HoaOrganization, BlockSetting, DirectusFile } from "#core/types/directus";
import { DEFAULT_CC_BCC_THRESHOLD } from "#core/shared/email/cc";
import { FOOTER_TEXT_MAX } from "#core/shared/email/footer-text";
import { SOCIAL_SITES, readSocialLinks, socialLinksToStore, type SocialKey } from "#core/shared/email/social-links";
import { CALLOUT_HEADING, CALLOUT_HEADING_MAX, CALLOUT_MESSAGE_MAX, calloutColor, calloutPhotoUrl, calloutToStore, readCallout } from "#core/shared/email/callout";
import { emailQuickLinks } from "#core/shared/email/quick-links";

const emailLayoutItems = [
  { value: "themed", label: "Themed" },
  { value: "classic", label: "Classic" },
];
import { NOTIFICATION_CATEGORIES } from "#core/shared/notifications/preferences";
import { toast } from "vue-sonner";
import { PREPARING_PHOTO, fitForUpload } from "#core/app/utils/photo-upload";
import { failureReason } from "#core/shared/failure-reason";

const props = withDefaults(
  defineProps<{
    organization: HoaOrganization;
    settings: BlockSetting | null;
    /** The Email branding rows; Setup's Public site step leaves them out. */
    email?: boolean;
  }>(),
  { email: true },
);

const emit = defineEmits<{
  updated: [settings: BlockSetting];
}>();

const config = useRuntimeConfig();
const { upload: uploadFile } = useDirectusFiles();
const { update: updateSettings, create: createSettings } = useDirectusItems<BlockSetting>("block_settings");
const { update: updateOrganization } = useDirectusItems<HoaOrganization>("hoa_organizations");

const saving = useSaving();
// The template reads them through a function: with a v-model inside nested v-ifs, vue-tsc
// takes a bare saver for a ref and asks for `.value`.
const savers = () => ({ saving });
const logoInput = ref<HTMLInputElement | null>(null);
const iconInput = ref<HTMLInputElement | null>(null);
const footerInput = ref<HTMLInputElement | null>(null);
const calloutInput = ref<HTMLInputElement | null>(null);
const calloutFile = ref<File | null>(null);
const calloutPreview = ref<string | null>(null);
const removedCallout = ref(false);
const logoFile = ref<File | null>(null);
const iconFile = ref<File | null>(null);
const footerFile = ref<File | null>(null);
const logoPreview = ref<string | null>(null);
const iconPreview = ref<string | null>(null);
const footerPreview = ref<string | null>(null);
const removedLogo = ref(false);
const removedIcon = ref(false);
const removedFooter = ref(false);
const headerInput = ref<HTMLInputElement | null>(null);
const headerFile = ref<File | null>(null);
const headerPreview = ref<string | null>(null);
const removedHeader = ref(false);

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

const currentHeaderUrl = computed(() => {
  const id = removedHeader.value ? null : getFileId(props.settings?.header_image);
  return id ? `${config.public.directus.url}/assets/${id}` : null;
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

// Every site has a value, so each field is bound from the start.
function socialOf(settings: BlockSetting | null): Record<SocialKey, string> {
  const links = readSocialLinks(settings?.social_links);
  return Object.fromEntries(SOCIAL_SITES.map((s) => [s.key, links[s.key] ?? ""])) as Record<SocialKey, string>;
}
/** The sites whose typed value is not one of their pages; each says so under its field. */
const wrongSocial = ref<SocialKey[]>([]);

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
  social: socialOf(props.settings),
  callout: readCallout(props.settings?.email_callout),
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

// The form as the settings row holds it (the defaults where nothing is saved).
const formOf = (settings: BlockSetting | null) => {
  const colors = settings?.colors?.[0];
  return {
    primaryColor: colors?.primary || "#2563eb",
    secondaryColor: colors?.secondary || "#64748b",
    accentColor: colors?.accent || "#f59e0b",
    headingFont: settings?.heading_font || "sans-serif",
    bodyFont: settings?.body_font || "sans-serif",
    title: settings?.title || "",
    appName: settings?.app_name || "",
    description: settings?.description || "",
    headerText: settings?.header_text || "",
    homepageUrl: settings?.homepage_url || "",
    emailFooterText: settings?.email_footer_text || "",
    emailLayout: settings?.email_layout === "classic" ? "classic" : "themed",
    social: socialOf(settings),
    callout: readCallout(settings?.email_callout),
    ccBccThreshold: settings?.cc_bcc_threshold ?? DEFAULT_CC_BCC_THRESHOLD,
  };
};

// Watch for prop changes
watch(
  () => props.settings,
  (newSettings) => {
    if (newSettings) {
      form.value = formOf(newSettings);
      paletteDirty.value = false;
      paletteCleared.value = false;
    }
  },
  { deep: true }
);

// ---- The settings shape: a row per group, a sheet per row (W12.1) ----
type BrandingGroup = "marks" | "palette" | "site" | "header" | "footer" | "social" | "callout" | "cc" | "preview";
const SHEET_TITLE: Record<BrandingGroup, string> = {
  marks: "Logo and icon",
  palette: "Colors",
  site: "Site content",
  header: "Email header and layout",
  footer: "Email footer",
  social: "Social links",
  callout: "Closing callout",
  cc: "CC and BCC cutoff",
  preview: "Email preview",
};
const sheet = ref<BrandingGroup | null>(null);

/** A sheet opens on what is on file, so a cancelled edit never rides along with the next save. */
function open(group: BrandingGroup) {
  form.value = formOf(props.settings);
  wrongSocial.value = [];
  paletteDirty.value = false;
  paletteCleared.value = false;
  logoFile.value = iconFile.value = footerFile.value = null;
  logoPreview.value = iconPreview.value = footerPreview.value = null;
  removedLogo.value = removedIcon.value = removedFooter.value = false;
  clearCalloutPhoto();
  clearHeader();
  sheet.value = group;
}

// The rows read what is on file.
const saved = computed(() => formOf(props.settings));
const marksSummary = computed(() => {
  const logo = !!getFileId(props.settings?.logo);
  const icon = !!getFileId(props.settings?.icon);
  const marks = logo && icon ? "Logo and square icon" : logo ? "Logo · no square icon" : icon ? "Square icon · no logo" : "No logo or icon";
  return getFileId(props.settings?.header_image) ? `${marks} · Header image` : marks;
});
const savedSwatches = computed(() => {
  const c = props.settings?.colors?.[0];
  return c ? [c.primary, c.secondary, c.accent].filter((v): v is string => !!v) : [];
});
const paletteSummary = computed(() => (hadPalette.value ? "Your palette" : "The platform's default colors"));
const siteSummary = computed(() => saved.value.title.trim() || "No site title");
const headerSummary = computed(() =>
  [saved.value.headerText.trim() || "No header line", saved.value.emailLayout === "classic" ? "Classic" : "Themed"].join(" · "),
);
const footerSummary = computed(() => {
  const parts = [
    saved.value.emailFooterText.trim() ? "Footer text" : "",
    saved.value.homepageUrl.trim() ? "Homepage link" : "",
    getFileId(props.settings?.footer_image) ? "Building photo" : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "The default footer";
});
const socialSummary = computed(() => SOCIAL_SITES.filter((s) => saved.value.social[s.key]).map((s) => s.label).join(" · ") || "None yet");
const calloutSummary = computed(() => (saved.value.callout.on ? saved.value.callout.heading || CALLOUT_HEADING : "Off"));
const ccSummary = computed(() => {
  const n = Number(saved.value.ccBccThreshold) || DEFAULT_CC_BCC_THRESHOLD;
  return `Copies shown to everyone up to ${n} ${n === 1 ? "recipient" : "recipients"}`;
});

// File upload handlers
// Every image here goes up through one Vercel request (4.5 MB): a photo over
// 4 MB is redrawn to fit first (fitPhoto), never below 1280 px on its longest
// side so a logo stays sharp. An SVG or GIF is left as it is. The logo and
// footer image head every community email, and Outlook and Gmail don't render
// WebP: a WebP is redrawn too, as a PNG when it has clear parts.
const preparingImage = ref(false);
const BRAND_IMAGE_TYPES = ["image/jpeg", "image/png"];
async function brandImage(file: File | undefined): Promise<File | null> {
  if (!file || !file.type.startsWith("image/")) return null;
  const out = await fitForUpload(file, { minEdge: 1280, types: BRAND_IMAGE_TYPES, emailSafe: true, preparing: preparingImage });
  if (out.error) toast.error(out.error);
  return out.file ?? null;
}

const triggerLogoUpload = () => {
  logoInput.value?.click();
};

const triggerIconUpload = () => {
  iconInput.value?.click();
};

const handleLogoChange = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = await brandImage(input.files?.[0]);
  if (file) {
    logoFile.value = file;
    logoPreview.value = URL.createObjectURL(file);
    removedLogo.value = false;
  }
};

const handleIconChange = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = await brandImage(input.files?.[0]);
  if (file) {
    iconFile.value = file;
    iconPreview.value = URL.createObjectURL(file);
    removedIcon.value = false;
  }
};

const handleLogoDrop = async (event: DragEvent) => {
  const file = await brandImage(event.dataTransfer?.files?.[0]);
  if (file) {
    logoFile.value = file;
    logoPreview.value = URL.createObjectURL(file);
    removedLogo.value = false;
  }
};

const handleIconDrop = async (event: DragEvent) => {
  const file = await brandImage(event.dataTransfer?.files?.[0]);
  if (file) {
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

function clearHeader() {
  headerFile.value = null;
  headerPreview.value = null;
  removedHeader.value = false;
}
async function pickHeader(picked: File | undefined) {
  const file = await brandImage(picked);
  if (!file) return;
  headerFile.value = file;
  headerPreview.value = URL.createObjectURL(file);
  removedHeader.value = false;
}
function removeHeader() {
  clearHeader();
  removedHeader.value = true;
  if (headerInput.value) headerInput.value.value = "";
}

const triggerFooterUpload = () => {
  footerInput.value?.click();
};

const handleFooterChange = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = await brandImage(input.files?.[0]);
  if (file) {
    footerFile.value = file;
    footerPreview.value = URL.createObjectURL(file);
    removedFooter.value = false;
  }
};

const handleFooterDrop = async (event: DragEvent) => {
  const file = await brandImage(event.dataTransfer?.files?.[0]);
  if (file) {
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

// ---- The closing callout ----
function clearCalloutPhoto() {
  calloutFile.value = null;
  calloutPreview.value = null;
  removedCallout.value = false;
}
const handleCalloutChange = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = await brandImage(input.files?.[0]);
  if (!file) return;
  calloutFile.value = file;
  calloutPreview.value = URL.createObjectURL(file);
  removedCallout.value = false;
};
const removeCalloutPhoto = () => {
  clearCalloutPhoto();
  removedCallout.value = true;
  if (calloutInput.value) calloutInput.value.value = "";
};
const ownCalloutPhoto = computed(() => calloutPreview.value || (!removedCallout.value && getFileId(props.settings?.email_callout_image)) || null);
const boardGetsReplies = computed(() => !!props.organization.email?.trim());
/** The member page links the email draws in the callout: the parts of the app this community has on. */
const calloutLinks = computed(() => emailQuickLinks(props.organization, "https://email").map((l) => ({ label: l.label, icon: new URL(l.iconUrlOnDark).pathname })));
const calloutNote = computed(() =>
  boardGetsReplies.value
    ? "Replies go to your community's email address."
    : "Your community has no email address saved, so replies don't reach the board. Don't ask for one here until you add it.",
);
/** The callout as the email draws it: the new photo (darkened here as Directus will), the saved one, the public page's, or the colour. */
const calloutLook = computed(() => {
  const hero = props.organization.hero && typeof props.organization.hero === "object" ? props.organization.hero.background_image : null;
  const url = calloutPreview.value
    ? `linear-gradient(rgb(0 0 0 / 0.55), rgb(0 0 0 / 0.55)), url("${calloutPreview.value}")`
    : ((u) => (u ? `url("${u}")` : "none"))(calloutPhotoUrl(config.public.directus.url, (removedCallout.value ? null : getFileId(props.settings?.email_callout_image)) ?? getFileId(hero)));
  return { backgroundColor: calloutColor(props.settings?.colors?.[0]?.primary), backgroundImage: url };
});

// Save changes
const saveChanges = async () => {
  if (preparingImage.value) return;
  const social = socialLinksToStore(form.value.social);
  wrongSocial.value = social.wrong;
  if (social.wrong.length) return;
  await saving.run(async () => {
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

      let calloutImageId = removedCallout.value ? null : getFileId(props.settings?.email_callout_image);
      if (calloutFile.value) {
        const uploadedCallout = await uploadFile(calloutFile.value, {
          title: `${props.organization.name} Email Callout Photo`,
          folder: folderId || undefined,
        });
        calloutImageId = (uploadedCallout as any)?.id || null;
      }

      let headerImageId = removedHeader.value ? null : getFileId(props.settings?.header_image);
      if (headerFile.value) {
        const uploadedHeader = await uploadFile(headerFile.value, {
          title: `${props.organization.name} Header Image`,
          folder: folderId || undefined,
        });
        headerImageId = (uploadedHeader as any)?.id || null;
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
        header_image: headerImageId,
        header_text: form.value.headerText || null,
        homepage_url: form.value.homepageUrl || null,
        email_footer_text: form.value.emailFooterText.trim() || null,
        email_layout: form.value.emailLayout === "classic" ? "classic" : null,
        social_links: social.links as Record<string, string> | null,
        email_callout: calloutToStore(form.value.callout),
        email_callout_image: calloutImageId,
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
      clearCalloutPhoto();
      clearHeader();
      paletteDirty.value = false;
      paletteCleared.value = false;

      emit("updated", updatedSettings);
      sheet.value = null;
      refreshPreviewDebounced();
    } catch (error: any) {
      console.error("Failed to save branding:", error);
      toast.error(failureReason(error, "Failed to save branding settings"));
    }
  });
};
</script>

<style scoped>
/* The closing callout as the email draws it: white words on a darkened photo or the community's colour. */
.branding__callout {
  display: grid;
  gap: 0.75rem;
  padding: 2rem 1.25rem;
  background-position: center;
  background-size: cover;
  color: #fff; /* allow-css-color: the email's own white words over its photo, the same in light and dark */
  text-align: center;
  overflow-wrap: anywhere;
}
.branding__swatch {
  width: 0.875rem;
  height: 0.875rem;
  border-radius: 9999px;
  box-shadow: inset 0 0 0 0.5px var(--theme-border-primary);
}
</style>
