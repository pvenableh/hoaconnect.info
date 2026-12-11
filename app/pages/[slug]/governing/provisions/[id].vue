<script setup lang="ts">
// Governing documents: one provision. Verbatim text, citation, recorded book
// and page, source document, amendment chain and copy-citation (spec §6).
// Statute flags (spec §5) sit under the text, "Ask counsel." first, always
// with the not-legal-advice notice.
import { toast } from "vue-sonner";
import { FLAG_NOTICE } from "#core/shared/governing/flags";
import { formatBookAndPage, formatRecordDate, kindLabel, linkLabel } from "#core/shared/governing/labels";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const route = useRoute();
const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { getProvision } = useGoverningDocs(selectedOrgId);

const provisionId = computed(() => String(route.params.id ?? ""));

const { data, status, refresh } = await useAsyncData(
  () => `governing-provision-${provisionId.value}`,
  async () => {
    if (!selectedOrgId.value || !provisionId.value) return null;
    try {
      return await getProvision(provisionId.value);
    } catch {
      return null;
    }
  },
  { watch: [provisionId, selectedOrgId], server: false }
);
// No answer yet: before the first fetch (the server renders this, so the
// client must too) or during it. A refresh keeps the page on screen.
const waiting = computed(() => status.value === "idle" || (status.value === "pending" && !data.value));

const provision = computed(() => data.value?.provision ?? null);
const doc = computed(() => data.value?.document ?? null);

const provisionPath = (id: string) => buildOrgPath(`/governing/provisions/${id}`);
const documentPath = (id: string) => buildOrgPath(`/governing/${id}`);
const brief = (p: { citation: string | null; heading: string | null }) => [p.citation, p.heading].filter(Boolean).join(" · ");

const bookAndPage = computed(() =>
  doc.value && provision.value ? formatBookAndPage(doc.value.or_book, provision.value.or_page_start, provision.value.or_page_end) : ""
);

