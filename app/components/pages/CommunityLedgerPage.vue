<script setup lang="ts">
/**
 * The Community Ledger — the community's own record of itself, read back.
 *
 * ONE component behind two routes: `/{slug}/admin/ledger` for the board and
 * `/{slug}/ledger` for owners. There is no admin variant of the data, because
 * there is no admin variant of the truth — `GET /api/org/ledger` narrows rows to
 * the tiers the caller may read and the same page renders whatever comes back.
 * Two components would be two chances for the board's copy and the owners' copy
 * of a community's history to disagree.
 *
 * The org comes from the route slug rather than the selected org: the selected
 * org falls back to the user's first membership on a hard navigation, and a
 * bookmarked ledger showing a different community's history would be the worst
 * possible bug on this particular screen.
 */
import {
  descriptorFor,
  LEDGER_CATEGORIES,
  type LedgerCategory,
} from "#core/shared/ledger/events";
import { formatDateTime, groupByMonth, payloadRows } from "#core/shared/ledger/format";
import { personTimeZone } from "#core/shared/user-locale";
import type { StoredLedgerEntry } from "#core/shared/ledger/entry";

const props = withDefaults(
  defineProps<{
    /** Leave out: the header names the hub (Money for owners, Board for the board). */
    eyebrow?: string;
    subtitle?: string;
    /** Show the owner-facing "Ask your community" box above the feed. */
    showAsk?: boolean;
  }>(),
  {
    showAsk: false,
    subtitle:
      "What happened to your community, in the order it happened. Every entry is permanent — corrections are new entries, never edits.",
  }
);

interface TypeCount {
  key: string;
  label: string;
  category: LedgerCategory;
  icon: string;
  count: number;
}

interface LedgerResponse {
  entries: StoredLedgerEntry[];
  total: number;
  limit: number;
  offset: number;
  types: TypeCount[];
  viewer: { tiers: string[]; seesBoardOnly: boolean };
}

const PAGE_SIZE = 50;

const route = useRoute();
const slug = computed(() => String(route.params.slug || ""));

const loading = ref(true);
const loadingMore = ref(false);
const accessDenied = ref(false);
const failed = ref(false);
const entries = ref<StoredLedgerEntry[]>([]);
const total = ref(0);
const types = ref<TypeCount[]>([]);
const seesBoardOnly = ref(false);
const category = ref<LedgerCategory | "">("");
const expanded = ref<Record<string, boolean>>({});
// The Select can't hold "", so "all" stands for every category.
const categoryFilter = computed({
  get: () => category.value || "all",
  set: (v: string) => (category.value = v === "all" ? "" : (v as LedgerCategory)),
});

/**
 * The viewer's own zone, so an evening entry is filed under the month it reads
 * as: the zone they chose on the account page (app_prefs.timeZone) when they
 * chose one, else this device's. Resolved on the client; SSR falls back to UTC
 * rather than guessing.
 */
const { user } = useDirectusAuth();
const account = useAccountAppPrefs();
const timeZone = computed(() =>
  import.meta.client
    ? personTimeZone(account.prefs.value?.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone)
    : "UTC"
);

const load = async (append = false) => {
  if (!slug.value) return;
  if (append) loadingMore.value = true;
  else {
    loading.value = true;
    accessDenied.value = false;
    failed.value = false;
  }
  try {
    const res = await $fetch<LedgerResponse>("/api/org/ledger", {
      query: {
        slug: slug.value,
        limit: PAGE_SIZE,
        offset: append ? entries.value.length : 0,
        ...(category.value ? { category: category.value } : {}),
      },
    });
    entries.value = append ? [...entries.value, ...(res.entries || [])] : res.entries || [];
    total.value = res.total || 0;
    types.value = res.types || [];
    seesBoardOnly.value = res.viewer?.seesBoardOnly === true;
  } catch (err: any) {
    const status = err?.statusCode || err?.response?.status;
    if (status === 403) accessDenied.value = true;
    else failed.value = true;
    if (!append) entries.value = [];
  } finally {
    loading.value = false;
    loadingMore.value = false;
  }
};

