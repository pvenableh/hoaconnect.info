<template>
  <PageContainer class="space-y-6 [&>*]:max-w-2xl">
    <!-- allow-page-eyebrow: the account page sits outside any community -->
    <AppPageHeader
      eyebrow="Your account"
      title="My Profile"
      description="Manage your account information and preferences"
    />

    <!-- The settings shape (plan-ux-rollout D5): grouped inset rows, as iOS
         Settings, each opening the sheet that changes it. The same page at the
         desk, wider; the sheets are centred dialogs there. -->

    <!-- You: photo, name, email -->
    <AppGroupedList as="ul" aria-label="You">
      <li>
        <!-- allow-raw-button: the identity row is the control, styled as a grouped row -->
        <button type="button" class="account-row account-row--button ios-press" data-testid="account-profile-open" @click="openProfile">
          <Avatar class="size-14 shrink-0">
            <AvatarImage v-if="avatarUrl" :src="avatarUrl" :alt="fullName" />
            <AvatarFallback class="type-card">{{ user?.firstName?.[0] }}{{ user?.lastName?.[0] }}</AvatarFallback>
          </Avatar>
          <span class="min-w-0 flex-1">
            <span class="type-card block truncate">{{ fullName || "Your name" }}</span>
            <span class="type-meta block truncate">{{ user?.email }}</span>
          </span>
          <Icon name="lucide:chevron-right" class="size-4 shrink-0 t-text-muted" />
        </button>
      </li>
    </AppGroupedList>

    <section class="space-y-2" aria-labelledby="account-security">
      <h2 id="account-security" class="type-meta px-4">Sign-in and security</h2>
      <AppGroupedList as="ul">
        <li><AppGroupedRow button icon="lucide:key-round" title="Password" meta="Send a reset link to your email" @click="openSheet('password')" /></li>
        <li><AppGroupedRow button icon="lucide:link" title="Connected accounts" meta="GitHub, Google" @click="openSheet('connections')" /></li>
      </AppGroupedList>
    </section>

    <section class="space-y-2" aria-labelledby="account-notifications">
      <h2 id="account-notifications" class="type-meta px-4">Notifications</h2>
      <AppGroupedList as="ul">
        <li>
          <AppGroupedRow button icon="lucide:bell" title="Notifications" :meta="emailMaster ? 'Email and in-app, by category' : 'Notification email off'" @click="openSheet('notifications')" />
        </li>
        <li v-if="push.serverEnabled.value || push.unsupportedReason.value === 'ios-install'">
          <AppGroupedRow button icon="lucide:smartphone" title="Push notifications" :meta="push.subscribed.value ? 'On for this device' : 'Off for this device'" @click="openSheet('push')" />
        </li>
        <li>
          <AppGroupedRow button icon="lucide:newspaper" title="Email digest" :meta="digestSummary" @click="openSheet('digest')" />
        </li>
      </AppGroupedList>
    </section>

    <section class="space-y-2" aria-labelledby="account-appearance">
      <h2 id="account-appearance" class="type-meta px-4">Appearance</h2>
      <AppGroupedList as="ul">
        <li><AppGroupedRow button icon="lucide:sun-moon" title="Appearance" meta="Light, dark or auto, and your tint" @click="openSheet('appearance')" /></li>
        <li><AppGroupedRow button icon="lucide:globe" :title="LOCALE_TITLE" :meta="localeSummary" data-testid="account-row-locale" @click="openLocale" /></li>
      </AppGroupedList>
    </section>

    <!-- Assistant: how it talks, what it remembers and what it has learned (for people who may use it). -->
    <AccountAssistantManner />
    <AccountAssistantMemory />
    <AccountAssistantLessons />

    <!-- About: which build you are running is not a preference, and iOS puts
         About at the bottom of Settings for the same reason. -->
    <section class="space-y-2" aria-labelledby="account-about">
      <h2 id="account-about" class="type-meta px-4">About</h2>
      <AppGroupedList as="dl">
        <!-- Tabular figures so the number doesn't jitter between builds. -->
        <AppGroupedField label="Version" :value="appVersion" mono />
      </AppGroupedList>
      <p class="type-meta px-4">The third number counts commits, so it moves with every deploy.</p>
      <AppGroupedList v-if="releaseNote" as="ul">
        <li><AppGroupedRow button icon="lucide:sparkles" title="What's new" :meta="releaseNote.title" @click="openWhatsNew()" /></li>
      </AppGroupedList>
    </section>

    <!-- Profile: photo and name -->
    <AppBottomSheet :open="sheet === 'profile'" title="Profile" description="Your photo and name on HOA Connect." size="sm" @update:open="closeSheet">
      <form id="account-profile-form" :ref="profileSaving.root" class="space-y-5" @submit.prevent="updateProfile">
        <div class="flex items-center gap-4" data-sheet-no-dirty>
          <div class="relative">
            <Avatar class="size-20">
              <AvatarImage v-if="avatarUrl" :src="avatarUrl" :alt="fullName" />
              <AvatarFallback class="type-section">{{ user?.firstName?.[0] }}{{ user?.lastName?.[0] }}</AvatarFallback>
            </Avatar>
          </div>
          <div class="min-w-0 flex-1 space-y-2">
            <input ref="avatarInput" type="file" accept="image/*" class="hidden" @change="handleAvatarUpload" />
            <div class="flex flex-wrap gap-2">
              <AppButton type="button" variant="outline" size="sm" :saving="profileSaving.is('photo')" :saving-label="preparingAvatar ? PREPARING_PHOTO : 'Uploading…'" @click="avatarInput?.click()">
                <Icon name="lucide:upload" class="size-4" />
                Upload Photo
              </AppButton>
              <AppButton v-if="avatarUrl" type="button" variant="ghost" size="sm" class="text-destructive" :saving="profileSaving.is('remove-photo')" saving-label="Removing…" @click="removeAvatar">
                Remove
              </AppButton>
            </div>
            <p class="type-meta">JPG, PNG or GIF. A larger photo is made smaller to fit 4 MB.</p>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1.5">
            <Label for="firstName">First Name</Label>
            <AppInput id="firstName" v-model="profileForm.first_name" autocomplete="given-name" />
          </div>
          <div class="space-y-1.5">
            <Label for="lastName">Last Name</Label>
            <AppInput id="lastName" v-model="profileForm.last_name" autocomplete="family-name" />
          </div>
        </div>
        <div class="space-y-1.5">
          <Label for="email">Email</Label>
          <AppInput id="email" :model-value="user?.email" type="email" disabled />
          <p class="type-meta">Primary email cannot be changed</p>
        </div>
        <Alert v-if="updateError" variant="destructive">
          <Icon name="lucide:alert-circle" class="h-4 w-4" />
          <div class="ml-2">{{ updateError }}</div>
        </Alert>
      </form>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="sheet = null">Cancel</AppButton>
        <AppButton type="submit" form="account-profile-form" :saving="profileSaving.is()">Save Changes</AppButton>
      </template>
    </AppBottomSheet>

    <!-- Password -->
    <AppBottomSheet :open="sheet === 'password'" title="Reset Password" size="sm" :confirm-discard="false" close-button @update:open="closeSheet">
      <div :ref="passwordSaving.root" class="space-y-3">
        <p class="text-sm t-text-secondary">
          We'll send a password reset link to <strong>{{ user?.email }}</strong>.
        </p>
        <p v-if="resetRequestSuccess" class="flex items-center gap-2 text-sm t-text" role="status">
          <Icon name="lucide:check-circle" class="size-4 text-success" /> Password reset link sent! Check your email.
        </p>
        <Alert v-if="resetRequestError" variant="destructive">
          <Icon name="lucide:alert-circle" class="h-4 w-4" />
          <div class="ml-2">{{ resetRequestError }}</div>
        </Alert>
      </div>
      <template #footer>
        <AppButton type="button" :saving="passwordSaving.is()" saving-label="Sending…" @click="requestPasswordReset">
          <Icon name="lucide:mail" class="size-4" />
          Send Reset Link
        </AppButton>
      </template>
    </AppBottomSheet>

    <!-- Connected accounts -->
    <AppBottomSheet :open="sheet === 'connections'" title="Connected Accounts" description="Manage your OAuth connections" size="sm" :confirm-discard="false" close-button @update:open="closeSheet">
      <AppGroupedList as="ul">
        <li v-for="p in oauthProviders" :key="p.id" class="account-row">
          <Icon :name="p.icon" class="size-5 shrink-0" />
          <span class="min-w-0 flex-1">
            <span class="type-card block">{{ p.label }}</span>
            <span class="type-meta block">Not connected</span>
          </span>
          <AppButton variant="outline" size="sm" @click="connectOAuth(p.id)">Connect</AppButton>
        </li>
      </AppGroupedList>
    </AppBottomSheet>

    <!-- Notifications: master switch and the per-category matrix -->
    <AppBottomSheet :open="sheet === 'notifications'" title="Notifications" description="Manage how you receive notifications" size="md" @update:open="closeSheet">
      <div :ref="notificationsSaving.root" class="space-y-4">
        <div class="flex items-center justify-between gap-3">
          <div>
            <p class="font-medium">Email notifications</p>
            <p class="type-meta">Master switch — turn off to stop all notification emails.</p>
          </div>
          <AppSwitch v-model="emailMaster" aria-label="Email notifications" />
        </div>
        <AppGroupedList as="div" role="table" aria-label="Notification categories">
          <div role="row" class="account-matrix account-matrix__head type-micro t-text-muted">
            <span role="columnheader">Category</span>
            <span role="columnheader" class="text-center">In-app</span>
            <span role="columnheader" class="text-center">Email</span>
          </div>
          <div v-for="cat in notifCategories" :key="cat.key" role="row" class="account-matrix">
            <span role="cell" class="text-sm">{{ cat.label }}</span>
            <span role="cell" class="flex justify-center">
              <AppSwitch :model-value="catBell(cat.key)" :aria-label="`${cat.label} in-app`" @update:model-value="(v: boolean) => setCatBell(cat.key, v)" />
            </span>
            <span role="cell" class="flex justify-center">
              <AppSwitch :model-value="catEmail(cat.key)" :disabled="!emailMaster" :aria-label="`${cat.label} email`" @update:model-value="(v: boolean) => setCatEmail(cat.key, v)" />
            </span>
          </div>
        </AppGroupedList>
        <p class="type-meta">
          "In-app" covers the notification bell and, if you turn them on, push notifications on your devices.
        </p>
      </div>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="sheet = null">Cancel</AppButton>
        <AppButton type="button" :saving="notificationsSaving.is()" @click="savePreferences(notificationsSaving)">Save preferences</AppButton>
      </template>
    </AppBottomSheet>

    <!-- Push notifications on this device -->
    <AppBottomSheet :open="sheet === 'push'" title="Push notifications" description="Get notified on this device even when HOA Connect isn't open." size="sm" :confirm-discard="false" close-button @update:open="closeSheet">
      <div class="space-y-4">
        <template v-if="push.supported.value">
          <div class="flex items-center justify-between gap-3">
            <div>
              <p class="font-medium">Notifications on this device</p>
              <p class="type-meta">
                {{ push.subscribed.value ? "This device will receive push notifications." : "Turn on to receive notifications on this device." }}
              </p>
            </div>
            <AppButton size="sm" :variant="push.subscribed.value ? 'outline' : 'default'" :disabled="push.busy.value" @click="togglePush">
              {{ push.subscribed.value ? "Turn off" : "Turn on" }}
            </AppButton>
          </div>
          <!-- A flat warning line (tinted glyph, quiet text), not a box. -->
          <p v-if="push.permission.value === 'denied'" class="flex items-start gap-2 text-sm t-text-secondary">
            <Icon name="lucide:alert-triangle" class="h-4 w-4 shrink-0 mt-0.5 text-warning" />
            <span>Your browser is blocking notifications for this site. Allow them in your browser's site settings, then try again.</span>
          </p>
          <div v-if="push.subscribed.value" class="flex flex-wrap items-center gap-3">
            <AppButton size="sm" variant="outline" :saving="pushSaving.is()" saving-label="Sending…" :disabled="push.busy.value" @click="testPush">Send a test notification</AppButton>
            <span v-if="pushTestMessage" class="type-meta">{{ pushTestMessage }}</span>
          </div>
        </template>
        <div v-else-if="push.unsupportedReason.value === 'ios-install'" class="space-y-2 text-sm t-text-secondary">
          <p class="font-medium t-text">Add HOA Connect to your Home Screen first</p>
          <p>
            On iPhone and iPad, notifications work once the app is installed. In Safari, tap the Share button, choose
            <strong>Add to Home Screen</strong>, then open HOA Connect from your Home Screen and come back here.
          </p>
        </div>
        <p v-else-if="push.unsupportedReason.value === 'ios-old'" class="text-sm t-text-secondary">
          Notifications need iOS 16.4 or later. Update your device to turn them on.
        </p>
        <p v-else class="text-sm t-text-secondary">
          This browser doesn't support push notifications. You'll still get everything in your notification bell and by email.
        </p>
      </div>
    </AppBottomSheet>

    <!-- Email digest -->
    <AppBottomSheet :open="sheet === 'digest'" title="Email digest" description="A periodic summary of what's new in your community." size="sm" @update:open="closeSheet">
      <div :ref="digestSaving.root" class="space-y-4">
        <div class="flex items-center justify-between gap-3">
          <div>
            <p class="font-medium">Send me a digest</p>
            <p class="type-meta">A daily or weekly roundup email.</p>
          </div>
          <AppSwitch v-model="digestEnabled" aria-label="Send me a digest" />
        </div>
        <template v-if="digestEnabled">
          <div class="grid gap-3 grid-cols-2">
            <div class="space-y-1.5">
              <Label for="digest-cadence">Frequency</Label>
              <select id="digest-cadence" v-model="digestCadence" class="w-full rounded-md border bg-background px-3 py-2">
                <option value="daily">Every day</option>
                <option value="weekdays">Weekdays only</option>
                <option value="weekly">Weekly (Mondays)</option>
                <option value="off">Off</option>
              </select>
            </div>
            <div class="space-y-1.5">
              <Label for="digest-hour">Time</Label>
              <select id="digest-hour" v-model.number="digestHour" class="w-full rounded-md border bg-background px-3 py-2">
                <option v-for="h in 24" :key="h - 1" :value="h - 1">{{ formatHour(h - 1) }}</option>
              </select>
            </div>
          </div>
          <fieldset class="space-y-2">
            <legend class="text-sm font-medium mb-2">Include</legend>
            <div class="grid gap-2 sm:grid-cols-2">
              <label v-for="s in digestSectionDefs" :key="s.key" class="flex items-center gap-2 text-sm pointer-coarse:py-1">
                <input
                  type="checkbox"
                  class="h-4 w-4 rounded t-border"
                  :checked="hasSection(s.key)"
                  @change="toggleSection(s.key, ($event.target as HTMLInputElement).checked)"
                />
                {{ s.label }}
              </label>
            </div>
          </fieldset>
        </template>
      </div>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="sheet = null">Cancel</AppButton>
        <AppButton type="button" :saving="digestSaving.is()" @click="savePreferences(digestSaving)">Save preferences</AppButton>
      </template>
    </AppBottomSheet>

    <!-- Appearance: applies as you choose; the public style is the community's -->
    <AppBottomSheet :open="sheet === 'appearance'" title="Appearance" description="Light, dark or auto, and your tint." size="sm" :confirm-discard="false" close-button @update:open="closeSheet">
      <AppAppearanceSettings />
    </AppBottomSheet>

    <!-- Language and time zone -->
    <AppBottomSheet :open="sheet === 'locale'" :title="LOCALE_TITLE" size="sm" @update:open="closeSheet">
      <div :ref="localeSaving.root" class="space-y-4">
        <!-- Hidden until the app is translated (LANGUAGE_SETTING_SHOWN). -->
        <div v-if="LANGUAGE_SETTING_SHOWN" class="space-y-1.5">
          <Label for="account-locale">Language</Label>
          <select id="account-locale" v-model="preferencesForm.locale" class="w-full px-3 py-2 border rounded-md bg-background">
            <option v-for="l in LOCALES" :key="l.value" :value="l.value">{{ l.label }}</option>
          </select>
        </div>
        <div class="space-y-1.5">
          <Label for="account-timezone">Time zone</Label>
          <select id="account-timezone" v-model="preferencesForm.timezone" class="w-full px-3 py-2 border rounded-md bg-background">
            <option value="">{{ COMMUNITY_ZONE_LABEL }}</option>
            <option v-for="t in TIMEZONES" :key="t.value" :value="t.value">{{ t.label }}</option>
          </select>
          <p class="type-meta">Dates and times you see, and the meeting and vote times in your emails, are shown in this zone.</p>
        </div>
      </div>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="sheet = null">Cancel</AppButton>
        <AppButton type="button" :saving="localeSaving.is()" data-testid="account-locale-save" @click="saveLocale">Save</AppButton>
      </template>
    </AppBottomSheet>
  </PageContainer>
