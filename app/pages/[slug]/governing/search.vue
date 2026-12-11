<script setup lang="ts">
// Governing documents: search. Ranking and visibility are the server's
// (core/shared/governing/search.ts); this page holds the query and the spec §6
// filters in the URL so a search can be linked to and survives Back.
import { FLAG_NOTICE, RELATIONSHIP_LABELS, RELATIONSHIP_ORDER, SEVERITY_ORDER } from "#core/shared/governing/flags";
import { kindLabel, splitHighlight } from "#core/shared/governing/labels";
import { MAX_QUERY, MIN_QUERY } from "#core/shared/governing/search";
import type { Relationship, Severity } from "#core/shared/governing/types";
import type { GoverningSearchResult } from "#core/app/composables/useGoverningDocs";
import { createReusableTemplate } from "@vueuse/core";

// The filter controls, written once: inline at the desk, in the Filter sheet on
// a phone (docs/ux-standards.md "Phone-first").
const [DefineFilters, ReuseFilters] = createReusableTemplate();

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const route = useRoute();
const router = useRouter();
const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { listDocuments, search } = useGoverningDocs(selectedOrgId);

// The Select cannot hold an empty value, so "all" stands for no filter.
const ALL = "all";
const one = (v: unknown) => (typeof v === "string" && v ? v : "");

const query = ref(one(route.query.q));
const documentFilter = ref(one(route.query.document) || ALL);
const kindFilter = ref(one(route.query.kind) || ALL);
const hasFlags = ref(route.query.hasFlags === "true");
const relationshipFilter = ref<string>(RELATIONSHIP_ORDER.find((r) => r === route.query.relationship) ?? ALL);
const severityFilter = ref<string>(SEVERITY_ORDER.find((s) => s === route.query.severity) ?? ALL);
const debouncedQuery = refDebounced(query, 250);

const { data: documentData } = await useAsyncData(
  "governing-documents",
  async () => (selectedOrgId.value ? await listDocuments() : null),
  { watch: [selectedOrgId], server: false }
);
const documents = computed(() => documentData.value?.documents ?? []);
const kinds = computed(() => [...new Set(documents.value.map((d) => d.kind).filter((k): k is string => !!k))]);

const SEVERITY_LABELS: Record<Severity, string> = { high: "High", medium: "Medium", low: "Low", info: "Info" };

const params = computed(() => ({
  q: debouncedQuery.value.trim(),
  document: documentFilter.value === ALL ? "" : documentFilter.value,
  kind: kindFilter.value === ALL ? "" : kindFilter.value,
  hasFlags: hasFlags.value,
  relationship: relationshipFilter.value === ALL ? "" : relationshipFilter.value,
  severity: severityFilter.value === ALL ? "" : severityFilter.value,
}));
const hasFilter = computed(() => {
  const p = params.value;
  return !!(p.document || p.kind || p.hasFlags || p.relationship || p.severity);
});
const canSearch = computed(() => params.value.q.length >= MIN_QUERY || hasFilter.value);

const results = ref<GoverningSearchResult[]>([]);
const total = ref(0);
const searchedFor = ref("");
// The first render must be the same on the server and in hydration: with a
// query or filter in the URL both draw the spinner (the search itself runs only
// in the browser), not the server a spinner and the client "No provisions match".
const loading = ref(canSearch.value && !!selectedOrgId.value);
const failed = ref(false);
let latest = 0;

const run = async () => {
  const p = params.value;
  const urlQuery: Record<string, string> = {};
  if (p.q) urlQuery.q = p.q;
  if (p.document) urlQuery.document = p.document;
  if (p.kind) urlQuery.kind = p.kind;
  if (p.hasFlags) urlQuery.hasFlags = "true";
  if (p.relationship) urlQuery.relationship = p.relationship;
  if (p.severity) urlQuery.severity = p.severity;
  await router.replace({ query: urlQuery });

  if (!selectedOrgId.value || !canSearch.value) {
    results.value = [];
    total.value = 0;
    searchedFor.value = "";
    return;
  }
  const ticket = ++latest;
  loading.value = true;
  failed.value = false;
  try {
    const found = await search({
      q: p.q,
      document: p.document,
      kind: p.kind,
      hasFlags: p.hasFlags,
      relationship: (p.relationship || undefined) as Relationship | undefined,
      severity: (p.severity || undefined) as Severity | undefined,
    });
    if (ticket !== latest) return;
    results.value = found.results;
    total.value = found.total;
    searchedFor.value = found.query;
  } catch (e) {
    if (ticket !== latest) return;
    console.error("Governing search failed:", e);
    results.value = [];
    total.value = 0;
    failed.value = true;
  } finally {
    if (ticket === latest) loading.value = false;
  }
};

