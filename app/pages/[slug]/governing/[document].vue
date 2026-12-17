<script setup lang="ts">
// Governing documents: one document as a continuous reading view, with a table
// of contents, recorded-page markers and the transcriber's notes (spec §6).
// Provision text is shown exactly as stored: plain text, line breaks kept.
import { toast } from "vue-sonner";
import { formatBookAndPage, formatRecordDate, kindLabel, noteBlocks, provisionDepths, statusLabel } from "#core/shared/governing/labels";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const route = useRoute();
const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { getDocument, suggestFlags } = useGoverningDocs(selectedOrgId);

const documentId = computed(() => String(route.params.document ?? ""));

const { data, status, refresh } = await useAsyncData(
  () => `governing-document-${documentId.value}`,
  async () => {
    if (!selectedOrgId.value || !documentId.value) return null;
    try {
      return await getDocument(documentId.value);
    } catch {
      // A document the caller may not see is a 404; the page says "not found".
      return null;
    }
  },
  { watch: [documentId, selectedOrgId], server: false }
);
// No answer yet: before the first fetch (the server renders this, so the
// client must too) or during it. A refresh keeps the page on screen.
const waiting = computed(() => status.value === "idle" || (status.value === "pending" && !data.value));
const { isPreviewingMember } = useViewAs();

const suggesting = ref(false);
const suggestion = ref<Awaited<ReturnType<typeof suggestFlags>> | null>(null);
const suggest = async () => {
  if (suggesting.value) return;
  suggesting.value = true;
  try {
    suggestion.value = await suggestFlags(documentId.value);
    await refresh();
  } catch (error: any) {
    toast.error(failureReason(error, "Could not ask for suggestions."));
  } finally {
    suggesting.value = false;
  }
};
// "Off means off": the AI flag suggestions need the draft surface.
const { can: canUseAi } = useAiAccess();
const aiDraftOn = computed(() => canUseAi("draft"));
const unreviewed = computed(() => (data.value?.provisions ?? []).filter((p) => p.review_state === "ocr_draft").length);

const doc = computed(() => data.value?.document ?? null);
const provisions = computed(() => data.value?.provisions ?? []);
const depths = computed(() => provisionDepths(provisions.value));

// A marker goes above the first provision and above each one that starts on a
// later recorded page than the one before it.
const startsPage = computed(() => {
  const marks = new Set<string>();
  let last: number | null = null;
  for (const p of provisions.value) {
    if (p.or_page_start != null && p.or_page_start !== last) {
      marks.add(p.id);
      last = p.or_page_start;
    }
  }
  return marks;
});

const facts = computed(() => {
  const d = doc.value;
  if (!d) return [];
  return [
    { label: "Recorded", value: formatRecordDate(d.recorded_on) },
    { label: "Executed", value: formatRecordDate(d.executed_on) },
    { label: "Official records", value: formatBookAndPage(d.or_book, d.or_page_start, d.or_page_end) },
    { label: "Clerk's file no.", value: d.clerk_file_no ?? "" },
    { label: "County", value: d.county ?? "" },
  ].filter((f) => f.value);
});

const manages = computed(() => !!data.value?.can_manage && !isPreviewingMember.value);

// The header: status and size as facts; for people who manage the text, Review
// (or Edit) Text is the one filled verb; Contents behind ⋯ at every width.
const headerFacts = computed(() => {
  const d = doc.value;
  if (!d) return undefined;
  const out: { value: string | number; noun: string; tone?: "warn" }[] = [];
  if (d.status !== "published") out.push({ value: statusLabel(d.status), noun: "", tone: "warn" });
  out.push({ value: provisions.value.length, noun: provisions.value.length === 1 ? "provision" : "provisions" });
  return out;
});
const headerPrimary = computed(() => {
  const d = doc.value;
  if (!d || !manages.value || !provisions.value.length) return undefined;
  return {
    label: d.status === "published" ? "Edit Text" : "Review Text",
    icon: "lucide:file-pen-line",
    to: buildOrgPath(`/governing/review/${d.id}`),
    testid: "governing-review-text",
  };
});
const contentsOpen = ref(false);
const headerMore = computed(() =>
  provisions.value.length
    ? [{ label: "Contents", icon: "lucide:list", testid: "governing-contents", onSelect: () => (contentsOpen.value = true) }]
    : undefined
);

// From the contents sheet: put the provision in the URL (Back and sharing keep
// it) and bring it into view once the sheet has gone.
const router = useRouter();
const jumpTo = async (id: string) => {
  await router.replace({ hash: `#p-${id}` });
  await nextTick();
  document.getElementById(`p-${id}`)?.scrollIntoView({ block: "start" });
};

