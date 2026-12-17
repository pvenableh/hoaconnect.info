<!--
  ConnectionsAccessPeople — the People tab of Building access: who the
  door-access system knows, a page at a time (each page logged as
  `people_list`). Read when the tab opens, and on "Load more".

  Each person is matched to the community (docs/spec-connections.md, "Units and
  members"): their unit (a link to it for admins), whether a member has their
  email (admins see which), and flags for someone the door still opens for who
  may no longer belong: no member with this email, an inactive member, another
  unit, or a unit HOA Connect does not have. "Needs a look" shows only those,
  among the pages loaded so far.
-->
<script setup lang="ts">
import { accessLinkFlagText, type LinkedAccessPerson } from "#core/shared/connections/roster";
import type { ConnectionError } from "#core/app/composables/useConnections";

const props = defineProps<{ admin: boolean }>();
const emit = defineEmits<{ hidden: [] }>();
const api = useConnections();
const { buildOrgPath } = useOrgNavigation();
const NuxtLink = resolveComponent("NuxtLink");

const people = ref<LinkedAccessPerson[]>([]);
const next = ref<string | null>(null);
const loading = ref(false);
const loadedOnce = ref(false);
const error = ref<ConnectionError | null>(null);

const ALL = "all";
const FLAGGED = "flagged";
const show = ref(ALL);
const flaggedCount = computed(() => people.value.filter((p) => p.link?.flags.length).length);

// ── Search and grouping: through what is loaded ─────────────────────────────
const query = ref("");
const needle = computed(() => query.value.trim().toLowerCase());
const unitOf = (p: LinkedAccessPerson) => String(p.link?.unit?.number ?? p.unit ?? "").trim();
const shown = computed(() => {
  const q = needle.value;
  return people.value.filter((p) => {
    if (show.value === FLAGGED && !p.link?.flags.length) return false;
    if (!q) return true;
    const unit = unitOf(p);
    return [p.name, p.email, unit, unit ? `unit ${unit}` : "", p.link?.member?.name].some((s) => s?.toLowerCase().includes(q));
  });
});
/** Units in number order ("2" before "10", "10A" after "10"); no unit last. */
const groups = computed(() => {
  const by = new Map<string, LinkedAccessPerson[]>();
  for (const p of shown.value) {
    const unit = unitOf(p);
    by.set(unit, [...(by.get(unit) ?? []), p]);
  }
  return [...by]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })))
    .map(([unit, rows]) => ({ unit, rows: [...rows].sort((a, b) => a.name.localeCompare(b.name)) }));
});

async function load(more = false) {
  loading.value = true;
  error.value = null;
  try {
    const res = await api.people(more ? next.value : null);
    people.value = more ? [...people.value, ...res.people] : res.people;
    next.value = res.next;
    loadedOnce.value = true;
  } catch (e) {
    const err = connectionErrorOf(e, "People could not be loaded.");
    if (err.hidden) return emit("hidden");
    error.value = err;
  } finally {
    loading.value = false;
    void nextTick(readOnIfInView);
  }
}
onMounted(() => load());

// The end of the plain directory reads the next page; a search or "Needs a
// look" waits to be asked ("Load more").
const sentinel = ref<HTMLElement | null>(null);
const readsOn = computed(() => !!next.value && !needle.value && show.value === ALL && !error.value);
function readOnIfInView() {
  const el = sentinel.value;
  if (!el || !readsOn.value || loading.value) return;
  if (el.getBoundingClientRect().top < window.innerHeight + 300) void load(true);
}
useIntersectionObserver(sentinel, ([entry]) => entry?.isIntersecting && readOnIfInView(), { rootMargin: "300px" });

const unitPath = (p: LinkedAccessPerson) => (props.admin && p.link?.unit?.id ? buildOrgPath(`/admin/units/${p.link.unit.id}`) : null);
/** The matched member's name, when it is not the name the door system uses. */
const memberAlias = (p: LinkedAccessPerson) => {
  const m = p.link?.member;
  return m?.name && m.name.trim().toLowerCase() !== p.name.trim().toLowerCase() ? m.name : null;
};
</script>