const copyCitation = async () => {
  if (!data.value?.citation) return;
  try {
    await navigator.clipboard.writeText(data.value.citation);
    toast.success("Citation copied");
  } catch {
    toast.error("Could not copy. Select the citation and copy it by hand.");
  }
};
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <div v-if="waiting" class="py-24 flex justify-center"><div class="spinner-ios" /></div>

      <template v-else-if="!provision || !doc || !data">
        <BackLink :to="buildOrgPath('/governing')" label="Governing documents" />
        <AppEmptyState
          icon="lucide:scroll-text"
          title="Provision not found"
          description="It may have been removed, or its document is not published yet."
        />
      </template>

      <template v-else>
        <!-- Copy Citation is the one verb; the record's facts are grouped rows. -->
        <AppPageHeader
          :eyebrow="doc.title ?? kindLabel(doc.kind)"
          :title="provision.citation ?? 'Provision'"
          :description="provision.heading ?? undefined"
          :back-to="`${documentPath(doc.id)}#p-${provision.id}`"
          back-label="Reading view"
          :primary="{ label: 'Copy Citation', icon: 'lucide:copy', testid: 'governing-copy-citation', onSelect: copyCitation }"
        />

        <div class="ios-card p-4 md:p-5 space-y-3">
          <div v-if="provision.review_state === 'ocr_draft' || provision.uncertain" class="flex flex-wrap gap-2">
            <span v-if="provision.review_state === 'ocr_draft'" class="type-meta t-text-secondary">Not yet reviewed</span>
            <span v-if="provision.uncertain" class="type-meta t-text-secondary">Uncertain reading</span>
          </div>
          <p class="governing-text type-body t-text">{{ provision.text }}</p>
        </div>

        <AppGroupedList as="dl">
          <AppGroupedField label="Citation">
            <span class="select-all" data-testid="governing-citation">{{ data.citation }}</span>
          </AppGroupedField>
          <AppGroupedField label="Source document">
            <NuxtLink :to="documentPath(doc.id)" class="t-text-accent underline">{{ doc.title }}</NuxtLink>
          </AppGroupedField>
          <AppGroupedField v-if="bookAndPage" label="Recorded at" :value="bookAndPage" />
          <AppGroupedField v-if="doc.recorded_on" label="Recorded" :value="formatRecordDate(doc.recorded_on)" />
          <AppGroupedField v-if="data.parent" label="Part of">
            <NuxtLink :to="provisionPath(data.parent.id)" class="t-text-accent underline">{{ brief(data.parent) }}</NuxtLink>
          </AppGroupedField>
        </AppGroupedList>

        <section v-if="data.flags.length" class="space-y-2" data-testid="governing-flags">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="type-section t-text">State law</h2>
            <NuxtLink :to="buildOrgPath('/governing/overview')" class="type-meta t-text-accent underline">Overview</NuxtLink>
          </div>
          <p class="type-meta t-text-secondary" data-testid="governing-flag-notice">{{ FLAG_NOTICE }}</p>
          <div class="space-y-3">
            <GoverningStatuteFlag
              v-for="flag in data.flags"
              :key="flag.id"
              :flag="flag"
              :org-id="selectedOrgId"
              :can-manage="data.can_manage"
              @changed="refresh()"
            />
          </div>
        </section>

        <GoverningOriginalDocuments :sources="data.sources" :org-id="selectedOrgId" />

        <section v-if="data.links.length || data.document_amends" class="space-y-2">
          <h2 class="type-section t-text">Amendment chain</h2>
          <AppGroupedList as="ul">
            <li v-for="link in data.links" :key="link.id" class="governing-item space-y-1">
              <p class="type-body t-text">
                <span class="t-text-secondary">{{ linkLabel(link.type, link.direction) }}</span>
                {{ " " }}
                <NuxtLink :to="provisionPath(link.other.id)" class="t-text-accent underline">{{ brief(link.other) }}</NuxtLink>
              </p>
              <p v-if="link.other_document_title" class="type-meta t-text-muted">{{ link.other_document_title }}</p>
              <p v-if="link.note" class="governing-text type-meta t-text-secondary">{{ link.note }}</p>
            </li>
            <li v-if="data.document_amends" class="governing-item">
              <p class="type-body t-text">
                <span class="t-text-secondary">This document amends</span>
                {{ " " }}
                <NuxtLink :to="documentPath(data.document_amends.id)" class="t-text-accent underline">{{ data.document_amends.title }}</NuxtLink>
              </p>
            </li>
          </AppGroupedList>
        </section>

        <section v-if="data.children.length" class="space-y-2">
          <h2 class="type-section t-text">Subsections</h2>
          <AppGroupedList as="ul">
            <li v-for="child in data.children" :key="child.id">
              <AppGroupedRow :to="provisionPath(child.id)" :title="child.citation ?? 'Provision'" :meta="child.heading ?? undefined" />
            </li>
          </AppGroupedList>
        </section>

        <nav aria-label="Neighbouring provisions" class="flex items-start justify-between gap-4 border-t t-border pt-4">
          <NuxtLink v-if="data.previous" :to="provisionPath(data.previous.id)" class="type-meta t-text-secondary hover:t-text min-w-0">
            <span class="type-micro t-text-muted block">Previous</span>
            {{ brief(data.previous) }}
          </NuxtLink>
          <span v-else />
          <NuxtLink v-if="data.next" :to="provisionPath(data.next.id)" class="type-meta t-text-secondary hover:t-text min-w-0 text-right">
            <span class="type-micro t-text-muted block">Next</span>
            {{ brief(data.next) }}
          </NuxtLink>
        </nav>
      </template>
    </PageContainer>
  </div>
</template>

<style scoped>
/* The words are the record: keep every line break and space as stored. */
.governing-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.governing-item {
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
  overflow-wrap: anywhere;
}
</style>
