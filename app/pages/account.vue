<template>
  <PageContainer class="space-y-6 [&>*]:max-w-4xl">
    <!-- allow-page-eyebrow: the account page sits outside any community -->
    <AppPageHeader
      eyebrow="Your account"
      title="My Profile"
      description="Manage your account information and preferences"
    />

    <AppTabLine v-model="activeTab" :items="tabItems" label="Account sections" />

    <!-- ONE surface for the page (docs/ux-standards.md: a settings tab is one
         surface). Each group is a flat `.form-section` — a heading and a hairline
         from the group above — never a card of its own. -->
    <AppCard>
      <CardContent>
        <AppTabPanels :value="activeTab" :items="tabItems">
          <!-- Profile Tab -->
          <div v-if="activeTab === 'profile'">
            <section class="form-section">
              <h3 class="form-section__title type-card">Profile Picture</h3>
              <p class="form-section__hint">Upload a profile picture to personalize your account</p>
              <div class="flex items-center gap-6">
                <!-- Avatar Preview -->
                <div class="relative">
                  <Avatar class="h-24 w-24">
                    <AvatarImage
                      v-if="avatarUrl"
                      :src="avatarUrl"
                      :alt="user?.firstName + ' ' + user?.lastName"
                    />
                    <AvatarFallback class="text-2xl">
                      {{ user?.firstName?.[0] }}{{ user?.lastName?.[0] }}
                    </AvatarFallback>
                  </Avatar>
                  <AppButton
                    v-if="avatarUrl && !isUploadingAvatar"
                    variant="destructive"
                    size="icon"
                    class="absolute -top-1 -right-1 size-6"
                    title="Remove avatar"
                    aria-label="Remove avatar"
                    @click="removeAvatar"
                  >
                    <Icon name="lucide:x" class="h-3 w-3" />
                  </AppButton>
                </div>

                <!-- Upload Controls -->
                <div class="flex-1">
                  <input
                    ref="avatarInput"
                    type="file"
                    accept="image/*"
                    class="hidden"
                    @change="handleAvatarUpload"
                  />
                  <AppButton
                    @click="avatarInput?.click()"
                    :disabled="isUploadingAvatar"
                    variant="outline"
                  >
                    <Icon
                      v-if="isUploadingAvatar"
                      name="lucide:loader-2"
                      class="mr-2 h-4 w-4 animate-spin"
                    />
                    <Icon v-else name="lucide:upload" class="mr-2 h-4 w-4" />
                    {{ isUploadingAvatar ? "Uploading..." : "Upload Photo" }}
                  </AppButton>
                  <p class="text-xs text-muted-foreground mt-2">
                    JPG, PNG or GIF. Max 5MB.
                  </p>
                </div>
              </div>
            </section>

            <section class="form-section">
              <h3 class="form-section__title type-card">Personal Information</h3>
              <p class="form-section__hint">Update your personal details and contact information</p>
              <form @submit.prevent="updateProfile" class="space-y-4">
                <div class="grid grid-cols-2 gap-4">
                  <!-- First Name -->
                  <div class="space-y-2">
                    <Label for="firstName">First Name</Label>
                    <AppInput
                      id="firstName"
                      v-model="profileForm.first_name"
                      :disabled="isUpdating"
                    />
                  </div>

                  <!-- Last Name -->
                  <div class="space-y-2">
                    <Label for="lastName">Last Name</Label>
                    <AppInput
                      id="lastName"
                      v-model="profileForm.last_name"
                      :disabled="isUpdating"
                    />
                  </div>
                </div>

                <!-- Email (Read-only) -->
                <div class="space-y-2">
                  <Label for="email">Email</Label>
                  <AppInput
                    id="email"
                    :modelValue="user?.email"
                    type="email"
                    disabled
                    class="bg-muted"
                  />
                  <p class="text-xs text-muted-foreground">
                    Primary email cannot be changed
                  </p>
                </div>

                <!-- Success/Error Messages -->
                <Alert v-if="updateSuccess" :variant="successVariant">
                  <Icon name="lucide:check-circle" class="h-4 w-4" />
                  <div class="ml-2">Profile updated successfully!</div>
                </Alert>

                <Alert v-if="updateError" variant="destructive">
                  <Icon name="lucide:alert-circle" class="h-4 w-4" />
                  <div class="ml-2">{{ updateError }}</div>
                </Alert>

                <!-- Submit Button -->
                <div class="flex justify-end">
                  <AppButton type="submit" :disabled="isUpdating">
                    <Icon
                      v-if="isUpdating"
                      name="lucide:loader-2"
                      class="mr-2 h-4 w-4 animate-spin"
                    />
                    {{ isUpdating ? "Saving..." : "Save Changes" }}
                  </AppButton>
                </div>
              </form>
            </section>
          </div>

          <!-- Security Tab -->
          <div v-else-if="activeTab === 'security'">
            <!-- Password Reset Request -->
            <section class="form-section">
              <h3 class="form-section__title type-card">Reset Password</h3>
              <p class="form-section__hint">Request a password reset link to be sent to your email</p>
              <p class="text-sm text-muted-foreground">
                Click the button below to receive a password reset link at
                <strong>{{ user?.email }}</strong>
              </p>

              <Alert v-if="resetRequestSuccess" :variant="successVariant">
                <Icon name="lucide:check-circle" class="h-4 w-4" />
                <div class="ml-2">
                  Password reset link sent! Check your email.
                </div>
              </Alert>

              <Alert v-if="resetRequestError" variant="destructive">
                <Icon name="lucide:alert-circle" class="h-4 w-4" />
                <div class="ml-2">{{ resetRequestError }}</div>
              </Alert>

              <AppButton
                @click="requestPasswordReset"
                :disabled="isRequestingReset"
                variant="outline"
              >
                <Icon
                  v-if="isRequestingReset"
                  name="lucide:loader-2"
                  class="mr-2 h-4 w-4 animate-spin"
                />
                <Icon v-else name="lucide:mail" class="mr-2 h-4 w-4" />
                {{ isRequestingReset ? "Sending..." : "Send Reset Link" }}
              </AppButton>
            </section>

            <!-- Connected Accounts — rows divided by hairlines, not a box each. -->
            <section class="form-section">
              <h3 class="form-section__title type-card">Connected Accounts</h3>
              <p class="form-section__hint">Manage your OAuth connections</p>
              <ul class="divide-y divide-[var(--theme-border-light)]">
                <li class="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div class="flex items-center gap-3">
                    <Icon name="lucide:github" class="h-5 w-5" />
                    <div>
                      <p class="font-medium">GitHub</p>
                      <p class="text-sm text-muted-foreground">Not connected</p>
                    </div>
                  </div>
                  <AppButton
                    variant="outline"
                    size="sm"
                    @click="connectOAuth('github')"
                  >
                    Connect
                  </AppButton>
                </li>

                <li class="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div class="flex items-center gap-3">
                    <Icon name="lucide:mail" class="h-5 w-5" />
                    <div>
                      <p class="font-medium">Google</p>
                      <p class="text-sm text-muted-foreground">Not connected</p>
                    </div>
                  </div>
                  <AppButton
                    variant="outline"
                    size="sm"
                    @click="connectOAuth('google')"
                  >
                    Connect
                  </AppButton>
                </li>
              </ul>
            </section>
          </div>

          <!-- Preferences Tab -->
          <div v-else>
            <section class="form-section">
              <h3 class="form-section__title type-card">Notifications</h3>
              <p class="form-section__hint">Manage how you receive notifications</p>
              <!-- Master email switch -->
              <div class="flex items-center justify-between gap-3">
                <div>
                  <p class="font-medium">Email notifications</p>
                  <p class="text-sm text-muted-foreground">
                    Master switch — turn off to stop all notification emails.
                  </p>
                </div>
                <AppSwitch v-model="emailMaster" aria-label="Email notifications" />
              </div>

              <!-- Per-category matrix -->
              <div class="overflow-hidden rounded-lg border">
                <div class="grid grid-cols-[1fr_4rem_4rem] items-center gap-x-2 border-b bg-muted/40 px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <span>Category</span>
                  <span class="text-center">In-app</span>
                  <span class="text-center">Email</span>
                </div>
                <div
                  v-for="cat in notifCategories"
                  :key="cat.key"
                  class="grid grid-cols-[1fr_4rem_4rem] items-center gap-x-2 border-b px-4 py-2.5 last:border-b-0 pointer-coarse:py-3"
                >
                  <span class="text-sm">{{ cat.label }}</span>
                  <span class="flex justify-center">
                    <AppSwitch
                      :model-value="catBell(cat.key)"
                      :aria-label="`${cat.label} in-app`"
                      @update:model-value="(v: boolean) => setCatBell(cat.key, v)"
                    />
                  </span>
                  <span class="flex justify-center">
                    <AppSwitch
                      :model-value="catEmail(cat.key)"
                      :disabled="!emailMaster"
                      :aria-label="`${cat.label} email`"
                      @update:model-value="(v: boolean) => setCatEmail(cat.key, v)"
                    />
                  </span>
                </div>
              </div>

              <p class="text-xs text-muted-foreground">
                "In-app" covers the notification bell and, if you turn them on below, push
                notifications on your devices.
              </p>

              <div class="flex justify-end">
                <AppButton :disabled="isUpdating" @click="updatePreferences">Save preferences</AppButton>
              </div>
            </section>

            <!-- Push notifications -->
            <section
              v-if="push.serverEnabled.value || push.unsupportedReason.value === 'ios-install'"
              class="form-section"
            >
              <h3 class="form-section__title type-card">Push notifications</h3>
              <p class="form-section__hint">Get notified on this device even when HOA Connect isn't open.</p>
              <!-- Ready to turn on / already on -->
              <template v-if="push.supported.value">
                <label class="flex items-center justify-between gap-3">
                  <div>
                    <p class="font-medium">Notifications on this device</p>
                    <p class="text-sm text-muted-foreground">
                      {{
                        push.subscribed.value
                          ? "This device will receive push notifications."
                          : "Turn on to receive notifications on this device."
                      }}
                    </p>
                  </div>
                  <AppButton
                    size="sm"
                    :variant="push.subscribed.value ? 'outline' : 'default'"
                    :disabled="push.busy.value"
                    @click="togglePush"
                  >
                    {{ push.subscribed.value ? "Turn off" : "Turn on" }}
                  </AppButton>
                </label>

                <!-- A flat warning line (tinted glyph, quiet text), not a box. -->
                <p
                  v-if="push.permission.value === 'denied'"
                  class="flex items-start gap-2 text-sm t-text-secondary"
                >
                  <Icon name="lucide:alert-triangle" class="h-4 w-4 shrink-0 mt-0.5 text-warning" />
                  <span>
                    Your browser is blocking notifications for this site. Allow them in your
                    browser's site settings, then try again.
                  </span>
                </p>

                <div v-if="push.subscribed.value" class="flex items-center gap-3">
                  <AppButton size="sm" variant="outline" :disabled="push.busy.value" @click="testPush">
                    Send a test notification
                  </AppButton>
                  <span v-if="pushTestMessage" class="text-sm text-muted-foreground">
                    {{ pushTestMessage }}
                  </span>
                </div>
              </template>

              <!-- iOS: supported, but only once the app is on the Home Screen -->
              <div
                v-else-if="push.unsupportedReason.value === 'ios-install'"
                class="space-y-2 text-sm text-muted-foreground"
              >
                <p class="font-medium text-foreground">Add HOA Connect to your Home Screen first</p>
                <p>
                  On iPhone and iPad, notifications work once the app is installed. In Safari, tap
                  the Share button, choose <strong>Add to Home Screen</strong>, then open HOA
                  Connect from your Home Screen and come back here.
                </p>
              </div>

              <p v-else-if="push.unsupportedReason.value === 'ios-old'" class="text-sm text-muted-foreground">
                Notifications need iOS 16.4 or later. Update your device to turn them on.
              </p>

              <p v-else class="text-sm text-muted-foreground">
                This browser doesn't support push notifications. You'll still get everything in
                your notification bell and by email.
              </p>
            </section>

            <!-- Email digest -->
            <section class="form-section">
              <h3 class="form-section__title type-card">Email digest</h3>
              <p class="form-section__hint">A periodic summary of what's new in your community.</p>
              <div class="flex items-center justify-between gap-3">
                <div>
                  <p class="font-medium">Send me a digest</p>
                  <p class="text-sm text-muted-foreground">A daily or weekly roundup email.</p>
                </div>
                <AppSwitch v-model="digestEnabled" aria-label="Send me a digest" />
              </div>

              <div v-if="digestEnabled" class="space-y-4">
                <div class="grid gap-4 sm:grid-cols-2">
                  <div class="space-y-2">
                    <Label>Frequency</Label>
                    <select v-model="digestCadence" class="w-full rounded-md border bg-background px-3 py-2">
                      <option value="daily">Every day</option>
                      <option value="weekdays">Weekdays only</option>
                      <option value="weekly">Weekly (Mondays)</option>
                      <option value="off">Off</option>
                    </select>
                  </div>
                  <div class="space-y-2">
                    <Label>Time</Label>
                    <select v-model.number="digestHour" class="w-full rounded-md border bg-background px-3 py-2">
                      <option v-for="h in 24" :key="h - 1" :value="h - 1">{{ formatHour(h - 1) }}</option>
                    </select>
                  </div>
                </div>
                <div class="space-y-2">
                  <Label>Include</Label>
                  <div class="grid gap-2 sm:grid-cols-2">
                    <label v-for="s in digestSectionDefs" :key="s.key" class="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        class="h-4 w-4 rounded t-border"
                        :checked="hasSection(s.key)"
                        @change="toggleSection(s.key, ($event.target as HTMLInputElement).checked)"
                      />
                      {{ s.label }}
                    </label>
                  </div>
                </div>
              </div>

              <div class="flex justify-end">
                <AppButton :disabled="isUpdating" @click="updatePreferences">Save preferences</AppButton>
              </div>
            </section>

            <section class="form-section">
              <h3 class="form-section__title type-card">Appearance</h3>
              <p class="form-section__hint">Light, dark or auto, your tint, language and time zone</p>
              <!-- The public style (Classic / Modern / Luxury) is the community's
                   choice, made in the landing builder. -->
              <AppAppearanceSettings />

              <Separator />

              <div class="space-y-2">
                <Label>Language</Label>
                <select
                  v-model="preferencesForm.locale"
                  class="w-full px-3 py-2 border rounded-md bg-background"
                >
                  <option value="en">English</option>
                  <option value="es">Spanish</option>
                  <option value="fr">French</option>
                  <option value="de">German</option>
                </select>
              </div>

              <div class="space-y-2">
                <Label>Timezone</Label>
                <select
                  v-model="preferencesForm.timezone"
                  class="w-full px-3 py-2 border rounded-md bg-background"
                >
                  <option value="America/New_York">Eastern Time</option>
                  <option value="America/Chicago">Central Time</option>
                  <option value="America/Denver">Mountain Time</option>
                  <option value="America/Los_Angeles">Pacific Time</option>
                  <option value="Europe/London">London</option>
                  <option value="Europe/Paris">Paris</option>
                  <option value="Asia/Tokyo">Tokyo</option>
                </select>
              </div>

              <div class="flex justify-end">
                <AppButton @click="updatePreferences" :disabled="isUpdating">
                  Save Preferences
                </AppButton>
              </div>
            </section>
          </div>
        </AppTabPanels>

        <!-- About — outside the tabs on purpose. Which build you are running is not
             a preference, and iOS puts About at the bottom of Settings for the same
             reason: it is the answer to "what am I looking at", not a setting. It
             is the last group of the same surface, under every tab. -->
        <section class="form-section mt-6 border-t border-[var(--theme-border-light)] pt-5">
          <h3 class="form-section__title type-card">About</h3>
          <p class="form-section__hint">Which build of HOA Connect you're running.</p>
          <div class="flex items-center justify-between gap-3">
            <div>
              <p class="font-medium">Version</p>
              <p class="text-sm text-muted-foreground">
                The third number counts commits, so it moves with every deploy.
              </p>
            </div>
            <!-- Tabular figures so the number doesn't jitter between builds. -->
            <span class="font-mono text-sm tabular-nums text-muted-foreground">{{ appVersion }}</span>
          </div>

          <template v-if="releaseNote">
            <Separator />
            <div class="flex items-center justify-between gap-3">
              <div>
                <p class="font-medium">What's new</p>
                <p class="text-sm text-muted-foreground">{{ releaseNote.title }}</p>
              </div>
              <AppButton size="sm" variant="outline" @click="openWhatsNew()">View</AppButton>
            </div>
          </template>
        </section>
      </CardContent>
    </AppCard>
  </PageContainer>