<template>
  <section class="space-y-4" aria-label="People" data-testid="access-people">
    <ConnectionsAccessRefusal v-if="error" :error="error" :admin="admin" @retry="load()" />
    <div v-else-if="!loadedOnce" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading people" /></div>
    <div v-else class="ios-card overflow-hidden">
      <header class="px-4 py-3 space-y-3 border-b t-border">
        <div class="flex items-center gap-2">
          <h2 class="type-section t-text">Resident directory</h2>
          <p class="ml-auto text-right type-meta t-text-muted leading-tight" data-testid="access-people-count">
            {{ shown.length }} of {{ people.length }} loaded
            <span class="block">Matched by unit number and email</span>
          </p>
        </div>
        <div v-if="people.length" class="grid gap-2 sm:flex sm:items-center">
          <div class="relative sm:flex-1 sm:min-w-0">
            <label class="sr-only" for="access-people-search">Search the directory</label>
            <Icon name="lucide:search" class="size-4 t-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <AppInput
              id="access-people-search"
              v-model="query"
              type="search"
              enterkeyhint="search"
              placeholder="Search by name or unit number"
              class="pl-9 rounded-full"
              data-testid="access-people-search"
            />
          </div>
          <Select v-model="show">
            <AppSelectTrigger class="w-full sm:w-52 rounded-full" aria-label="Show" data-testid="access-people-filter"><SelectValue /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="ALL">Everyone</SelectItem>
              <SelectItem :value="FLAGGED">Needs a look ({{ flaggedCount }})</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
      </header>

      <AppEmptyState v-if="!people.length" icon="lucide:users" title="Nobody yet" description="The door-access system lists nobody." size="sm" />
      <AppEmptyState
        v-else-if="!shown.length && needle"
        variant="search"
        icon="lucide:search"
        title="No residents found"
        :description="next ? 'Nobody loaded so far matches. Load more to check the rest.' : 'Nobody matches this search.'"
        size="sm"
      />
      <AppEmptyState
        v-else-if="!shown.length"
        icon="lucide:user-check"
        title="Nothing to look at"
        :description="next ? 'Nobody loaded so far needs a look. Load more to check the rest.' : 'Everyone the door lets in matches a member and unit.'"
        size="sm"
      />
      <div v-else :aria-busy="loading" data-testid="access-directory">
        <section v-for="g in groups" :key="g.unit || 'none'" :data-unit="g.unit || 'none'" :aria-label="g.unit ? `Unit ${g.unit}` : 'No unit'">
          <div class="px-4 py-2 flex items-center gap-3 t-bg-subtle border-b t-border">
            <component
              :is="unitPath(g.rows[0]!) ? NuxtLink : 'span'"
              :to="unitPath(g.rows[0]!) ?? undefined"
              class="directory-unit"
              :class="g.unit ? '' : 'directory-unit--none'"
              data-testid="access-person-unit"
            >{{ g.unit || "No unit" }}</component>
            <span class="h-px flex-1 bg-border" aria-hidden="true" />
            <span class="type-meta t-text-muted">{{ g.rows.length }}</span>
          </div>
          <ul class="divide-y border-b t-border">
            <li v-for="p in g.rows" :key="p.id" class="px-4 py-3 flex items-start gap-3" :data-person="p.id" :data-flags="p.link?.flags.join(' ') || undefined">
              <div class="min-w-0 flex-1 space-y-1">
                <p class="text-sm font-semibold t-text truncate">{{ p.name }}</p>
                <p v-if="p.email" class="text-xs t-text-muted truncate">{{ p.email }}</p>
                <p v-if="p.link?.matchedBy === 'email'" class="text-xs t-text-muted flex items-center gap-1" data-testid="access-person-member">
                  <Icon name="lucide:user-check" class="size-3.5 shrink-0" aria-hidden="true" />
                  <span class="truncate">Member in HOA Connect<template v-if="memberAlias(p)"> as {{ memberAlias(p) }}</template></span>
                </p>
                <ul v-if="p.link?.flags.length" class="space-y-0.5" aria-label="Needs a look">
                  <li v-for="f in p.link.flags" :key="f" class="type-meta flex items-center gap-1 font-medium text-warning" :data-flag="f">
                    <Icon name="lucide:circle-alert" class="size-3.5 shrink-0" aria-hidden="true" />{{ accessLinkFlagText(f, p.link) }}
                  </li>
                </ul>
              </div>
              <span class="type-meta shrink-0 inline-flex items-center gap-1.5" data-testid="access-person-state">
                <span class="status-dot" :class="{ 'status-dot--ok': p.active }" aria-hidden="true" />{{ p.active ? "Active" : "Suspended" }}
              </span>
            </li>
          </ul>
        </section>
      </div>

      <div v-if="next" ref="sentinel" class="p-4 flex justify-center">
        <span v-if="readsOn && loading" class="spinner-ios" role="status" aria-label="Loading more people" />
        <AppButton v-else variant="outline" :disabled="loading" @click="load(true)">{{ loading ? "Loading…" : "Load more" }}</AppButton>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* The unit a group of residents lives in: the directory's heading chip. */
.directory-unit {
  min-width: 3.5rem;
  padding: 0.125rem 0.75rem;
  border-radius: 9999px;
  text-align: center;
  font-size: 0.8125rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  background: var(--primary);
  color: var(--primary-foreground);
}
.directory-unit--none {
  background: var(--muted);
  color: var(--muted-foreground);
}
a.directory-unit:hover {
  opacity: 0.85;
}
</style>