</template>

<style scoped>
/* AppGroupedRow's geometry, for the two rows it cannot draw (an avatar, a button at the end). */
.account-row {
  display: flex;
  align-items: center;
  gap: 1rem;
  width: 100%;
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
  color: inherit;
  text-align: left;
}
.account-row--button {
  background: none;
  border: 0;
  font: inherit;
  cursor: pointer;
}
.account-row--button:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: -2px;
}
.account-matrix {
  display: grid;
  grid-template-columns: 1fr 4rem 4rem;
  align-items: center;
  column-gap: 0.5rem;
  padding: 0.625rem calc(var(--card-inset) + 0.375rem);
}
.account-matrix__head {
  padding-block: 0.5rem;
}
</style>

<script setup lang="ts">
import { assetImageUrl } from "#core/shared/asset-url";
import { toast } from "vue-sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Label } from "@/components/ui/label";
import { Alert } from "@/components/ui/alert";
import { LANGUAGE_SETTING_SHOWN, USER_LANGUAGES, USER_TIME_ZONES, isUserLanguage } from "#core/shared/user-locale";
import { PHOTO_UPLOAD_MAX_BYTES, PREPARING_PHOTO, fitPhoto } from "#core/app/utils/photo-upload";
import type { AppPrefs } from "#core/shared/nav/app-prefs";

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

