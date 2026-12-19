<script setup lang="ts">
import { toast } from "vue-sonner";
import { sanitizeRichText } from "#core/shared/rich-text";
import type { GovernanceItem } from "#core/app/composables/useGovernance";
import { failureReason } from "#core/shared/failure-reason";

const { confirm } = useConfirm();

const { isAdmin } = await useSelectedOrg();
const canManage = computed(() => isAdmin.value);

const { listRules, search, getRule, createRule, updateRule, removeRule, GOVERNANCE_CATEGORIES } =
  useGovernance();

// A hit from the Library search arrives as ?q= and opens with the search already run.
const route = useRoute();
const query = ref(typeof route.query.q === "string" ? route.query.q : "");
const debouncedQuery = refDebounced(query, 250);
const activeCategory = ref<string | null>(null);
// The Select can't hold null, so "all" stands for no category.
const categoryFilter = computed({
  get: () => activeCategory.value ?? "all",
  set: (v: string) => (activeCategory.value = v === "all" ? null : v),
});
const results = ref<GovernanceItem[]>([]);
const loading = ref(true);
// Once any rule has come back, the finders stay (a search that matches nothing
// still needs its box to be changed).
const hadRules = ref(false);
watch(results, (r) => { if (r.length) hadRules.value = true; });
const showFinders = computed(() => hadRules.value || !!query.value || activeCategory.value !== null);
const detailCache = ref<Record<string, GovernanceItem>>({});

/** `quiet` after a save: the list stays on screen while it is read again. */
const runSearch = async (quiet = false) => {
  if (!quiet) loading.value = true;
  try {
    const q = debouncedQuery.value.trim();
    const opts = { category: activeCategory.value, includeAllStatuses: canManage.value };
    results.value = (q ? await search(q, opts) : await listRules(opts)) as GovernanceItem[];
  } catch (e) {
    console.error("Rules search failed:", e);
    results.value = [];
  } finally {
    loading.value = false;
  }
};

watch([debouncedQuery, activeCategory], () => runSearch(), { immediate: true });

// Group results by category (preserving the canonical category order).
const grouped = computed(() => {
  return GOVERNANCE_CATEGORIES.map((c) => ({
    ...c,
    items: results.value.filter((r) => r.category === c.value),
  })).filter((g) => g.items.length);
});

const categoryLabel = (value: string) =>
  GOVERNANCE_CATEGORIES.find((c) => c.value === value)?.label || value;