</template>

<script setup lang="ts">
import { assetImageUrl } from "#core/shared/asset-url";
import { toast } from "vue-sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";

// A logged-in user's personal settings page is a WORKSPACE surface, so it wears
// `theme-app` like every other settings screen. It used to fall through to the
// public layout, which had a visible consequence: the Appearance group below
// hosts the light/dark toggle, and on a public theme the tokens are pinned light
// — so clicking "Dark Mode" flipped the label, saved the preference and added
// the `dark` class while the page in front of you did not change colour at all
// (measured: rgb(249,250,251) before and after). The control only appeared to
// work once you navigated somewhere else.
//
// `auth` middleware comes with it: the page reads `user.value` throughout and
// rendered an empty form for a signed-out visitor. Deliberately NOT
// `subscription` — someone whose subscription lapsed still needs to reach their
// own account.
definePageMeta({
  middleware: ["auth"],
  layout: "auth",
});

// About group — the running build, and the sheet describing this release line.
// `openWhatsNew` drives the single <AppWhatsNew> mounted in the layout rather
// than a second copy here, so the seen-marker stays consistent either way.
const { version: appVersion, releaseNote, openWhatsNew } = useAppVersion();

// Auth & user data
const { user, refreshUser } = useDirectusAuth();
const { updateProfile: updateUserProfile, requestPasswordReset: requestReset } =
  useDirectusUser();