// The settings shape: one sheet open at a time, named by its row.
type SheetName = "profile" | "password" | "connections" | "notifications" | "push" | "digest" | "appearance" | "locale";
const sheet = ref<SheetName | null>(null);
const openSheet = (name: SheetName) => {
  resetRequestSuccess.value = false;
  resetRequestError.value = null;
  updateError.value = null;
  sheet.value = name;
};
// Cancel puts the switches back: what was flipped and not saved used to wait
// for the next Save of either sheet.
watch(sheet, () => {
  emailMaster.value = savedPrefs.master;
  notifPrefs.value = { ...savedPrefs.prefs };
});
const closeSheet = (open: boolean) => {
  if (!open) sheet.value = null;
};
const fullName = computed(() => [user.value?.firstName, user.value?.lastName].filter(Boolean).join(" "));
// The sheet starts from what is on file each time it opens.
const openProfile = () => {
  profileForm.value = { first_name: user.value?.firstName || "", last_name: user.value?.lastName || "" };
  openSheet("profile");
};
const oauthProviders = [
  { id: "github", label: "GitHub", icon: "lucide:github" },
  { id: "google", label: "Google", icon: "lucide:mail" },
];
const LOCALES = USER_LANGUAGES;
const TIMEZONES = USER_TIME_ZONES;
/** No zone of your own: dates follow your community's (the default). */
const COMMUNITY_ZONE_LABEL = "Your community's time zone";
const LOCALE_TITLE = LANGUAGE_SETTING_SHOWN ? "Language and time zone" : "Time zone";

