<template>
  <div class="min-h-screen t-bg">
    <PageContainer>
      <!-- Loading State. Only until the community first loads: a background
           refresh of the memberships must not unmount the open tab (its forms
           would mount, and fetch, twice). -->
      <div
        v-if="((isLoading || reading) && !organization) || !isHydrated"
        class="flex flex-col items-center justify-center min-h-[400px] gap-3"
      >
        <span class="spinner-ios" />
        <p class="type-meta">Loading organization…</p>
      </div>

      <template v-else-if="organization">
        <!-- On a phone the Settings hub is the list of sections (W12.1), so this
             page shows the one section it was opened on, with Settings to go
             back; the desk keeps the tab line. -->
        <AppPageHeader
          :title="phone || standalone ? activeLabel : 'Organization'"
          :description="phone ? undefined : activeDescription"
          :back-to="phone ? buildOrgPath('/admin/settings') : undefined"
          :back-label="phone ? 'Settings' : undefined"
        >
          <template v-if="!standalone" #actions>
            <AppButton variant="outline" @click="navigateToOrg('/admin/settings/domains')">
              <Icon name="lucide:globe" />
              Edit public site
            </AppButton>
          </template>
        </AppPageHeader>

        <!-- Only the community's identity has tabs here. Features, Payment setup
             and Billing are Setup pages of their own (their pills link to
             ?tab=modules|payments|subscription), so they open without the tab line. -->
        <AppTabLine
          v-if="!phone && !standalone"
          v-model="activeTab"
          :items="lineItems"
          label="Organization sections"
          class="mb-6"
        />

        <AppTabPanels :value="activeTab" :items="tabItems">

          <!-- General Tab -->
          <div v-if="activeTab === 'general'" class="space-y-6">
            <SettingsOrganizationInfoForm
              :organization="organization"
              @updated="handleOrganizationUpdate"
            />
          </div>

          <!-- Branding Tab -->
          <div v-if="activeTab === 'branding'" class="settings-cols">
            <SettingsBrandingSettingsForm
              :organization="organization"
              :settings="settings"
              @updated="handleSettingsUpdate"
            />
            <SettingsEmailSenderForm :organization="organization" />
          </div>

          <!-- Reminders Tab (Phase 5b): which reminders go out, when, with a dry run -->
          <div v-if="activeTab === 'reminders'" class="space-y-6">
            <SettingsRemindersSettingsForm
              :organization="organization"
              :settings="settings"
              @updated="handleRemindersUpdate"
            />
          </div>

          <!-- SEO Tab -->
          <div v-if="activeTab === 'seo'" class="space-y-6">
            <SettingsSeoSettingsForm
              :organization="organization"
              :settings="settings"
              @updated="handleSettingsUpdate"
            />
          </div>

          <!-- Modules Tab -->
          <div v-if="activeTab === 'modules'" class="space-y-6">
            <SettingsModulesForm
              :organization="organization"
              @updated="handleOrganizationUpdate"
            />
          </div>

          <!-- Subscription Tab -->
          <div v-if="activeTab === 'subscription'" class="space-y-6">
            <SettingsSubscriptionSettingsCard :organization="organization" />
          </div>

          <!-- Payment Settings Tab (surfaces Stripe Connect payouts + dues/late fees) -->
          <div v-if="activeTab === 'payments'" class="space-y-6">
            <SettingsPaymentSettingsForm
              :organization="organization"
              @updated="handleOrganizationUpdate"
            />
          </div>
        </AppTabPanels>
      </template>

      <!-- No Organization -->
      <div v-else class="text-center py-12">
        <Icon
          name="lucide:building-2"
          class="h-12 w-12 mx-auto text-muted-foreground"
        />
        <h2 class="mt-4 text-lg font-medium">No Organization Selected</h2>
        <p class="text-muted-foreground mt-2">
          Please select an organization to manage its settings.
        </p>
        <AppButton @click="navigateToOrg('/')" class="mt-4">
          Go to Dashboard
        </AppButton>
      </div>
      </PageContainer>
  </div>
</template>

<script setup lang="ts">
import type { HoaOrganization, BlockSetting } from "#core/types/directus";
import { toast } from "vue-sonner";
import { featureOn } from "#core/shared/finance/levels";
const { navigateToOrg, buildOrgPath } = useOrgNavigation();
const phone = usePhoneLayout();
const { patchActiveHoa } = useActiveHoa();

// Track client-side hydration
const isHydrated = ref(false);
onMounted(() => {
  isHydrated.value = true;
});

// Get selected organization
const { selectedOrgId, isLoading } = await useSelectedOrg();
const { get: getOrganization } =
  useDirectusItems<HoaOrganization>("hoa_organizations");
const { get: getSettings } =
  useDirectusItems<BlockSetting>("block_settings");

