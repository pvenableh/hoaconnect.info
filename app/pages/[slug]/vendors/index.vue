<script setup lang="ts">
/**
 * Member-facing vendor directory. Members read only vendors flagged
 * show_to_members (enforced by the HOA Member policy); we additionally show
 * active ones, grouped by category. Gated by the `vendors` module (global
 * middleware) + auth.
 *
 * Phone-first (docs/plan-ux-rollout.md W4.3): each category is one grouped
 * list, a row per vendor with its contact and address on the meta lines and
 * the verbs beneath (Call, Text, Email, Website) as buttons that are links.
 * From 768 px the categories sit two to a row.
 */
import type { HoaVendor } from "#core/types/directus";
import type { Fact } from "~/components/App/header-types";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const { selectedOrgId } = await useSelectedOrg();
const vendorsApi = useDirectusItems<HoaVendor>("hoa_vendors");

const CATEGORY_LABELS: Record<string, string> = {
  management: "Management",
  attorney: "Attorney",
  accountant: "Accountant",
  insurance: "Insurance",
  elevator: "Elevator",
  landscaping: "Landscaping",
  plumbing: "Plumbing",
  electrical: "Electrical",
  cleaning: "Cleaning / Janitorial",
  security: "Security",
  pest_control: "Pest Control",
  hvac: "HVAC",
  general_contractor: "General Contractor",
  other: "Other",
};

const { data: vendors, status, error } = await useAsyncData(
  `vendors-${selectedOrgId.value}`,
  () =>
    vendorsApi.list({
      filter: { organization: { _eq: selectedOrgId.value }, status: { _eq: "active" }, show_to_members: { _eq: true } },
      sort: ["category", "sort", "company"],
      limit: -1,
    }),
  { watch: [selectedOrgId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

const catLabel = (v: HoaVendor) => (v.category === "other" ? v.category_other || "Other" : CATEGORY_LABELS[v.category] || v.category);
const vendorTitle = (v: HoaVendor) => v.company || v.name || "Vendor";

// Group vendors by display category, preserving sort order.
const grouped = computed(() => {
  const map = new Map<string, HoaVendor[]>();
  for (const v of vendors.value || []) {
    const key = catLabel(v);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(v);
  }
  return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
});

/** Digits and a leading +, for tel: and sms: links. */
const dialable = (p?: string | null) => (p ? p.replace(/[^0-9+]/g, "") : "");
/** The contact person's name, when the row's title is the company. */
const contactName = (v: HoaVendor) => (v.company && v.name ? v.name : null);
const hasVerbs = (v: HoaVendor) => Boolean(dialable(v.phone) || v.email || v.website);

const facts = computed<Fact[]>(() => {
  const n = vendors.value?.length ?? 0;
  return n ? [{ value: n, noun: n === 1 ? "vendor" : "vendors" }] : [];
});
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Vendors" description="Service providers for the community." :facts="facts" />

      <AppEmptyState
        v-if="error"
        icon="lucide:triangle-alert"
        title="The vendors could not be loaded"
        description="Reload the page to try again."
      />
      <div v-else-if="pending" class="py-16 flex justify-center"><div class="spinner-ios" /></div>
      <AppEmptyState
        v-else-if="!vendors?.length"
        icon="lucide:hard-hat"
        title="No vendors listed yet"
        description="The community's service providers appear here once the board lists them."
      />

      <div v-else class="grid gap-5 md:grid-cols-2 md:items-start" data-testid="vendors-list">
        <section
          v-for="[category, list] in grouped"
          :key="category"
          class="space-y-2"
          :aria-label="category"
          data-testid="vendors-category"
        >
          <h2 class="type-meta px-4">{{ category }}</h2>
          <AppGroupedList as="ul">
            <li v-for="v in list" :key="v.id" class="px-4 py-3 space-y-2" data-record-row data-testid="vendor-row">
              <div class="min-w-0">
                <span class="type-card block">{{ vendorTitle(v) }}</span>
                <span v-if="contactName(v)" class="type-meta block">{{ contactName(v) }}</span>
                <span v-if="v.phone || v.email" class="type-meta block truncate">
                  {{ [v.phone, v.email].filter(Boolean).join(" · ") }}
                </span>
                <span v-if="v.address" class="type-meta block">{{ v.address }}</span>
              </div>
              <div v-if="hasVerbs(v)" class="flex flex-wrap gap-2" data-testid="vendor-verbs">
                <AppButton v-if="dialable(v.phone)" variant="outline" size="sm" as="a" :href="`tel:${dialable(v.phone)}`" :aria-label="`Call ${vendorTitle(v)}`">
                  <Icon name="lucide:phone" class="size-4 mr-1.5" aria-hidden="true" />Call
                </AppButton>
                <AppButton v-if="dialable(v.phone)" variant="outline" size="sm" as="a" :href="`sms:${dialable(v.phone)}`" :aria-label="`Text ${vendorTitle(v)}`">
                  <Icon name="lucide:message-square" class="size-4 mr-1.5" aria-hidden="true" />Text
                </AppButton>
                <AppButton v-if="v.email" variant="outline" size="sm" as="a" :href="`mailto:${v.email}`" :aria-label="`Email ${vendorTitle(v)}`">
                  <Icon name="lucide:mail" class="size-4 mr-1.5" aria-hidden="true" />Email
                </AppButton>
                <AppButton v-if="v.website" variant="outline" size="sm" as="a" :href="v.website" target="_blank" rel="noopener" :aria-label="`${vendorTitle(v)} website`">
                  <Icon name="lucide:globe" class="size-4 mr-1.5" aria-hidden="true" />Website
                </AppButton>
              </div>
            </li>
          </AppGroupedList>
        </section>
      </div>
    </PageContainer>
  </div>
</template>