const config = useRuntimeConfig();

// Tab management — the shared segmented control and its sliding panels.
const tabItems = [
  { value: "profile", label: "Profile" },
  { value: "security", label: "Security" },
  { value: "preferences", label: "Preferences" },
];
const activeTab = ref("profile");

// Loading states
const isUpdating = ref(false);
const isUploadingAvatar = ref(false);
const isRequestingReset = ref(false);
const updateSuccess = ref(false);
const updateError = ref<string | null>(null);
const resetRequestSuccess = ref(false);
const resetRequestError = ref<string | null>(null);

// Avatar state
const currentAvatarId = ref<string | null>(null);
const avatarInput = ref<HTMLInputElement | null>(null);

// Alert's cva typing only knows "default" | "destructive"; keep the existing
// runtime value ("success") while satisfying the prop type.
const successVariant = "success" as unknown as "default";

// Avatar URL computed
const avatarUrl = computed(() => {
  const avatarId = currentAvatarId.value || user.value?.avatar;
  if (avatarId) {
    return assetImageUrl(config.public.directus.url, avatarId, "avatarLarge");
  }
  return null;
});

// Profile form
const profileForm = ref({
  first_name: "",
  last_name: "",
});

// Preferences form
const preferencesForm = ref({
  newsletter_subscribed: false,
  locale: "en",
  timezone: "America/New_York",
});

