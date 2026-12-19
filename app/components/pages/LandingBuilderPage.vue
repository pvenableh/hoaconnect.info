<script setup lang="ts">
// "Design your site" — the public-site (landing) builder. A palette + drag-drop
// section canvas + live WYSIWYG preview + an AI wizard, all editing the single
// LandingConfig on settings.landing plus the org fields that shape the page
// (hero, theme, amenities). Replaces the old SettingsDomainsPage editor; domains
// stay under Settings → Public site.
import { toast } from "vue-sonner";
import {
  normalizeLandingConfig,
  defaultLandingConfig,
  type LandingConfig,
} from "#core/shared/utils/landing";
import {
  insertAt,
  useLandingBuilder,
  LandingBuilderKey,
  type LandingBuilderSite,
} from "#core/app/composables/useLandingBuilder";
import type { AiLandingResult } from "#core/shared/landing/ai";
import { failureReason } from "#core/shared/failure-reason";

const { confirm } = useConfirm();
// Below 768 px the site is previewed, not built (plan-ux-rollout 2.8).
const phone = usePhoneLayout();

const route = useRoute();
const { navigateToOrg } = useOrgNavigation();
const config = useRuntimeConfig();
const slug = computed(() => route.params.slug as string);

const { selectedOrgId } = await useSelectedOrg();
const orgId = computed(() => selectedOrgId.value);
const orgItems = useDirectusItems("hoa_organizations");
const settingsItems = useDirectusItems("block_settings");
const heroItems = useDirectusItems("block_hero");
const amenityItems = useDirectusItems("hoa_amenities");
const vendorItems = useDirectusItems("hoa_vendors");
const { upload: uploadFile } = useDirectusFiles();

const org = ref<any>(null);
const loading = ref(true);
const saving = useSaving();

const landing = ref<LandingConfig>(defaultLandingConfig());
const site = reactive<LandingBuilderSite>({
  theme: "classic",
  type: "",
  description: "",
  phone: "",
  email: "",
  show_board: true,
  hero: { title: "", subtitle: "", bgId: null, fgId: null },
  amenities: [],
  removedAmenityIds: [],
  boardMembers: [],
  hasManagementVendor: false,
});

const builder = useLandingBuilder(landing);

// ── Context (provide/inject for the editor tree) ───────────────────────────
const getFileId = (f: any) => (f ? (typeof f === "object" ? f.id : f) : null);
function fileUrl(id: string | null | undefined, key?: string) {
  if (!id) return "";
  const base = `${config.public.directus.url}/assets/${id}`;
  // "small" is the builder thumbnail; anything else gets the original.
  return key === "small" ? `${base}?width=400&quality=75` : base;
}
async function uploadImage(file: File, title = "Landing image"): Promise<string | null> {
  const folderId = typeof org.value?.folder === "object" ? org.value?.folder?.id : org.value?.folder;
  const up: any = await uploadFile(file, { title, folder: folderId || undefined });
  return up?.id || null;
}
provide(LandingBuilderKey, { org, landing, site, builder, uploadImage, fileUrl });

// ── UI state ────────────────────────────────────────────────────────────────
const expandedId = ref<string | null>(null);
const showPalette = ref(false);
const showSettings = ref(false);
const showWizard = ref(false);
// "Off means off": no AI button or wizard without the Draft feature.
const { can } = useAiAccess();
const aiDraftOn = computed(() => can("draft"));
const previewTheme = ref<string>("classic");
const STYLES = ["classic", "modern", "luxury"] as const;
// The preview follows a style chosen in Site settings.
watch(() => site.theme, (theme) => (previewTheme.value = theme));

// The section open on the left is the one the preview shows, and a click on a
// section in the preview opens it here. A written section's id on the page is
// its own; the rest have one fixed id each.
const PAGE_IDS: Record<string, string> = { about: "about", amenities: "amenities", listings: "listings", faq: "faq", board: "board", contact: "contact", location: "location", gallery: "gallery" };
const heroOpen = ref(false);
const pageIdOf = (b: { id: string; type: string }) => PAGE_IDS[b.type] ?? b.id;
const previewFocus = computed(() => {
  const open = landing.value.blocks.find((b) => b.id === expandedId.value);
  return open ? pageIdOf(open) : null;
});
function onPreviewPick(pageId: string) {
  if (pageId === "top") {
    expandedId.value = null;
    heroOpen.value = true;
    window.scrollTo({ top: 0 });
    return;
  }
  const block = landing.value.blocks.find((b) => pageIdOf(b) === pageId);
  if (block) expandedId.value = block.id;
}