// Loading states
const profileSaving = useSaving();
const passwordSaving = useSaving();
const notificationsSaving = useSaving();
const digestSaving = useSaving();
const pushSaving = useSaving();
const localeSaving = useSaving();
/** The photo being redrawn to fit the 4 MB upload cap (fitPhoto). */
const preparingAvatar = ref(false);
const updateSuccess = ref(false);
const updateError = ref<string | null>(null);
const resetRequestSuccess = ref(false);
const resetRequestError = ref<string | null>(null);

const localeSummary = computed(() =>
  [
    LANGUAGE_SETTING_SHOWN ? LOCALES.find((l) => l.value === savedLocale.value.locale)?.label : null,
    TIMEZONES.find((t) => t.value === savedLocale.value.timezone)?.label ?? (savedLocale.value.timezone || "Community time zone"),
  ]
    .filter(Boolean)
    .join(" · "),
);

// Avatar state
const currentAvatarId = ref<string | null>(null);
const avatarInput = ref<HTMLInputElement | null>(null);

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

// Language and time zone. The language is Directus's own directus_users.language,
// the zone is app_prefs.timeZone ("" = the community's); both load from the
// shared, per-person app-prefs read and save through /api/user/app-prefs
// (core/shared/user-locale.ts).
const account = useAccountAppPrefs();
const savedLocale = computed(() => ({
  locale: isUserLanguage(account.language.value) ? account.language.value : "en",
  timezone: account.prefs.value?.timeZone ?? "",
}));
const preferencesForm = ref({ locale: "en", timezone: "" });
// The sheet starts from what is on file each time it opens.
const openLocale = () => {
  preferencesForm.value = { ...savedLocale.value };
  openSheet("locale");
};
onMounted(() => account.load((user.value as { id?: string } | null)?.id ?? null));
// The account's answer can land after the page paints: show it unless the sheet is being edited.
watch(savedLocale, (v) => {
  if (sheet.value !== "locale") preferencesForm.value = { ...v };
}, { immediate: true });