// The organization's own tabs: who the community is and how it speaks.
const orgTabs = [
  { id: "general", label: "General", icon: "lucide:building-2" },
  { id: "branding", label: "Branding", icon: "lucide:palette" },
  { id: "reminders", label: "Reminders", icon: "lucide:bell-ring" },
  { id: "seo", label: "SEO", icon: "lucide:search" },
];
// Sections that are Setup pages of their own (Features, Payment setup, Billing
// in the registry). Still served here by ?tab=, but titled as themselves and
// with no tab line, so Setup's pills and this page don't offer the same links twice.
const standaloneTabs = [
  { id: "modules", label: "Features", icon: "lucide:toggle-right", description: "Turn optional apps on or off for your community." },
  { id: "payments", label: "Payment setup", icon: "lucide:credit-card", description: "Payouts, dues, late fees and who pays the processing fee." },
  { id: "subscription", label: "Billing", icon: "lucide:sparkles", description: "Your HOA Connect plan, add-ons and invoices." },
];
const allTabs = [...orgTabs, ...standaloneTabs];
const standalone = computed(() => standaloneTabs.some((t) => t.id === activeTab.value));
const activeDescription = computed(
  () => standaloneTabs.find((t) => t.id === activeTab.value)?.description ?? "Identity, branding, reminders and search listing for your community."
);

// Filter out subscription tab for free accounts
// A free account has no subscription to manage, so that tab is dropped rather
// than shown leading nowhere.
// Payment settings is a Collect-and-up surface: at Records (or with Payments
// off) the tab is dropped. The route gate ignores the query, so the tab does it.
const paymentsOn = computed(() => featureOn((organization.value as any)?.modules, "payments"));
// The tab line shows the organization's tabs; the panels still need every
// section, so a standalone one renders as the only panel.
const tabItems = computed(() => {
  const list = allTabs.filter(
    (tab) =>
      !(tab.id === "subscription" && organization.value?.is_free_account) &&
      !(tab.id === "payments" && organization.value && !paymentsOn.value)
  );
  return list.map((t) => ({ value: t.id, label: t.label, icon: t.icon }));
});
const lineItems = computed(() => tabItems.value.filter((t) => orgTabs.some((o) => o.id === t.value)));

// Deep-linkable via ?tab= — the Settings hub links straight to a tab.
// Validated against the STATIC list, not the `tabs` computed, which reads
// `organization` declared further down (touching it here would be a TDZ error).
const activeTab = useTabQuery({
  values: allTabs.map((t) => t.id),
  fallback: "general",
});

const activeLabel = computed(() => allTabs.find((t) => t.id === activeTab.value)?.label ?? "Organization");

// Organization data
const organization = ref<HoaOrganization | null>(null);
// The membership answers before the community's row does: still loading, not "none".
const reading = ref(false);
// A ?tab=payments link followed at Records lands on General, not on a hidden tab.
watch([activeTab, organization], () => {
  if (organization.value && activeTab.value === "payments" && !paymentsOn.value) activeTab.value = "general";
});
const settings = ref<BlockSetting | null>(null);

// Fetch organization details with settings
const fetchOrganization = async () => {
  if (!selectedOrgId.value) return;

  reading.value = true;
  try {
    const org = await getOrganization(selectedOrgId.value, {
      fields: ["*", "settings.*", "subscription_plan.*", "hero.*"],
    });
    organization.value = org;

    // Get or create settings
    if (org.settings && typeof org.settings === "object") {
      settings.value = org.settings as BlockSetting;
    } else if (org.settings && typeof org.settings === "string") {
      const settingsData = await getSettings(org.settings, {
        fields: ["*"],
      });
      settings.value = settingsData;
    } else {
      settings.value = null;
    }
  } catch (error: any) {
    console.error("Failed to fetch organization:", error);
    toast.error("Failed to load organization settings");
  } finally {
    reading.value = false;
  }
};

// Watch for org changes
watch(
  () => selectedOrgId.value,
  async (newOrgId) => {
    if (newOrgId) {
      await fetchOrganization();
    }
  },
  { immediate: true }
);

// Handle organization update
const handleOrganizationUpdate = async (updatedOrg: HoaOrganization) => {
  organization.value = updatedOrg;
  // Keep the dock / nav / module gates (which read activeHoa) in sync without a
  // reload — push just the nav-relevant fields that can change here.
  patchActiveHoa({
    id: updatedOrg.id,
    modules: (updatedOrg as any).modules,
    show_board: (updatedOrg as any).show_board,
    maintenance_mode: (updatedOrg as any).maintenance_mode,
    name: updatedOrg.name,
  });
  toast.success("Organization settings saved");
};

// Reminders save through their own route (it stamps who approved them), so
// there is no row to read back: fold the saved value into what the page holds.
const handleRemindersUpdate = ({ reminders, timezone }: { reminders: Record<string, any>; timezone: string }) => {
  settings.value = { ...(settings.value || {}), reminders } as BlockSetting;
  if (organization.value) organization.value = { ...organization.value, timezone } as HoaOrganization;
  toast.success("Reminders saved");
};

// Handle settings update
const handleSettingsUpdate = async (updatedSettings: BlockSetting) => {
  settings.value = updatedSettings;
  toast.success("Settings saved");
};
</script>