// The serializable draft handed to the preview iframe.
const draft = computed(() => ({
  // Normalized, as it will be saved: no empty rows, older fields in step.
  landing: normalizeLandingConfig(landing.value),
  description: site.description,
  hero: { ...site.hero },
  phone: site.phone,
  email: site.email,
  type: site.type,
  show_board: site.show_board,
  amenities: site.amenities.map((a) => ({
    id: a.id,
    title: a.title,
    icon: a.icon,
    description: a.description,
  })),
}));

// ── Dirty tracking ───────────────────────────────────────────────────────────
function snapshot() {
  return JSON.stringify({
    landing: landing.value,
    theme: site.theme,
    type: site.type,
    description: site.description,
    phone: site.phone,
    email: site.email,
    show_board: site.show_board,
    hero: site.hero,
    amenities: site.amenities,
    removed: site.removedAmenityIds,
  });
}
const baseline = ref("");
const dirty = computed(() => !loading.value && snapshot() !== baseline.value);

// Someone else editing the site, and the save-time check (plan §3.1, §3.2).
// Presence counts only once something here has changed.
const { others: editors } = useEditingPresence("hoa_organizations", () => orgId.value, dirty, orgId);
const guard = useSaveGuard({
  reload: () => load(),
  mine: () => `${site.description}\n${JSON.stringify(normalizeLandingConfig(landing.value))}`,
});

// Hold off the silent background update while this form is dirty — a
// backgrounded client reloads itself, and that must never eat unsaved input.
useUnsavedWork().guardUnsaved(dirty);
useLeaveWarning(dirty);

// ── Load ──────────────────────────────────────────────────────────────────
const load = async () => {
  if (!orgId.value) return;
  loading.value = true;
  try {
    // Load through the server route (service token) — the same source the public
    // page + preview use. A client-side SDK read returns the hero/amenity image
    // relations as null under the user's token, which would wipe those images on
    // save. This returns the full hero/settings/amenities/folder reliably.
    const o: any = await $fetch("/api/hoa/find", { query: { slug: slug.value } });
    org.value = o;

    site.theme = (o.settings?.theme as any) || "classic";
    site.type = (o.type as any) || "";
    site.description = o.settings?.description || "";
    site.phone = o.phone || "";
    site.email = o.email || "";
    site.show_board = o.show_board !== false;
    site.hero = {
      title: o.hero?.title || "",
      subtitle: o.hero?.subtitle || "",
      bgId: getFileId(o.hero?.background_image),
      fgId: getFileId(o.hero?.foreground_image),
    };
    site.amenities = (o.amenities || []).map((a: any) => ({
      id: a.id,
      title: a.title || "",
      icon: a.icon || "",
      description: a.description || "",
    }));
    site.removedAmenityIds = [];

    landing.value = normalizeLandingConfig(o.settings?.landing);
    if (landing.value.blocks.some((b) => b.type === "location")) builder.ensureLocation();
    if (landing.value.blocks.some((b) => b.type === "gallery")) builder.ensureGallery();

    guard.stamp.value = o.settings?.date_updated ?? null;
    previewTheme.value = STYLES.includes(site.theme) ? site.theme : "classic";

    // Active management vendor? Gates the PM landing options.
    try {
      const mgmt = await vendorItems.list({
        filter: {
          organization: { _eq: orgId.value },
          category: { _eq: "management" },
          status: { _eq: "active" },
        },
        fields: ["id"],
        limit: 1,
      });
      site.hasManagementVendor = (mgmt?.length || 0) > 0;
    } catch {
      site.hasManagementVendor = false;
    }

    // Board members for the inquiry recipient picker (best-effort).
    try {
      const res: any = await $fetch("/api/hoa/board-members", { query: { slug: slug.value } });
      site.boardMembers = (res?.boardMembers || [])
        .map((b: any) => ({
          id: b.id,
          name: [b.hoa_member?.first_name, b.hoa_member?.last_name].filter(Boolean).join(" "),
          email: b.hoa_member?.email || "",
        }))
        .filter((b: any) => b.email);
    } catch {
      site.boardMembers = [];
    }

    await nextTick();
    baseline.value = snapshot();
  } catch (e: any) {
    toast.error(failureReason(e, "Failed to load your site"));
  } finally {
    loading.value = false;
  }
};
watch(orgId, load, { immediate: true });