const saveLocale = () =>
  localeSaving.run(async () => {
    try {
      const res = await $fetch<{ prefs?: AppPrefs; language?: string | null }>("/api/user/app-prefs", {
        method: "PATCH",
        // The language rides along only while it is offered; hidden, what is on file stays.
        body: {
          ...(LANGUAGE_SETTING_SHOWN ? { language: preferencesForm.value.locale } : {}),
          timeZone: preferencesForm.value.timezone || null,
        },
      });
      // The shared copy is what the rest of the app reads the zone from.
      if (res?.prefs) account.prefs.value = res.prefs;
      if (res && "language" in res) account.language.value = res.language ?? null;
      toast.success(LANGUAGE_SETTING_SHOWN ? "Language and time zone saved" : "Time zone saved");
      sheet.value = null;
    } catch {
      toast.error(LANGUAGE_SETTING_SHOWN ? "Failed to save language and time zone" : "Failed to save time zone");
    }
  });

// ── Unified notification preferences ─────────────────────────────────────────
import {
  NOTIFICATION_CATEGORIES,
  DIGEST_SECTIONS,
  type DigestCadence,
  type DigestSection,
} from "#core/shared/notifications/preferences";
import { failureReason } from "#core/shared/failure-reason";

const notifCategories = NOTIFICATION_CATEGORIES;
const digestSectionDefs = DIGEST_SECTIONS;