if (import.meta.client) watch([params, selectedOrgId], run, { immediate: true, deep: true });

const clearFilters = () => {
  documentFilter.value = ALL;
  kindFilter.value = ALL;
  hasFlags.value = false;
  relationshipFilter.value = ALL;
  severityFilter.value = ALL;
};

// The applied filters as chips on a phone; each clears its own filter.
const showFilter = ref(false);
const filterChips = computed(() => {
  const out: { key: string; label: string }[] = [];
  const p = params.value;
  if (p.document) out.push({ key: "document", label: documents.value.find((d) => d.id === p.document)?.title ?? "Document" });
  if (p.kind) out.push({ key: "kind", label: kindLabel(p.kind) });
  if (p.relationship) out.push({ key: "relationship", label: RELATIONSHIP_LABELS[p.relationship as Relationship] ?? p.relationship });
  if (p.severity) out.push({ key: "severity", label: `${SEVERITY_LABELS[p.severity as Severity] ?? p.severity} severity` });
  if (p.hasFlags) out.push({ key: "hasFlags", label: "Has statute notes" });
  return out;
});
const removeFilter = (key: string) => {
  if (key === "document") documentFilter.value = ALL;
  else if (key === "kind") kindFilter.value = ALL;
  else if (key === "relationship") relationshipFilter.value = ALL;
  else if (key === "severity") severityFilter.value = ALL;
  else if (key === "hasFlags") hasFlags.value = false;
};