// ── Save ──────────────────────────────────────────────────────────────────
const ensureSettingsId = async (): Promise<string> => {
  if (org.value?.settings?.id) return org.value.settings.id;
  // A community with no site row yet: someone else may have saved the first one
  // since this page loaded. Use their rows, so the save check (nothing loaded
  // against their stamp) opens the dialog instead of writing a second site
  // beside theirs that nobody sees (walked in F.1, 2026-12-18).
  let now: any = null;
  try {
    now = await orgItems.get(orgId.value!, { fields: ["settings", "hero"] } as any);
  } catch {
    // Unread: make the rows as before.
  }
  const rowId = (v: any): string | null => (v == null ? null : typeof v === "object" ? (v.id ?? null) : String(v));
  const theirs = rowId(now?.settings);
  if (theirs) {
    org.value.settings = { ...(org.value.settings || {}), id: theirs };
    const hero = rowId(now?.hero);
    if (hero && !org.value?.hero?.id) org.value.hero = { ...(org.value.hero || {}), id: hero };
    return theirs;
  }
  const created: any = await settingsItems.create({ organization: orgId.value, status: "published" } as any);
  await orgItems.update(orgId.value!, { settings: created.id } as any);
  org.value.settings = { ...(org.value.settings || {}), id: created.id };
  return created.id;
};

const save = async () => {
  if (!orgId.value) return;
  // /api/hoa/find gives the full landing (with the inquiry recipient) and the
  // library folder only to a caller the server confirms as this community's
  // admin, and marks that answer `admin_view`. Saving the public, redacted
  // landing would erase the recipient, so without it nothing is written.
  if (org.value?.admin_view !== true) {
    toast.error("Saving is off: your admin access to this community couldn't be confirmed. Reload the page, or ask an administrator.");
    return;
  }
  const organizationId = orgId.value;
  await saving.run(async () => {
    // What is being saved. A picture that finishes uploading meanwhile lands in
    // the draft after its words were sent: it must still count as unsaved.
    const sent = snapshot();
    const landingToSave = normalizeLandingConfig(landing.value);
    // New amenities' ids, handed over once the writes end, well or badly, so a
    // second try updates them instead of adding them again.
    const added = new Map<{ id?: string | null }, string>();
    const keepIds = () => added.forEach((id, a) => (a.id = id));
    try {
      const settingsId = await ensureSettingsId();
      // The site's own row carries the stale-save check: someone else saving the
      // site while this was open answers 409 and opens the shared dialog.
      const settingsRow: any = await guard.save((expect) =>
        settingsItems.update(settingsId, { theme: site.theme, description: site.description || null, landing: landingToSave } as any, { fields: ["id", "date_updated"] } as any, expect)
      );
      // "Review theirs": the page was reloaded, nothing more is written.
      if (settingsRow === undefined) return;
      org.value.settings = {
        ...(org.value.settings || { id: settingsId }),
        theme: site.theme,
        description: site.description,
        landing: landingToSave,
      };

      // Hero (images already uploaded to ids via the image fields).
      const heroData: any = {
        title: site.hero.title || null,
        subtitle: site.hero.subtitle || null,
        background_image: site.hero.bgId,
        foreground_image: site.hero.fgId,
        status: "published",
      };
      if (org.value?.hero?.id) {
        await heroItems.update(org.value.hero.id, heroData);
      } else {
        const nh: any = await heroItems.create(heroData);
        await orgItems.update(organizationId, { hero: nh.id } as any);
        org.value.hero = { ...heroData, id: nh.id };
      }

      await orgItems.update(organizationId, {
        type: site.type || null,
        phone: site.phone || null,
        email: site.email || null,
        show_board: site.show_board,
      } as any);

      // Amenities: upsert + delete removed.
      for (const a of site.amenities) {
        if (!a.title.trim()) continue;
        const payload = {
          title: a.title.trim(),
          icon: a.icon.trim() || null,
          description: a.description.trim() || null,
        };
        if (a.id) await amenityItems.update(a.id, payload as any);
        else {
          const created: any = await amenityItems.create({
            ...payload,
            organization: organizationId,
            status: "published",
          } as any);
          if (created?.id) added.set(a, created.id);
        }
      }
      const kept: string[] = [];
      for (const id of [...site.removedAmenityIds]) {
        try {
          await amenityItems.remove(id);
        } catch {
          kept.push(id);
        }
      }

      const edited = snapshot() !== sent;
      keepIds();
      site.removedAmenityIds = kept;
      baseline.value = edited || kept.length ? sent : snapshot();
      if (kept.length) toast.error(`Saved, but ${kept.length === 1 ? "an amenity" : `${kept.length} amenities`} couldn't be removed. Save again to retry.`);
      else toast.success("Your site is saved");
    } catch (e: any) {
      keepIds();
      toast.error(failureReason(e, "Failed to save"));
    }
  });
};