// ── Rows and the rule sheet ────────────────────────────────────────────────────
const stripHtml = (html?: string | null) => (html || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

// The row's one meta line: the summary (or the text), and when searching, the
// words around the first match so the reason it matched is on screen.
const snippet = (item: GovernanceItem) => {
  const base = item.summary?.trim() || stripHtml(item.content);
  const q = debouncedQuery.value.trim().toLowerCase();
  const at = q ? base.toLowerCase().indexOf(q) : -1;
  if (at > 40) return `…${base.slice(at - 30)}`;
  return base;
};
const rowTitle = (item: GovernanceItem) => [item.section_number, item.title].filter(Boolean).join(" ");
const statusText = (s: GovernanceItem["status"]) => (s === "draft" ? "Draft" : s === "archived" ? "Archived" : "Published");

// A rule opens in a sheet (plan 2.2: it has no page of its own and returns you
// to the list where you were).
const openRuleId = ref<string | null>(null);
const showRule = computed({
  get: () => openRuleId.value !== null,
  set: (v: boolean) => { if (!v) openRuleId.value = null; },
});
const openRule = computed(() => results.value.find((r) => r.id === openRuleId.value) ?? null);
const openItem = async (item: GovernanceItem) => {
  openRuleId.value = item.id;
  if (!detailCache.value[item.id]) {
    try {
      detailCache.value[item.id] = (await getRule(item.id)) as GovernanceItem;
    } catch (e) {
      console.error("Failed to load rule:", e);
    }
  }
};
const ruleFacts = computed(() => {
  const item = openRule.value;
  if (!item) return [];
  const out: { value: string; noun: string }[] = [{ value: categoryLabel(item.category), noun: "" }];
  if (item.status !== "published") out.push({ value: statusText(item.status), noun: "" });
  if (item.effective_date) out.push({ value: fmtDate(item.effective_date), noun: "effective" });
  return out;
});
const ruleTags = computed(() => {
  const item = openRule.value;
  return item ? detailCache.value[item.id]?.tags || item.tags || [] : [];
});
const openRuleText = computed(() => (openRule.value ? sanitizeRichText(detailCache.value[openRule.value.id]?.content) : ""));
// The editor and the confirm replace the rule sheet rather than stack on it.
const editFromSheet = async (item: GovernanceItem) => {
  openRuleId.value = null;
  await nextTick();
  await openEdit(item);
};
const deleteFromSheet = async (item: GovernanceItem) => {
  openRuleId.value = null;
  await nextTick();
  await onDelete(item);
};

// ── Filter (phones): one button opening a sheet; the applied one as a chip ──────
const showFilter = ref(false);
const chips = computed(() => (activeCategory.value ? [{ key: "category", label: categoryLabel(activeCategory.value) }] : []));
const pickCategory = (value: string | null) => {
  activeCategory.value = value;
  showFilter.value = false;
};

// ── Admin create/edit ──────────────────────────────────────────────────────────
const showEditor = ref(false);
const saving = useSaving();
const blank = (): Partial<GovernanceItem> => ({
  title: "",
  category: "rule",
  status: "published",
  section_number: "",
  summary: "",
  content: "",
  effective_date: null,
  tags: [],
});
const form = ref<Partial<GovernanceItem>>(blank());
const tagsInput = ref("");

const openCreate = () => {
  form.value = blank();
  tagsInput.value = "";
  showEditor.value = true;
};
const openEdit = async (item: GovernanceItem) => {
  const full = detailCache.value[item.id] || ((await getRule(item.id)) as GovernanceItem);
  detailCache.value[item.id] = full;
  form.value = { ...full };
  tagsInput.value = (full.tags || []).join(", ");
  showEditor.value = true;
};

const effectiveDateInput = computed({
  get: () => (form.value.effective_date ? new Date(form.value.effective_date).toISOString().slice(0, 10) : ""),
  set: (v: string) => { form.value.effective_date = v ? new Date(v).toISOString() : null; },
});

const save = async () => {
  if (!form.value.title?.trim()) {
    toast.error("Title is required");
    return;
  }
  await saving.run(async () => {
    try {
      const payload: Partial<GovernanceItem> = {
        ...form.value,
        title: form.value.title.trim(),
        tags: tagsInput.value.split(",").map((t) => t.trim()).filter(Boolean),
      };
      if (form.value.id) {
        await updateRule(form.value.id, payload);
        delete detailCache.value[form.value.id];
        toast.success("Rule updated");
      } else {
        await createRule(payload);
        toast.success("Rule published");
      }
      showEditor.value = false;
      await runSearch(true);
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to save rule"));
    }
  });
};

const onDelete = async (item: GovernanceItem) => {
  if (!(await confirm({ title: `Delete “${item.title}”?`, body: "This cannot be undone.", confirmLabel: "Delete", destructive: true }))) return;
  await saving.run("delete", async () => {
    try {
      await removeRule(item.id);
      delete detailCache.value[item.id];
      toast.success("Rule deleted");
      await runSearch(true);
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to delete rule"));
    }
  });
};

const fmtDate = (v?: string | null) =>
  v ? new Date(v).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "";
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-5">
      <AppPageHeader
        title="House rules"
        description="Rules, policies and guidelines."
        :primary="canManage ? { label: 'New Rule', icon: 'lucide:plus', testid: 'rule-new', onSelect: openCreate } : undefined"
        :facts="!loading && results.length ? [{ value: results.length, noun: results.length === 1 ? 'entry' : 'entries' }] : undefined"
      />
      <slot name="tabs" />

      <!-- Search and the category. Both wait until there is something to search:
           over "No rules published yet" they were a box and a Select that found
           nothing. On a phone the category is one Filter button opening a sheet,
           the applied one a removable chip; the desk keeps the inline Select. -->
      <div v-if="showFinders" class="space-y-2">
        <div class="flex items-center gap-2">
          <div class="relative min-w-0 flex-1">
            <Icon name="lucide:search" class="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 t-text-muted" />
            <input
              v-model="query"
              type="search"
              placeholder="Search rules…"
              aria-label="Search rules"
              class="glass-field w-full pl-9 pr-3 py-2.5 rounded-md text-base md:text-sm"
            />
          </div>
          <AppButton variant="outline" class="md:hidden shrink-0" data-testid="rules-filter" @click="showFilter = true">
            <Icon name="lucide:sliders-horizontal" class="w-4 h-4 mr-1.5" /> Filter
          </AppButton>
          <Select v-model="categoryFilter">
            <AppSelectTrigger class="hidden md:flex w-40 rounded-md" aria-label="Category">
              <SelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem value="all">All categories</SelectItem>
              <SelectItem v-for="c in GOVERNANCE_CATEGORIES" :key="c.value" :value="c.value">{{ c.label }}</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
        <GoverningFilterChips class="md:hidden" :chips="chips" @remove="activeCategory = null" />
      </div>

      <!-- Loading -->
      <div v-if="loading" class="py-16 flex justify-center"><div class="spinner-ios" /></div>

      <!-- Empty -->
      <div v-else-if="!results.length" class="ios-card">
        <AppEmptyState
          icon="lucide:scale"
          :variant="debouncedQuery ? 'search' : 'empty'"
          :title="debouncedQuery ? 'No rules match your search' : 'No rules published yet'"
          :description="debouncedQuery ? undefined : 'House rules appear here once your community publishes them.'"
        />
      </div>

      <!-- One grouped list per category; a row opens the rule in a sheet. -->
      <div v-else class="space-y-6">
        <section v-for="group in grouped" :key="group.value" class="space-y-2" :data-category="group.value">
          <h2 class="type-section">
            {{ group.label }}
            <span class="type-meta t-text-muted font-normal tabular-nums">{{ group.items.length }}</span>
          </h2>
          <AppGroupedList as="ul">
            <li v-for="item in group.items" :key="item.id">
              <AppGroupedRow
                button
                :title="rowTitle(item)"
                :meta="snippet(item) || undefined"
                :status="item.status !== 'published' ? 'warn' : undefined"
                :status-label="item.status !== 'published' ? statusText(item.status) : undefined"
                data-record-row
                :data-rule="item.id"
                @click="openItem(item)"
              />
            </li>
          </AppGroupedList>
        </section>
      </div>
    </PageContainer>

    <!-- One rule: its facts, tags and text; Edit and Delete for admins. -->
    <AppBottomSheet
      v-model:open="showRule"
      :title="openRule ? rowTitle(openRule) : 'Rule'"
      size="lg"
      close-button
    >
      <div v-if="openRule" class="space-y-3">
        <AppFactsLine :facts="ruleFacts" />
        <p v-if="ruleTags.length" class="type-meta t-accent-app flex flex-wrap gap-x-2">
          <span v-for="tag in ruleTags" :key="tag">#{{ tag }}</span>
        </p>
        <div v-if="!detailCache[openRule.id]" class="py-6 flex justify-center"><div class="spinner-ios" /></div>
        <div
          v-else-if="openRuleText"
          class="tiptap-content type-body t-text-secondary"
          v-html="openRuleText"
        />
        <p v-else class="type-body t-text-muted py-2">No additional text for this entry.</p>
      </div>
      <template v-if="canManage && openRule" #footer>
        <AppButton type="button" variant="ghost" class="text-destructive" @click="deleteFromSheet(openRule)">
          <Icon name="lucide:trash-2" class="w-4 h-4 mr-1.5" /> Delete
        </AppButton>
        <AppButton type="button" variant="outline" @click="editFromSheet(openRule)">
          <Icon name="lucide:pencil" class="w-4 h-4 mr-1.5" /> Edit
        </AppButton>
      </template>
    </AppBottomSheet>

    <!-- Filter (phones): the category, one tap to choose. -->
    <AppBottomSheet v-model:open="showFilter" title="Filter" :detents="['medium']" close-button>
      <AppGroupedList as="ul" aria-label="Category">
        <li>
          <AppGroupedRow button title="All categories" :aria-pressed="activeCategory === null" @click="pickCategory(null)">
            <template #trailing><Icon v-if="activeCategory === null" name="lucide:check" class="size-4 t-text-accent" /></template>
          </AppGroupedRow>
        </li>
        <li v-for="c in GOVERNANCE_CATEGORIES" :key="c.value">
          <AppGroupedRow button :title="c.label" :aria-pressed="activeCategory === c.value" @click="pickCategory(c.value)">
            <template #trailing><Icon v-if="activeCategory === c.value" name="lucide:check" class="size-4 t-text-accent" /></template>
          </AppGroupedRow>
        </li>
      </AppGroupedList>
    </AppBottomSheet>

    <!-- Admin editor -->
    <AppBottomSheet v-model:open="showEditor" :title="form.id ? 'Edit rule' : 'New rule'" size="lg">
        <form id="rule-editor-form" :ref="saving.root" class="space-y-4" @submit.prevent="save">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div class="sm:col-span-2">
              <label class="block text-sm font-medium t-text-secondary mb-1.5">Title *</label>
              <AppInput v-model="form.title" placeholder="e.g. Pet policy" />
            </div>
            <div>
              <label class="block text-sm font-medium t-text-secondary mb-1.5">Section #</label>
              <AppInput v-model="form.section_number" placeholder="4.2.1" />
            </div>
            <div>
              <label class="block text-sm font-medium t-text-secondary mb-1.5">Category</label>
              <select v-model="form.category" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
                <option v-for="c in GOVERNANCE_CATEGORIES" :key="c.value" :value="c.value">{{ c.label }}</option>
              </select>
            </div>
            <div>
              <label class="block text-sm font-medium t-text-secondary mb-1.5">Status</label>
              <select v-model="form.status" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
                <option value="published">Published</option>
                <option value="draft">Draft</option>
                <option value="archived">Archived</option>
              </select>
            </div>
            <div>
              <label class="block text-sm font-medium t-text-secondary mb-1.5">Effective date</label>
              <DateInput v-model="effectiveDateInput" />
            </div>
          </div>

          <div>
            <label class="block text-sm font-medium t-text-secondary mb-1.5">Summary <span class="t-text-muted font-normal">(powers search snippets)</span></label>
            <textarea v-model="form.summary" rows="2" class="w-full px-3 py-2 border rounded-md bg-background text-sm resize-none" placeholder="Short plain-text blurb…" />
          </div>

          <div>
            <label class="block text-sm font-medium t-text-secondary mb-1.5">Content</label>
            <div class="border rounded-md t-border overflow-hidden">
              <TiptapEditor v-model="form.content" placeholder="Write the rule…" />
            </div>
          </div>

          <div>
            <label class="block text-sm font-medium t-text-secondary mb-1.5">Tags <span class="t-text-muted font-normal">(comma-separated)</span></label>
            <AppInput v-model="tagsInput" placeholder="pets, noise, parking" />
          </div>
        </form>
        <template #footer>
          <AppButton type="button" variant="ghost" @click="showEditor = false">Cancel</AppButton>
          <AppButton type="submit" form="rule-editor-form" :saving="saving.is()" :saving-label="form.id ? 'Saving…' : 'Publishing…'">
            {{ form.id ? "Save" : "Publish" }}
          </AppButton>
        </template>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
/* Rich text inside the rule sheet; sizes relative to the sheet's type-body. */
.tiptap-content :deep(h1) { font-weight: 700; margin: 0.75rem 0 0.5rem; }
.tiptap-content :deep(h2) { font-weight: 600; margin: 0.75rem 0 0.5rem; }
.tiptap-content :deep(h3) { font-weight: 600; margin: 0.5rem 0; }
.tiptap-content :deep(p) { margin: 0.5rem 0; }
.tiptap-content :deep(ul) { list-style: disc; padding-left: 1.25rem; margin: 0.5rem 0; }
.tiptap-content :deep(ol) { list-style: decimal; padding-left: 1.25rem; margin: 0.5rem 0; }
.tiptap-content :deep(a) { color: hsl(var(--app-accent-h) var(--app-accent-s) var(--app-accent-l)); text-decoration: underline; }
/* A wide table scrolls inside itself, never the page, at 375. */
.tiptap-content :deep(table) { border-collapse: collapse; margin: 0.5rem 0; display: block; max-width: 100%; overflow-x: auto; }
.tiptap-content :deep(td), .tiptap-content :deep(th) { border: 1px solid var(--theme-border-primary); padding: 0.25rem 0.5rem; }
.tiptap-content :deep(img) { max-width: 100%; height: auto; }
.tiptap-content { overflow-wrap: anywhere; }
</style>