const emailMaster = ref(true);
const notifPrefs = ref<Record<string, any>>({});
/** What is on file, and whether it has been read yet. */
let savedPrefs: { master: boolean; prefs: Record<string, any> } = { master: true, prefs: {} };
let prefsLoaded = false;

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

const testPush = () =>
  pushSaving.run(async () => {
    pushTestMessage.value = "";
    try {
      const sent = await push.sendTest();
      pushTestMessage.value = sent
        ? "Sent — check your notifications."
        : "Nothing to send to. Try turning notifications off and on again.";
    } catch {
      pushTestMessage.value = "Couldn't send a test notification.";
    }
  });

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

const digestSummary = computed(() => {
  if (!digestEnabled.value || digestCadence.value === "off") return "Off";
  const when = { daily: "Every day", weekdays: "Weekdays", weekly: "Mondays" }[digestCadence.value] ?? "";
  return `${when} at ${formatHour(digestHour.value)}`;
});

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
    savedPrefs = { master: r.email_enabled !== false, prefs: r.notification_preferences || {} };
    prefsLoaded = true;
    // A switch flipped before this landed keeps its new value.
    emailMaster.value = emailMaster.value && savedPrefs.master;
    notifPrefs.value = { ...savedPrefs.prefs, ...notifPrefs.value };
  } catch {
    /* the switches show the defaults; nothing is saved until a read succeeds */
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
  const picked = target.files?.[0];
  target.value = "";

  if (!picked) return;

  // The upload passes a Vercel function (4.5 MB a request): a photo over 4 MB,
  // or a HEIC, is redrawn as a JPEG that fits first.
  await profileSaving.run("photo", async () => {
    preparingAvatar.value = true;
    let file: File;
    try {
      file = (await fitPhoto(picked, { maxBytes: PHOTO_UPLOAD_MAX_BYTES, types: ["image/jpeg", "image/png", "image/webp", "image/gif"] })).file;
    } finally {
      preparingAvatar.value = false;
    }

    if (file.size > PHOTO_UPLOAD_MAX_BYTES) {
      toast.error("That photo is over 4 MB. Save a smaller copy and try again.");
      return;
    }

    // Validate file type
    if (!file.type.startsWith("image/")) {
      toast.error("Please upload an image file");
      return;
    }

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
      toast.error(failureReason(error, "Failed to upload avatar"));
    }
  });
};