// ── Canvas + AI handlers ───────────────────────────────────────────────────
/** Where the next section goes: between two cards, or the end (undefined). */
const addAt = ref<number>();
function openPalette(at?: number) {
  addAt.value = at;
  showPalette.value = true;
}
function onAdded(id: string) {
  expandedId.value = id;
}
function onRemove(id: string) {
  const at = landing.value.blocks.findIndex((b) => b.id === id);
  const removed = landing.value.blocks[at];
  if (!removed) return;
  const next = landing.value.blocks[at + 1];
  const joined = next?.continues === true;
  builder.removeBlock(id);
  toast("Section removed", {
    action: {
      label: "Undo",
      onClick: () => {
        if (landing.value.blocks.some((b) => b.id === id)) return;
        landing.value.blocks = insertAt(landing.value.blocks, removed, at);
        if (next && joined) next.continues = true;
      },
    },
  });
}
async function onReset() {
  if (!(await confirm({ title: "Reset to the default section layout?", body: "This replaces your current sections. Your saved page isn't changed until you press Save.", confirmLabel: "Reset", destructive: true }))) return;
  builder.resetToDefault();
  expandedId.value = null;
}
function onApplyAi(result: AiLandingResult) {
  if (result.hero?.title) site.hero.title = result.hero.title;
  if (result.hero?.subtitle) site.hero.subtitle = result.hero.subtitle;
  if (result.about) site.description = result.about;
  builder.populateFromAI(result);
  expandedId.value = null;
  toast.success("AI draft applied — refine it, then Save");
}

// Warn before navigating away with unsaved changes.
onBeforeRouteLeave(async () => {
  if (!dirty.value) return;
  return await confirm({ title: "Leave without saving?", body: "Your changes will be lost.", confirmLabel: "Leave", destructive: true });
});

useSeoMeta({ title: "Design your site" });
</script>

