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
import { routeAllowed } from "#core/shared/nav/registry";
import { dialable } from "~/components/App/contact-actions";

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

// The vendors whose page opens for this viewer (GET /api/org/vendors/with-expenses):
// the server leaves out one an owner may not open. Asked only of someone Finances opens for.
const { buildOrgPath } = useOrgNavigation();
const nav = useNavContext();
const { isEnabled } = useModules();
const readsFinances = computed(() => routeAllowed("/finances", nav.ctx.value) && isEnabled("expenses"));
const { data: withPages } = await useAsyncData(
  () => `vendors-with-expenses-${selectedOrgId.value}-${readsFinances.value}`,
  async () =>
    readsFinances.value && selectedOrgId.value
      ? (await $fetch<{ vendorIds: string[] }>("/api/org/vendors/with-expenses", { query: { orgId: selectedOrgId.value } }).catch(() => ({ vendorIds: [] }))).vendorIds
      : [],
  { watch: [selectedOrgId, readsFinances], server: false, default: () => [] as string[] }
);
const hasPage = (v: HoaVendor) => !!v.id && !!withPages.value?.includes(v.id);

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
              <AppContactActions
                v-if="hasVerbs(v)"
                :name="vendorTitle(v)"
                :phone="v.phone"
                :email="v.email"
                data-testid="vendor-verbs"
              >
                <template v-if="v.website" #after>
                  <AppButton variant="outline" size="sm" as="a" :href="v.website" target="_blank" rel="noopener" :aria-label="`${vendorTitle(v)} website`">
                    <Icon name="lucide:globe" class="size-4 mr-1.5" aria-hidden="true" />Website
                  </AppButton>
                </template>
              </AppContactActions>
              <NuxtLink v-if="hasPage(v)" :to="`${buildOrgPath(`/finances/vendors/${v.id}`)}?from=directory`" class="type-meta underline inline-block" data-testid="vendor-page-link">See what was paid</NuxtLink>
            </li>
          </AppGroupedList>
        </section>
      </div>
    </PageContainer>
  </div>
</template>