// ── Unified notification preferences ─────────────────────────────────────────
import {
  NOTIFICATION_CATEGORIES,
  DIGEST_SECTIONS,
  type DigestCadence,
  type DigestSection,
} from "#core/shared/notifications/preferences";

const notifCategories = NOTIFICATION_CATEGORIES;
const digestSectionDefs = DIGEST_SECTIONS;

const emailMaster = ref(true);
const notifPrefs = ref<Record<string, any>>({});

// Per-category channel toggles (missing key = on).
const catEmail = (cat: string) => notifPrefs.value[cat] !== false;
const setCatEmail = (cat: string, v: boolean) => {
  notifPrefs.value = { ...notifPrefs.value, [cat]: v };
};
const catBell = (cat: string) => notifPrefs.value[`${cat}_bell`] !== false;
const setCatBell = (cat: string, v: boolean) => {
  notifPrefs.value = { ...notifPrefs.value, [`${cat}_bell`]: v };
};

// Web push. The composable owns capability/permission/subscription state; this
// page only drives it. Kept as one object (not destructured) so the template can
// read `.value` on each ref without a wall of local aliases.
const push = usePush();
const pushTestMessage = ref("");

const togglePush = async () => {
  pushTestMessage.value = "";
  if (push.subscribed.value) {
    await push.disable();
    return;
  }
  // Must run inside the click handler: browsers reject a permission prompt that
  // isn't tied to a user gesture, and Safari hard-denies for the session.
  const ok = await push.enable();
  if (!ok && push.permission.value !== "denied") {
    pushTestMessage.value = "Couldn't turn on notifications. Try again.";
  }
};

