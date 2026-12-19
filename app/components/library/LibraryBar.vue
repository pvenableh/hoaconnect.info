<script setup lang="ts">
/**
 * The strip and the one search box of the Library hub (docs/plan-community-simple.md §2.3). The box
 * covers Documents, Governing documents and House rules, each with the search it already has, and
 * labels every result with its tab. Files keeps its own folder search, so the box is hidden there.
 * Posted financial reports and meeting minutes are linked, not copied.
 */
import { useDebounce } from "@vueuse/core";
import {
  SEARCHABLE_TABS, documentHit, governingHit, groupHits, libraryLinks, ruleHit, searchableTabsOf,
  type LibraryHit,
} from "#core/shared/library/hub";
import { documentStatusesFor } from "#core/shared/documents/visibility";
import { MIN_QUERY } from "#core/shared/governing/search";

const props = defineProps<{ items: { key: string; label: string }[]; active: string; admin: boolean }>();

const nav = useNavContext();
const route = useRoute();
const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { list: listDocuments } = useDirectusItems("hoa_documents");
const { search: searchGoverning } = useGoverningDocs(selectedOrgId);
const { search: searchRules } = useGovernance();
const { context: roleContext } = useRoleContext();

const searchable = computed(() => searchableTabsOf(nav.ctx.value));
const links = computed(() => libraryLinks(nav.ctx.value));
const showBox = computed(() => (SEARCHABLE_TABS as readonly string[]).includes(props.active));

const q = ref("");
const term = useDebounce(q, 250);
const hits = ref<LibraryHit[]>([]);
const searching = ref(false);
let run = 0;

watch(term, async (value) => {
  const text = value.trim();
  const mine = ++run;
  if (text.length < MIN_QUERY) { hits.value = []; searching.value = false; return; }
  searching.value = true;
  const label = (k: string) => searchable.value.find((t) => t.key === k)?.label ?? k;
  const has = (k: string) => searchable.value.some((t) => t.key === k);
  const orgId = selectedOrgId.value;
  const statuses = props.admin ? ["published", "draft"] : documentStatusesFor(roleContext.value?.orgId === orgId ? roleContext.value?.helps : []);
  const settled = await Promise.allSettled([
    has("documents") && orgId
      ? listDocuments({
          fields: ["id", "title", "document_category.name"],
          filter: { organization: { _eq: orgId }, status: { _in: statuses }, title: { _icontains: text } },
          sort: ["-date_published", "-date_created"], limit: 8,
        }).then((r: any[]) => (r || []).map((d) => documentHit(label("documents"), { id: d.id, title: d.title, category: d.document_category?.name })))
      : [],
    has("governing")
      ? searchGoverning({ q: text }).then((r) => r.results.slice(0, 8).map((x: any) => governingHit(label("governing"), x)))
      : [],
    has("rules")
      ? searchRules(text, { includeAllStatuses: props.admin }).then((r: any[]) => r.slice(0, 8).map((x) => ruleHit(label("rules"), x)))
      : [],
  ]);
  if (mine !== run) return;
  hits.value = settled.flatMap((s) => (s.status === "fulfilled" ? (s.value as LibraryHit[]) : []));
  searching.value = false;
});

const groups = computed(() => groupHits(hits.value, searchable.value));
const open = computed(() => showBox.value && term.value.trim().length >= MIN_QUERY);

/** A rule opens in its sheet on its own tab, with the search already run; the rest have pages. */
function hrefOf(h: LibraryHit) {
  // AppGroupedRow takes a string `to`, so the rules link is built as one.
  if (h.path) return buildOrgPath(h.path);
  const query = new URLSearchParams({ tab: "rules", q: term.value.trim() });
  return `${route.path}?${query.toString()}`;
}
</script>

<template>
  <div class="space-y-3" data-testid="library-bar">
    <AppTabStrip :items="items" label="Library" />

    <div v-if="showBox && searchable.length > 0" class="space-y-2">
      <div class="relative">
        <Icon name="lucide:search" class="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 t-text-muted" />
        <input
          v-model="q"
          type="search"
          placeholder="Search documents, governing documents and house rules…"
          aria-label="Search the library"
          data-testid="library-search"
          class="glass-field w-full pl-9 pr-3 py-2.5 rounded-md text-base md:text-sm"
        />
      </div>

      <div v-if="open" class="space-y-3" data-testid="library-results">
        <p v-if="searching" class="type-meta">Searching…</p>
        <p v-else-if="!groups.length" class="type-meta">Nothing in the library matches that.</p>
        <section v-for="g in groups" :key="g.tab" class="space-y-1" :data-testid="`library-results-${g.tab}`">
          <h2 class="type-section">{{ g.label }}</h2>
          <AppGroupedList as="ul">
            <li v-for="h in g.hits" :key="h.id">
              <AppGroupedRow :to="hrefOf(h)" :title="h.title" :meta="h.meta" />
            </li>
          </AppGroupedList>
        </section>
      </div>
    </div>

    <p v-if="links.length" class="type-meta" data-testid="library-links">
      Also:
      <template v-for="(l, i) in links" :key="l.key">
        <NuxtLink :to="buildOrgPath(l.path)" class="underline">{{ l.label }}</NuxtLink><template v-if="i < links.length - 1"> · </template>
      </template>
    </p>
  </div>
</template>