// Arriving with #p-<id> (from a provision page or a search result): the
// provisions render after the fetch, so the browser's own jump has no target yet.
const scrollToHash = async () => {
  if (!route.hash) return;
  await nextTick();
  document.getElementById(route.hash.slice(1))?.scrollIntoView({ block: "start" });
};
watch(() => [provisions.value.length, route.hash], scrollToHash, { flush: "post" });
onMounted(scrollToHash);
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <div v-if="waiting" class="py-24 flex justify-center"><div class="spinner-ios" /></div>

      <template v-else-if="!doc">
        <BackLink :to="buildOrgPath('/governing')" label="Governing documents" />
        <AppEmptyState
          icon="lucide:scroll-text"
          title="Document not found"
          description="It may have been removed, or it is not published yet."
        />
      </template>

      <template v-else>
        <AppPageHeader
          :eyebrow="kindLabel(doc.kind)"
          :title="doc.title ?? 'Untitled document'"
          :back-to="buildOrgPath('/governing')"
          back-label="Governing documents"
          :facts="headerFacts"
          :primary="headerPrimary"
          :more="headerMore"
        />

        <!-- The recording facts and the amendment links, as grouped rows. -->
        <AppGroupedList v-if="facts.length || data?.amends || data?.amended_by.length" as="dl" data-testid="governing-document-facts">
          <AppGroupedField v-for="fact in facts" :key="fact.label" :label="fact.label" :value="fact.value" />
          <AppGroupedField v-if="data?.amends" label="Amends">
            <NuxtLink :to="buildOrgPath(`/governing/${data.amends.id}`)" class="t-text-accent underline">{{ data.amends.title }}</NuxtLink>
          </AppGroupedField>
          <AppGroupedField v-if="data?.amended_by.length" label="Amended by">
            <ul class="space-y-0.5">
              <li v-for="other in data.amended_by" :key="other.id">
                <NuxtLink :to="buildOrgPath(`/governing/${other.id}`)" class="t-text-accent underline">{{ other.title }}</NuxtLink>
                <span v-if="other.recorded_on" class="t-text-muted">, recorded {{ formatRecordDate(other.recorded_on) }}</span>
              </li>
            </ul>
          </AppGroupedField>
        </AppGroupedList>

        <GoverningOriginalDocuments
          :sources="data?.sources ?? []"
          :org-id="selectedOrgId"
          :can-manage="data?.can_manage"
          :document-id="doc.id"
          @changed="refresh()"
        />

        <GoverningPageExtraction
          :document-id="doc.id"
          :sources="data?.sources ?? []"
          :pages="data?.pages ?? []"
          :provision-count="provisions.length"
          :org-id="selectedOrgId"
          :can-manage="data?.can_manage"
          @changed="refresh()"
        />

        <p v-if="manages && provisions.length" class="type-meta t-text-secondary" data-testid="governing-review-link">
          {{ doc.status === "published" ? "Correct the text against the original with Edit Text. Each edit is recorded." : `${unreviewed} of ${provisions.length} provisions still to review before this can be published.` }}
        </p>

        <div
          v-if="aiDraftOn && data?.can_manage && !isPreviewingMember && doc.status === 'published' && provisions.length"
          class="ios-card px-4 py-3 space-y-2"
          data-testid="governing-suggest-flags"
        >
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p class="type-meta t-text-secondary flex-1 min-w-0">
              Have software look for provisions that touch a statute in the library. It uses the community's AI credits. Suggestions wait on the
              overview for someone to confirm or dismiss; members do not see them.
            </p>
            <AiSpendMark />
            <AppButton size="sm" variant="outline" :disabled="suggesting" @click="suggest">
              <Icon :name="suggesting ? 'lucide:loader-2' : 'lucide:sparkles'" class="w-4 h-4 mr-1.5" :class="suggesting ? 'animate-spin' : ''" />
              Suggest Flags
            </AppButton>
          </div>
          <p v-if="suggestion" class="type-meta t-text-secondary" role="status" data-testid="governing-suggest-result">
            {{ suggestion.suggested }} {{ suggestion.suggested === 1 ? "suggestion" : "suggestions" }} saved, {{ suggestion.rejected }} dropped as
            unverifiable, using {{ suggestion.credits }} AI {{ suggestion.credits === 1 ? "credit" : "credits" }}.
            <NuxtLink v-if="suggestion.suggested" :to="buildOrgPath('/governing/overview')" class="t-text-accent underline">Review them</NuxtLink>
          </p>
        </div>

        <AppEmptyState
          v-if="!provisions.length"
          icon="lucide:scroll-text"
          title="No provisions in this document yet"
          description="Its text appears here once it has been reviewed."
          size="sm"
        />

        <div v-else class="lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-8 space-y-6 lg:space-y-0">
          <!-- Below lg the contents are a sheet: the side column does not fit a phone. -->
          <AppButton variant="outline" class="lg:hidden w-full" data-testid="governing-contents-open" @click="contentsOpen = true">
            <Icon name="lucide:list" class="w-4 h-4 mr-1.5" /> Contents · {{ provisions.length }}
          </AppButton>
          <nav aria-label="Table of contents" class="hidden lg:block lg:sticky lg:top-[calc(var(--app-chrome-h,4rem)+1.5rem)] lg:self-start">
            <p class="type-micro t-text-muted mb-2">Contents</p>
            <ol class="governing-toc space-y-1 max-h-[70vh] overflow-y-auto pr-2">
              <li v-for="p in provisions" :key="p.id" :style="{ paddingLeft: `${(depths.get(p.id) ?? 0) * 0.75}rem` }">
                <a :href="`#p-${p.id}`" class="type-meta t-text-secondary hover:t-text block">
                  <span class="t-text">{{ p.citation ?? p.original_label ?? "Draft" }}</span>
                  <span v-if="p.heading"> · {{ p.heading }}</span>
                </a>
              </li>
            </ol>
          </nav>

          <div class="min-w-0 space-y-6">
            <article class="space-y-6">
              <section v-for="p in provisions" :id="`p-${p.id}`" :key="p.id" class="scroll-mt-24 space-y-2">
                <p v-if="startsPage.has(p.id)" class="type-micro t-text-muted border-t t-border pt-2">
                  {{ formatBookAndPage(doc.or_book, p.or_page_start, p.or_page_start) }}
                </p>
                <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h2 class="type-card t-text">
                    <NuxtLink :to="buildOrgPath(`/governing/provisions/${p.id}`)" class="hover:underline">
                      {{ p.citation ?? p.original_label ?? "Draft provision" }}<template v-if="p.heading"> · {{ p.heading }}</template>
                    </NuxtLink>
                  </h2>
                  <span v-if="p.review_state === 'ocr_draft'" class="type-meta t-text-secondary">Not yet reviewed</span>
                  <span v-if="p.uncertain" class="type-meta t-text-secondary">Uncertain reading</span>
                </div>
                <p class="governing-text type-body t-text-secondary">{{ p.text }}</p>
              </section>
            </article>

            <section v-if="doc.transcriber_notes" class="border-t t-border pt-4 space-y-2">
              <h2 class="type-card t-text">Transcriber's notes</h2>
              <div class="space-y-2 type-meta t-text-muted" data-testid="governing-transcriber-notes">
                <template v-for="(block, i) in noteBlocks(doc.transcriber_notes)" :key="i">
                  <!-- The notes open with their own "Transcriber's notes" heading; the section already has one. -->
                  <template v-if="block.type === 'heading'">
                    <h3 v-if="i > 0" class="type-micro t-text-secondary pt-1">
                      <template v-for="(run, r) in block.runs" :key="r"><strong v-if="run.bold">{{ run.text }}</strong><code v-else-if="run.code">{{ run.text }}</code><template v-else>{{ run.text }}</template></template>
                    </h3>
                  </template>
                  <component :is="block.ordered ? 'ol' : 'ul'" v-else-if="block.type === 'list'" class="pl-5 space-y-1" :class="block.ordered ? 'list-decimal' : 'list-disc'">
                    <li v-for="(item, n) in block.items" :key="n">
                      <template v-for="(run, r) in item" :key="r"><strong v-if="run.bold">{{ run.text }}</strong><code v-else-if="run.code">{{ run.text }}</code><template v-else>{{ run.text }}</template></template>
                    </li>
                  </component>
                  <p v-else>
                    <template v-for="(run, r) in block.runs" :key="r"><strong v-if="run.bold">{{ run.text }}</strong><code v-else-if="run.code">{{ run.text }}</code><template v-else>{{ run.text }}</template></template>
                  </p>
                </template>
              </div>
            </section>
          </div>
        </div>
      </template>
    </PageContainer>

    <GoverningContentsSheet v-model:open="contentsOpen" :provisions="provisions" :depths="depths" @pick="jumpTo" />
  </div>
</template>

<style scoped>
/* The words are the record: keep every line break and space as stored. */
.governing-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