const testPush = async () => {
  pushTestMessage.value = "Sending…";
  try {
    const sent = await push.sendTest();
    pushTestMessage.value = sent
      ? "Sent — check your notifications."
      : "Nothing to send to. Try turning notifications off and on again.";
  } catch {
    pushTestMessage.value = "Couldn't send a test notification.";
  }
};

// Digest fields (writable computeds over the same blob).
const digestEnabled = computed({
  get: () => notifPrefs.value.digest_enabled === true,
  set: (v: boolean) => (notifPrefs.value = { ...notifPrefs.value, digest_enabled: v }),
});
const digestCadence = computed<DigestCadence>({
  get: () => (notifPrefs.value.digest_cadence as DigestCadence) || "weekly",
  set: (v: DigestCadence) => (notifPrefs.value = { ...notifPrefs.value, digest_cadence: v }),
});
const digestHour = computed<number>({
  get: () => (typeof notifPrefs.value.digest_hour === "number" ? notifPrefs.value.digest_hour : 8),
  set: (v: number) => (notifPrefs.value = { ...notifPrefs.value, digest_hour: v }),
});
const hasSection = (key: DigestSection) => {
  const s = notifPrefs.value.digest_sections;
  // Default: all sections included until the user narrows the list.
  return Array.isArray(s) ? s.includes(key) : true;
};
const toggleSection = (key: DigestSection, on: boolean) => {
  const cur: DigestSection[] = Array.isArray(notifPrefs.value.digest_sections)
    ? notifPrefs.value.digest_sections
    : DIGEST_SECTIONS.map((s) => s.key);
  const next = on ? [...new Set([...cur, key])] : cur.filter((k) => k !== key);
  notifPrefs.value = { ...notifPrefs.value, digest_sections: next };
};