onMounted(() => {
  account.load((user.value as { id?: string } | null)?.id ?? null);
  load();
});
watch(category, () => load());

/** Only the categories this community actually has entries in — no empty chips. */
const availableCategories = computed(() => {
  const counts = new Map<string, number>();
  for (const t of types.value) counts.set(t.category, (counts.get(t.category) ?? 0) + t.count);
  return LEDGER_CATEGORIES.filter((c) => counts.has(c.key)).map((c) => ({
    ...c,
    count: counts.get(c.key) ?? 0,
  }));
});

const months = computed(() => groupByMonth(entries.value, timeZone.value));
const hasMore = computed(() => entries.value.length < total.value);

const describe = (entry: StoredLedgerEntry) => descriptorFor(entry.event_type);
const when = (entry: StoredLedgerEntry) => formatDateTime(entry.occurred_at, timeZone.value);
const details = (entry: StoredLedgerEntry) =>
  payloadRows(entry.payload, { timeZone: timeZone.value });
const toggle = (id: string) => {
  expanded.value = { ...expanded.value, [id]: !expanded.value[id] };
};

/** Board-only rows are marked, so a board member knows what an owner cannot see. */
const isBoardOnly = (entry: StoredLedgerEntry) => entry.visibility === "board";
</script>

<template>
  <PageContainer class="space-y-6 [&>*]:max-w-4xl">
    <AppPageHeader :eyebrow="props.eyebrow" title="Ledger" :description="props.subtitle" />

    <slot name="tabs" />

    <!-- The owner surface only. A board member has the whole feed and the admin
         tools; the person this is FOR is the owner who would otherwise have to
         ask someone. Gated on the prop rather than on a role check so the page
         and the route cannot disagree about who is looking. -->
    <AiAskTheHoa v-if="props.showAsk && !accessDenied && !failed" :slug="slug" :examples="!loading && (total > 0 || !!category)" />

    <div v-if="accessDenied" class="rounded-xl border t-border">
      <AppEmptyState
        icon="lucide:lock"
        title="This community's ledger is for its members"
        description="Ask an administrator for a seat in the community and the ledger opens with it."
      />
    </div>

    <div v-else-if="failed" class="rounded-xl border t-border">
      <AppEmptyState
        icon="lucide:triangle-alert"
        title="The ledger couldn't be loaded"
        description="Nothing is lost — the record is intact, we just couldn't reach it."
      >
        <AppButton variant="outline" @click="load()">Try again</AppButton>
      </AppEmptyState>
    </div>

    <template v-else>
      <!-- Plan §2.3: a further filter is one Select, not a pill row. Shown only
           when the community has entries in more than one category. -->
      <Select v-if="availableCategories.length > 1" v-model="categoryFilter">
        <AppSelectTrigger class="w-full sm:w-48 rounded-md" aria-label="Category">
          <SelectValue />
        </AppSelectTrigger>
        <AppSelectContent>
          <SelectItem value="all">Everything</SelectItem>
          <SelectItem v-for="c in availableCategories" :key="c.key" :value="c.key">
            {{ c.label }} ({{ c.count }})
          </SelectItem>
        </AppSelectContent>
      </Select>

      <WidgetRowSkeleton v-if="loading" :rows="6" :lines="2" />

      <div v-else-if="!entries.length" class="rounded-xl border t-border">
        <AppEmptyState
          icon="lucide:history"
          :variant="category ? 'search' : 'empty'"
          :title="category ? 'Nothing in this category yet' : 'Nothing recorded yet'"
          description="The ledger records what happens to your community — management changes, permissions, published documents, decided votes. It fills itself as those things happen."
        />
      </div>

      <!-- A phone reads the same months and rows (W3.3, W10.5): no table, no amounts
           column; the older entries load a page at a time below, a full-width tap target. -->
      <div v-else class="space-y-8" data-testid="ledger-months">
        <section v-for="month in months" :key="month.key" class="space-y-2">
          <h2 class="type-meta sticky top-[var(--app-chrome-h,0px)] t-bg px-4 py-2 z-10">
            {{ month.label }}
          </h2>

          <!-- One grouped inset list per month (docs/plan-ux-rollout.md W3.3): a row per
               entry, its kind and "Board only" on the meta line, details opening under it. -->
          <AppGroupedList as="ul">
            <li
              v-for="entry in month.entries"
              :key="entry.id"
              :id="`entry-${entry.id}`"
              class="scroll-mt-16"
              data-record-row
            >
              <div class="flex items-start gap-3 px-4 py-3">
                <!-- Accent TINT under accent text; see the warning in theme.css. -->
                <span class="mt-0.5 shrink-0 inline-flex items-center justify-center size-8 rounded-full t-bg-accent/15 t-text-accent" aria-hidden="true">
                  <Icon :name="`i-lucide-${describe(entry).icon}`" class="size-4" />
                </span>

                <div class="min-w-0 flex-1">
                  <p class="type-card t-text">{{ entry.summary }}</p>
                  <p class="type-meta mt-0.5">
                    {{ when(entry) }}<template v-if="entry.actor_name"> · {{ entry.actor_name }}</template> · {{ describe(entry).label }}
                  </p>
                  <p
                    v-if="isBoardOnly(entry)"
                    class="type-meta mt-0.5 inline-flex items-center gap-1"
                    title="Only the board, the administrator and a property manager can see this entry."
                  >
                    <Icon name="i-lucide-eye-off" class="size-3" aria-hidden="true" />
                    Board only
                  </p>
                </div>

                <AppButton
                  v-if="details(entry).length"
                  variant="ghost"
                  size="sm"
                  class="-mr-2 min-h-11 shrink-0"
                  :aria-expanded="!!expanded[entry.id]"
                  :aria-label="`${expanded[entry.id] ? 'Hide details' : 'Details'}: ${entry.summary}`"
                  @click="toggle(entry.id)"
                >
                  {{ expanded[entry.id] ? "Hide" : "Details" }}
                </AppButton>
              </div>

              <dl v-if="expanded[entry.id]" class="t-bg-subtle px-4 py-3 space-y-1">
                <div
                  v-for="(row, i) in details(entry)"
                  :key="`${entry.id}-${i}`"
                  class="flex flex-wrap gap-x-2 text-sm"
                  :style="{ paddingLeft: `${row.depth * 12}px` }"
                >
                  <dt class="t-text-muted">{{ row.label }}<template v-if="row.value">:</template></dt>
                  <dd class="t-text">{{ row.value }}</dd>
                </div>
              </dl>
            </li>
          </AppGroupedList>
        </section>

        <div v-if="hasMore" class="text-center">
          <AppButton variant="outline" class="min-h-11 w-full sm:w-auto" data-testid="ledger-more" :disabled="loadingMore" @click="load(true)">
            {{ loadingMore ? "Loading…" : `Load older entries (${total - entries.length} more)` }}
          </AppButton>
        </div>
      </div>

      <!--
        The line from core/shared/ledger/entry.ts, said out loud to the person
        reading the feed. A ledger that does not explain what it excludes reads
        either as surveillance or as an incomplete record; it is neither.
      -->
      <p class="text-xs t-text-muted border-t t-border-divider pt-4 max-w-2xl">
        The ledger records outcomes, not discussions. Board conversations, drafts
        and comment threads are deliberately never written here.
        <template v-if="!loading && !seesBoardOnly">
          A small number of entries — anything naming one household's account —
          are visible only to the board.
        </template>
      </p>
    </template>
  </PageContainer>
</template>