<template>
  <div :ref="saving.root" class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-5">
      <!-- Header -->
      <div>
        <AppButton variant="ghost" size="sm" class="-ml-2" @click="navigateToOrg('/admin/settings/organization')">
          <Icon name="lucide:arrow-left" class="w-4 h-4 mr-1.5" /> Settings
        </AppButton>
      </div>
      <!-- Stays on screen: Save must be in reach from the last section. -->
      <div class="sticky top-[var(--app-chrome-h,4rem)] z-20 !mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 t-bg py-3" data-testid="builder-bar">
        <h1 class="text-2xl font-semibold t-text flex flex-wrap items-center gap-x-3">
          Design your site
          <span v-if="dirty" class="inline-flex items-center gap-1.5 text-sm font-normal t-text-secondary" role="status">
            <span class="size-2 rounded-full bg-warning" aria-hidden="true" /> Unsaved changes
          </span>
        </h1>
        <div v-if="!phone" class="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <AppButton v-if="aiDraftOn" variant="outline" size="sm" @click="showWizard = true">
            <Icon name="lucide:sparkles" class="w-4 h-4 mr-1.5" /> Generate with AI
          </AppButton>
          <AppButton variant="outline" size="sm" @click="showSettings = true">
            <Icon name="lucide:settings-2" class="w-4 h-4 mr-1.5" /> Site settings
          </AppButton>
          <AppButton as="a" :href="`/${slug}`" target="_blank" rel="noopener" variant="ghost" size="sm">
            <Icon name="lucide:external-link" class="w-4 h-4 mr-1.5" /> View
          </AppButton>
          <AppEditingPresence :others="editors" />
          <AppButton size="sm" class="rounded-full" :saving="saving.is()" :disabled="!dirty" @click="save">
            <Icon name="lucide:check" class="w-4 h-4 mr-1.5" />
            Save
          </AppButton>
        </div>
      </div>
      <p v-if="!phone" class="!mt-0 text-sm t-text-muted">
        Click a section to change it, here or in the preview. Drag to reorder.
      </p>

      <div v-if="loading" class="flex justify-center py-16"><div class="spinner-ios" /></div>

      <AppDeskOnly
        v-else-if="phone"
        label="Edit your site on a computer"
        hint="Open it on a computer to add, change and reorder its sections."
      >
        <AppButton as="a" :href="`/${slug}`" target="_blank" rel="noopener" variant="outline" size="sm" data-testid="site-phone-view">
          <Icon name="lucide:external-link" class="w-4 h-4 mr-1.5" /> View your site
        </AppButton>
        <LandingBuilderPreview
          :slug="slug"
          :draft="draft"
          :theme="previewTheme"
          :mode="landing.mode"
          :palette="landing.palette"
          class="h-[70vh]"
          data-testid="site-phone-preview"
        />
      </AppDeskOnly>

      <div v-else class="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(380px,42%)] gap-6 items-start">
        <!-- Builder -->
        <div class="space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="font-semibold t-text">Sections</h2>
            <div class="flex items-center gap-2">
              <AppButton
                v-if="!builder.isEmpty.value"
                variant="ghost"
                size="sm"
                class="t-text-muted"
                title="Restore the default section layout"
                @click="onReset"
              >
                <Icon name="lucide:rotate-ccw" class="w-4 h-4 mr-1.5" /> Reset
              </AppButton>
              <AppButton variant="outline" size="sm" @click="openPalette()">
                <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add section
              </AppButton>
            </div>
          </div>
          <LandingBuilderHeroCard v-model:open="heroOpen" />
          <LandingBuilderCanvas
            :blocks="landing.blocks"
            v-model:expanded-id="expandedId"
            @remove="onRemove"
            @insert="openPalette"
            @move="builder.moveBlock($event.id, $event.direction)"
            @duplicate="builder.duplicateBlock($event)"
            @reorder="builder.setOrder($event)"
          />
        </div>

        <!-- Preview -->
        <div class="xl:sticky xl:top-[calc(var(--app-chrome-h,4rem)+4rem)] space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs t-text-muted">Preview as</span>
            <div class="inline-flex rounded-lg border t-border p-0.5">
              <!-- allow-raw-button: a segment of the preview-theme control -->
              <!-- allow-shape: a segment of the preview-theme control -->
              <button
                v-for="t in STYLES"
                :key="t"
                type="button"
                class="px-3 py-1 rounded-md text-xs font-medium capitalize transition-colors"
                :class="previewTheme === t ? 'bg-primary text-primary-foreground' : 't-text-muted hover:t-text'"
                @click="previewTheme = t"
              >
                {{ t }}
              </button>
            </div>
          </div>
          <div v-if="previewTheme !== site.theme" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm t-text-secondary" role="status">
            <span>Only a preview. Your site is <span class="capitalize">{{ site.theme }}</span>.</span>
            <AppButton type="button" variant="outline" size="sm" data-testid="use-style" @click="site.theme = previewTheme as typeof site.theme">
              Use <span class="ml-1 capitalize">{{ previewTheme }}</span>
            </AppButton>
          </div>
          <LandingBuilderPreview
            :slug="slug"
            :draft="draft"
            :theme="previewTheme"
            :mode="landing.mode"
            :palette="landing.palette"
            :focus="previewFocus"
            style="height: calc(100vh - var(--app-chrome-h, 4rem) - 8rem)"
            @pick="onPreviewPick"
          />
        </div>
      </div>
    </PageContainer>

    <!-- Dialogs -->
    <LandingBuilderPalette v-model:open="showPalette" :at="addAt" @added="onAdded" />
    <LandingBuilderSiteSettingsPanel v-model:open="showSettings" />
    <LandingBuilderAiWizard
      v-if="aiDraftOn"
      v-model:open="showWizard"
      :org-id="orgId"
      :has-content="!builder.isEmpty.value"
      @apply="onApplyAi"
    />
  </div>
</template>
