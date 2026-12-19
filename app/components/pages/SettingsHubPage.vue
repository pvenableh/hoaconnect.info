<script setup lang="ts">
// Settings hub — the single, discoverable home for everything "configure the
// org". Renders the shared AdminSectionHub as grouped rows (W12.1).
import type { HubGroup } from "~/components/Admin/SectionHub.vue";

const { buildOrgPath } = useOrgNavigation();
const { isEnabled } = useModules();
const { currentOrg } = await useSelectedOrg();

const isFreeAccount = computed(
  () => (currentOrg.value?.organization as any)?.is_free_account === true
);

// The same four groups as Setup's pills (core/shared/nav/registry.ts, NAV_APPS
// setup), so the map and the row of tabs read alike.
const groups = computed<HubGroup[]>(() => [
  {
    label: "Community",
    description: "Who your community is, how it looks, and its public site.",
    items: [
      { label: "General", description: "Name, contact details, address, and fiscal year.", icon: "building-2", to: buildOrgPath("/admin/settings/organization?tab=general") },
      { label: "Branding", description: "Logo, colors, theme, and the sender on your emails.", icon: "palette", to: buildOrgPath("/admin/settings/organization?tab=branding") },
      { label: "Reminders", description: "Dues, meetings, polls and more — what goes out, and when.", icon: "bell-ring", to: buildOrgPath("/admin/settings/organization?tab=reminders") },
      { label: "SEO", description: "Search and social preview metadata.", icon: "search", to: buildOrgPath("/admin/settings/organization?tab=seo") },
      { label: "Design your site", description: "Drag-and-drop builder for your public landing page, with live preview and AI.", icon: "layout-template", to: buildOrgPath("/admin/settings/site") },
      { label: "Public site", description: "Built-in landing vs external site, and custom domain.", icon: "globe", to: buildOrgPath("/admin/settings/domains") },
    ],
  },
  {
    label: "People",
    description: "Who can sign in, and what they may do.",
    items: [
      { label: "Users & roles", description: "Login accounts and who may do what.", icon: "user-cog", to: buildOrgPath("/admin/users") },
      { label: "Teams", description: "Committees and working groups.", icon: "users", to: buildOrgPath("/admin/teams"), show: isEnabled("directory") },
      { label: "Vendors & management", description: "Service providers and property-manager access.", icon: "contact", to: buildOrgPath("/admin/settings/property-management"), show: isEnabled("vendors") },
    ],
  },
  {
    label: "Money",
    description: "How residents pay, where the money is kept, and your plan.",
    items: [
      { label: "Payment setup", description: "Payouts, dues, late fees, and who pays the processing fee.", icon: "credit-card", to: buildOrgPath("/admin/settings/organization?tab=payments"), show: isEnabled("payments") },
      { label: "Funds", description: "Operating, reserves and special assessments.", icon: "piggy-bank", to: buildOrgPath("/admin/settings/funds"), show: isEnabled("funds") },
      { label: "Bank accounts", description: "Connect your bank and say which fund each account holds.", icon: "landmark", to: buildOrgPath("/admin/settings/bank"), show: isEnabled("bank_feed") },
      { label: "QuickBooks", description: "Copy invoices and payments from QuickBooks.", icon: "book-open-check", to: buildOrgPath("/admin/settings/quickbooks"), show: isEnabled("quickbooks") },
      { label: "Billing", description: "Your HOA Connect plan and invoices.", icon: "sparkles", to: buildOrgPath("/admin/settings/organization?tab=subscription"), show: !isFreeAccount.value },
    ],
  },
  {
    label: "Features and services",
    description: "Optional apps, the assistant, and the systems you connect.",
    items: [
      { label: "Features", description: "Turn apps like Polls, Files and Channels on or off.", icon: "toggle-right", to: buildOrgPath("/admin/settings/organization?tab=modules") },
      { label: "AI spend", description: "How the assistant and AI features use the credit wallet.", icon: "sparkles", to: buildOrgPath("/admin/ai-spend"), show: isEnabled("ai") },
      { label: "Phone line", description: "Your community's number, its menu and voicemails.", icon: "phone", to: buildOrgPath("/admin/phone") },
      { label: "Connections", description: "Door-access and camera systems, and the log of who looked.", icon: "plug", to: buildOrgPath("/admin/settings/connections") },
      { label: "Export your data", description: "Download everything your community has created — it's yours.", icon: "download", to: buildOrgPath("/admin/settings/data") },
    ],
  },
]);
</script>

<template>
  <AdminSectionHub
    title="Settings"
    subtitle="Everything to configure your community — who it is, who signs in, money, and features."
    :groups="groups"
  >
    <template #intro>
      <AdminSettingsGlance />
    </template>
  </AdminSectionHub>
</template>