// Remove avatar
const removeAvatar = () =>
  profileSaving.run("remove-photo", async () => {
    try {
      await updateUserProfile({ avatar: null });
      currentAvatarId.value = null;
      await refreshUser();
      toast.success("Profile picture removed");
    } catch (error: any) {
      toast.error(failureReason(error, "Failed to remove avatar"));
    }
  });

// Update profile
const updateProfile = () =>
  profileSaving.run(async () => {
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
      sheet.value = null;
    } catch (error: any) {
      updateError.value = failureReason(error, "Failed to update profile");
      toast.error(updateError.value || "Failed to update profile");
    }
  });

// Request password reset
const requestPasswordReset = async () => {
  const email = user.value?.email;
  if (!email) return;

  await passwordSaving.run(async () => {
    resetRequestError.value = null;
    resetRequestSuccess.value = false;

    try {
      await requestReset(email);
      resetRequestSuccess.value = true;
      toast.success("Password reset link sent to your email!");
    } catch (error: any) {
      resetRequestError.value = failureReason(error, "Failed to send reset link");
      toast.error(resetRequestError.value || "Failed to send reset link");
    }
  });
};

// Update preferences — persists the unified notification prefs (master email
// switch + per-category toggles + digest settings).
const updatePreferences = async () => {
  // The server replaces the whole object: saving before the stored one was read
  // erased every choice not on screen.
  if (!prefsLoaded) await loadNotificationPreferences();
  if (!prefsLoaded) {
    toast.error("Your settings didn't load. Try again in a moment.");
    return false;
  }
  try {
    await $fetch("/api/user/notification-preferences", {
      method: "PATCH",
      body: {
        email_enabled: emailMaster.value,
        notification_preferences: notifPrefs.value,
      },
    });
    savedPrefs = { master: emailMaster.value, prefs: { ...notifPrefs.value } };
    toast.success("Notification preferences saved");
    return true;
  } catch {
    toast.error("Failed to update preferences");
    return false;
  }
};

// The sheets' Save: the same write, then the sheet closes on success.
const savePreferences = (saving: ReturnType<typeof useSaving>) =>
  saving.run(async () => {
    if (await updatePreferences()) sheet.value = null;
  });

// OAuth connections
const connectOAuth = (provider: string) => {
  window.location.href = `/api/auth/${provider}`;
};
</script>
