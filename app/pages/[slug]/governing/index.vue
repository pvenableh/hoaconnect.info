<script setup lang="ts">
// Governing documents: the list. The recorded declaration, by-laws and
// amendments as structured, verbatim provisions (docs/plan-governing-docs.md).
// The Rules page (hoa_governance) is a different thing and is untouched.
import { formatBookAndPage, formatRecordDate, kindLabel, statusLabel } from "#core/shared/governing/labels";
import { MIN_QUERY } from "#core/shared/governing/search";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { listDocuments } = useGoverningDocs(selectedOrgId);

const { data, pending, error } = await useAsyncData(
  "governing-documents",
  async () => (selectedOrgId.value ? await listDocuments() : null),
  { watch: [selectedOrgId], server: false }
);

const documents = computed(() => data.value?.documents ?? []);
// An admin previewing the member view sees the list as a member does.
const { isPreviewingMember } = useViewAs();
const canUpload = computed(() => data.value?.can_manage === true && !isPreviewingMember.value);
const provisionTotal = computed(() => documents.value.reduce((sum, d) => sum + d.provision_count, 0));

// The header: the count as facts; Upload the one filled verb for people who
// manage the documents, Change History behind ⋯.
const headerFacts = computed(() =>
  data.value && documents.value.length
    ? [
        { value: documents.value.length, noun: documents.value.length === 1 ? "document" : "documents" },
        { value: provisionTotal.value, noun: provisionTotal.value === 1 ? "provision" : "provisions" },
      ]
    : undefined
);
const headerPrimary = computed(() =>
  canUpload.value
    ? { label: "Upload Document", icon: "lucide:upload", to: buildOrgPath("/governing/upload"), testid: "governing-upload" }
    : undefined
);
const headerMore = computed(() =>
  canUpload.value ? [{ label: "Change History", icon: "lucide:history", to: buildOrgPath("/governing/audit"), testid: "governing-audit" }] : undefined
);
// One meta line: kind, recorded date, book and page, provisions.
const docMeta = (doc: (typeof documents.value)[number]) =>
  [
    kindLabel(doc.kind),
    doc.recorded_on ? `Recorded ${formatRecordDate(doc.recorded_on)}` : "",
    formatBookAndPage(doc.or_book, doc.or_page_start, doc.or_page_end),
    `${doc.provision_count} ${doc.provision_count === 1 ? "provision" : "provisions"}`,
  ]
    .filter(Boolean)
    .join(" · ");

const query = ref("");
const runSearch = async () => {
  const q = query.value.trim();
  if (q.length < MIN_QUERY) return;
  await navigateTo({ path: buildOrgPath("/governing/search"), query: { q } });
};
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Governing Documents"
        description="The recorded declaration, by-laws and amendments, word for word."
        :facts="headerFacts"
        :primary="headerPrimary"
        :more="headerMore"
      />

      <form class="flex items-center gap-2" role="search" @submit.prevent="runSearch">
        <AppInput
          v-model="query"
          type="search"
          class="glass-field flex-1 min-w-0"
          placeholder="A citation or words, e.g. By-Law 3.5"
          aria-label="Search governing documents"
        />
        <AppButton type="submit" variant="outline" class="shrink-0">Search</AppButton>
      </form>

      <AppGroupedList as="ul">
        <li>
          <AppGroupedRow
            :to="buildOrgPath('/governing/overview')"
            icon="lucide:scale"
            title="State law overview"
            meta="Where state law and these documents meet, and the open questions for counsel."
          />
        </li>
      </AppGroupedList>

      <AppEmptyState
        v-if="error"
        icon="lucide:triangle-alert"
        title="The governing documents could not be loaded"
        description="Reload the page to try again."
      />

      <!-- No answer yet (still loading, or the org is not resolved): never "empty". -->
      <div v-else-if="pending || !data" class="py-16 flex justify-center"><div class="spinner-ios" /></div>

      <AppEmptyState
        v-else-if="!documents.length"
        icon="lucide:scroll-text"
        title="No governing documents yet"
        description="The declaration, by-laws and amendments appear here once the board publishes them."
      />

      <!-- One grouped list: a row per document, its title wrapping (titles are
           long), one meta line, a dot when it is not published. -->
      <section v-else class="space-y-2">
        <h2 class="type-section">Documents</h2>
        <AppGroupedList as="ul" data-testid="governing-documents">
          <li v-for="doc in documents" :key="doc.id">
            <NuxtLink :to="buildOrgPath(`/governing/${doc.id}`)" class="governing-doc-row ios-press" data-record-row>
              <span
                v-if="doc.status !== 'published'"
                class="status-dot status-dot--warn mt-1.5"
                role="img"
                :aria-label="statusLabel(doc.status)"
              />
              <span class="flex-1 min-w-0">
                <span class="type-card block">{{ doc.title }}</span>
                <span class="type-meta block">
                  <template v-if="doc.status !== 'published'">{{ statusLabel(doc.status) }} · </template>{{ docMeta(doc) }}
                </span>
              </span>
              <Icon name="lucide:chevron-right" class="size-4 shrink-0 t-text-muted mt-1" />
            </NuxtLink>
          </li>
        </AppGroupedList>
      </section>
    </PageContainer>
  </div>
</template>

<style scoped>
.governing-doc-row {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
  color: inherit;
  text-decoration: none;
  overflow-wrap: anywhere;
}
.governing-doc-row:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: -2px;
}
@media (hover: hover) {
  .governing-doc-row:hover {
    background: var(--theme-bg-secondary);
  }
}
</style>
