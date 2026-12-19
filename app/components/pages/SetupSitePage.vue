<!--
  Setup › Public site: what the checklist asks for (a logo and a description,
  the Branding form), and the way to the rest of the site: the page designer
  (/admin/settings/site) and the web address (/admin/settings/domains).
  On the setup step frame (Setup/StepFrame.vue).
-->
<script setup lang="ts">
import type { BlockSetting } from "#core/types/directus";
import { toast } from "vue-sonner";

const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { organization, pending } = useSettingsOrganization(selectedOrgId);
const frame = ref<{ refresh: () => Promise<void> } | null>(null);

const settings = ref<BlockSetting | null>(null);
watch(
  organization,
  (o) => {
    const s = (o as any)?.settings;
    settings.value = s && typeof s === "object" ? (s as BlockSetting) : null;
  },
  { immediate: true },
);

function saved(next: BlockSetting) {
  settings.value = next;
  toast.success("Branding saved");
  frame.value?.refresh();
}

const ROWS = [
  { to: "/admin/settings/site", icon: "lucide:layout-template", title: "Design your site", body: "Your public landing page: sections, photos and wording, with a live preview." },
  { to: "/admin/settings/domains", icon: "lucide:globe", title: "Web address", body: "Your community's address, or a domain of your own." },
];
</script>

<template>
  <SetupStepFrame
    ref="frame"
    step="site"
    title="Public site"
    description="Your logo and a short description, then the page people see before they sign in."
  >
    <ClientOnly>
      <div v-if="!organization" class="py-16 flex justify-center">
        <span v-if="pending" class="spinner-ios" role="status" aria-label="Loading branding" />
      </div>
      <div v-else class="settings-cols">
        <SettingsBrandingSettingsForm :organization="organization" :settings="settings" :email="false" @updated="saved" />
        <section class="space-y-2" aria-labelledby="setup-site-more">
          <h2 id="setup-site-more" class="type-meta px-4">The rest of your site</h2>
          <AppGroupedList as="ul">
            <li v-for="r in ROWS" :key="r.to">
              <AppGroupedRow :icon="r.icon" :title="r.title" :meta="r.body" :to="buildOrgPath(r.to)" />
            </li>
          </AppGroupedList>
        </section>
      </div>
      <template #fallback>
        <div class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading branding" /></div>
      </template>
    </ClientOnly>
  </SetupStepFrame>
</template>