const MATCH_LABELS: Record<GoverningSearchResult["matched"], string> = {
  citation: "Citation match",
  heading: "Heading match",
  text: "Text match",
  filter: "",
};
const anyFlags = computed(() => results.value.some((r) => r.flags.length));
const relationshipsOf = (r: GoverningSearchResult) => [...new Set(r.flags.map((f) => f.relationship))];
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-5">
      <!-- allow-page-eyebrow: a drill-down under Governing Documents names its parent -->
      <AppPageHeader
        eyebrow="Governing documents"
        title="Search"
        :back-to="buildOrgPath('/governing')"
        back-label="Governing documents"
      />

      <AppInput
        v-model="query"
        type="search"
        class="glass-field"
        :maxlength="MAX_QUERY"
        placeholder="A citation or words, for example By-Law 3.5 or proxies"
        aria-label="Search governing documents"
        autofocus
      />

      <DefineFilters>
        <Select v-model="documentFilter">
          <AppSelectTrigger class="w-full md:w-56" aria-label="Document"><SelectValue placeholder="Document" /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">All documents</SelectItem>
            <SelectItem v-for="d in documents" :key="d.id" :value="d.id">{{ d.title }}</SelectItem>
          </AppSelectContent>
        </Select>
        <Select v-model="kindFilter">
          <AppSelectTrigger class="w-full md:w-44" aria-label="Kind of document"><SelectValue placeholder="Kind" /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">All kinds</SelectItem>
            <SelectItem v-for="k in kinds" :key="k" :value="k">{{ kindLabel(k) }}</SelectItem>
          </AppSelectContent>
        </Select>
        <Select v-model="relationshipFilter">
          <AppSelectTrigger class="w-full md:w-60" aria-label="Relationship to state law"><SelectValue placeholder="Relationship" /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">Any relationship to state law</SelectItem>
            <SelectItem v-for="r in RELATIONSHIP_ORDER" :key="r" :value="r">{{ RELATIONSHIP_LABELS[r] }}</SelectItem>
          </AppSelectContent>
        </Select>
        <Select v-model="severityFilter">
          <AppSelectTrigger class="w-full md:w-40" aria-label="Severity"><SelectValue placeholder="Severity" /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">Any severity</SelectItem>
            <SelectItem v-for="s in SEVERITY_ORDER" :key="s" :value="s">{{ SEVERITY_LABELS[s] }}</SelectItem>
          </AppSelectContent>
        </Select>
        <ActionButton icon="lucide:flag" :pressed="hasFlags" @click="hasFlags = !hasFlags">Has Statute Notes</ActionButton>
        <ActionButton v-if="hasFilter" icon="lucide:x" @click="clearFilters">Clear Filters</ActionButton>
      </DefineFilters>

      <!-- Desk: the filters inline. Phone: one Filter button, the applied ones as chips. -->
      <div class="hidden md:flex flex-wrap items-center gap-2" data-testid="governing-filters-inline">
        <ReuseFilters />
      </div>
      <div class="md:hidden space-y-2">
        <AppButton variant="outline" data-testid="governing-filter" @click="showFilter = true">
          <Icon name="lucide:sliders-horizontal" class="w-4 h-4 mr-1.5" />
          Filter<template v-if="filterChips.length"> · {{ filterChips.length }}</template>
        </AppButton>
        <GoverningFilterChips :chips="filterChips" @remove="removeFilter" />
      </div>

      <div v-if="loading && !results.length" class="py-16 flex justify-center"><div class="spinner-ios" /></div>

      <AppEmptyState
        v-else-if="failed"
        icon="lucide:triangle-alert"
        title="The search could not be run"
        description="Reload the page to try again."
      />

      <AppEmptyState
        v-else-if="!canSearch"
        icon="lucide:search"
        title="Search the governing documents"
        :description="`Type at least ${MIN_QUERY} characters, or choose a filter. Exact citations come first.`"
      />

      <AppEmptyState
        v-else-if="!results.length"
        variant="search"
        title="No provisions match"
        description="Try fewer words, a citation such as By-Law 3.5, or clear the filters."
      />

      <template v-else>
        <p class="type-meta t-text-muted" aria-live="polite">
          <template v-if="total > results.length">Showing the first {{ results.length }} of {{ total }} provisions</template>
          <template v-else>{{ total }} {{ total === 1 ? "provision" : "provisions" }}</template>
        </p>

        <AppGroupedList as="ol" data-testid="governing-results">
          <li v-for="r in results" :key="r.provision.id">
            <NuxtLink :to="buildOrgPath(`/governing/provisions/${r.provision.id}`)" class="governing-result ios-press" data-record-row>
              <span class="flex-1 min-w-0 space-y-1">
                <span class="type-card block">
                  {{ r.provision.citation }}<template v-if="r.provision.heading"> · {{ r.provision.heading }}</template>
                </span>
                <span class="type-meta block">
                  {{ r.document.title }} · {{ r.citation }}<template v-if="MATCH_LABELS[r.matched]"> · {{ MATCH_LABELS[r.matched] }}</template>
                </span>
                <span v-if="r.excerpt" class="governing-text type-body t-text-secondary block">
                  <template v-if="r.excerpt.clippedStart">… </template>
                  <template v-for="(part, i) in splitHighlight(r.excerpt.text, searchedFor)" :key="i">
                    <mark v-if="part.match" class="governing-mark">{{ part.text }}</mark>
                    <template v-else>{{ part.text }}</template>
                  </template>
                  <template v-if="r.excerpt.clippedEnd"> …</template>
                </span>
                <span v-if="r.flags.length" class="type-meta t-text-secondary block">{{ relationshipsOf(r).map((rel) => RELATIONSHIP_LABELS[rel]).join(" · ") }}</span>
              </span>
              <Icon name="lucide:chevron-right" class="size-4 shrink-0 t-text-muted mt-1" />
            </NuxtLink>
          </li>
        </AppGroupedList>

        <p v-if="anyFlags" class="type-meta t-text-muted">{{ FLAG_NOTICE }}</p>
      </template>
    </PageContainer>

    <!-- Filter (phones): the same controls as the desk's row. -->
    <AppBottomSheet v-model:open="showFilter" title="Filter" close-button>
      <div class="flex flex-col gap-3" data-sheet-no-dirty>
        <ReuseFilters />
      </div>
      <template #footer>
        <AppButton type="button" class="rounded-md" @click="showFilter = false">Show Results</AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
/* The words are the record: keep every line break and space as stored. */
.governing-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.governing-result {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
  color: inherit;
  text-decoration: none;
  overflow-wrap: anywhere;
}
.governing-result:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: -2px;
}
@media (hover: hover) {
  .governing-result:hover {
    background: var(--theme-bg-secondary);
  }
}
.governing-mark {
  background: color-mix(in srgb, var(--primary) 22%, transparent);
  color: inherit;
  border-radius: 0.2rem;
  padding: 0 0.1rem;
}
</style>