const formatHour = (h: number) => {
  const period = h < 12 ? "AM" : "PM";
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr}:00 ${period}`;
};

const loadNotificationPreferences = async () => {
  try {
    const r = await $fetch<{
      email_enabled: boolean;
      notification_preferences: Record<string, any>;
    }>("/api/user/notification-preferences");
    emailMaster.value = r.email_enabled !== false;
    notifPrefs.value = r.notification_preferences || {};
  } catch {
    /* keep defaults */
  }
};
onMounted(loadNotificationPreferences);

// Load profile data
onMounted(async () => {
  if (user.value) {
    profileForm.value = {
      first_name: user.value?.firstName || "",
      last_name: user.value?.lastName || "",
    };
    currentAvatarId.value = user.value?.avatar || null;
  }
});

// Handle avatar upload
const handleAvatarUpload = async (event: Event) => {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];

  if (!file) return;

  // Validate file size (5MB max)
  if (file.size > 5 * 1024 * 1024) {
    toast.error("File size must be less than 5MB");
    return;
  }

  // Validate file type
  if (!file.type.startsWith("image/")) {
    toast.error("Please upload an image file");
    return;
  }

  isUploadingAvatar.value = true;

  try {
    // Create form data for upload
    const formData = new FormData();
    formData.append("file", file);
    formData.append("title", `Avatar - ${user.value?.firstName} ${user.value?.lastName}`);

    // Upload file to Directus
    const uploadResult = await $fetch("/api/directus/files/upload", {
      method: "POST",
      body: formData,
    });

    if (uploadResult?.id) {
      // Update user profile with new avatar
      await updateUserProfile({ avatar: uploadResult.id });

      // Update local state
      currentAvatarId.value = uploadResult.id;

      // Refresh user session
      await refreshUser();

      toast.success("Profile picture updated!");
    }
  } catch (error: any) {
    console.error("Avatar upload error:", error);
    toast.error(error?.message || "Failed to upload avatar");
  } finally {
    isUploadingAvatar.value = false;
    // Reset file input
    target.value = "";
  }
};

// Remove avatar
const removeAvatar = async () => {
  isUploadingAvatar.value = true;

  try {
    await updateUserProfile({ avatar: null });
    currentAvatarId.value = null;
    await refreshUser();
    toast.success("Profile picture removed");
  } catch (error: any) {
    toast.error(error?.message || "Failed to remove avatar");
  } finally {
    isUploadingAvatar.value = false;
  }
};

// Update profile
const updateProfile = async () => {
  isUpdating.value = true;
  updateError.value = null;
  updateSuccess.value = false;

  try {
    await updateUserProfile({
      first_name: profileForm.value.first_name,
      last_name: profileForm.value.last_name,
    });

    await refreshUser();
    updateSuccess.value = true;
    toast.success("Profile updated successfully!");
  } catch (error: any) {
    updateError.value = error?.message || "Failed to update profile";
    toast.error(updateError.value || "Failed to update profile");
  } finally {
    isUpdating.value = false;
  }
};

// Request password reset
const requestPasswordReset = async () => {
  if (!user.value?.email) return;

  isRequestingReset.value = true;
  resetRequestError.value = null;
  resetRequestSuccess.value = false;

  try {
    await requestReset(user.value.email);
    resetRequestSuccess.value = true;
    toast.success("Password reset link sent to your email!");
  } catch (error: any) {
    resetRequestError.value = error?.message || "Failed to send reset link";
    toast.error(resetRequestError.value || "Failed to send reset link");
  } finally {
    isRequestingReset.value = false;
  }
};

// Update preferences — persists the unified notification prefs (master email
// switch + per-category toggles + digest settings).
const updatePreferences = async () => {
  isUpdating.value = true;
  try {
    await $fetch("/api/user/notification-preferences", {
      method: "PATCH",
      body: {
        email_enabled: emailMaster.value,
        notification_preferences: notifPrefs.value,
      },
    });
    toast.success("Notification preferences saved");
  } catch (error) {
    toast.error("Failed to update preferences");
  } finally {
    isUpdating.value = false;
  }
};

// OAuth connections
const connectOAuth = (provider: string) => {
  window.location.href = `/api/auth/${provider}`;
};
</script>
