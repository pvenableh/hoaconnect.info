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

const people = ref<LinkedAccessPerson[]>([]);
const next = ref<string | null>(null);
const loading = ref(false);
const loadedOnce = ref(false);
const error = ref<ConnectionError | null>(null);

const ALL = "all";
const FLAGGED = "flagged";
const show = ref(ALL);
const flaggedCount = computed(() => people.value.filter((p) => p.link?.flags.length).length);
const shown = computed(() => (show.value === FLAGGED ? people.value.filter((p) => p.link?.flags.length) : people.value));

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
  }
}
onMounted(() => load());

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
    <template v-else>
      <div v-if="people.length" class="flex flex-wrap items-center gap-2">
        <Select v-model="show">
          <AppSelectTrigger class="w-full sm:w-56 rounded-full" aria-label="Show" data-testid="access-people-filter"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">Everyone</SelectItem>
            <SelectItem :value="FLAGGED">Needs a look ({{ flaggedCount }})</SelectItem>
          </AppSelectContent>
        </Select>
        <p class="text-xs t-text-muted sm:ml-auto">Matched to units and members by unit number and email.</p>
      </div>

      <div v-if="!people.length" class="ios-card">
        <AppEmptyState icon="lucide:users" title="Nobody yet" description="The door-access system lists nobody." size="sm" />
      </div>
      <div v-else-if="!shown.length" class="ios-card">
        <AppEmptyState
          icon="lucide:user-check"
          title="Nothing to look at"
          :description="next ? 'Nobody loaded so far needs a look. Load more to check the rest.' : 'Everyone the door lets in matches a member and unit.'"
          size="sm"
        />
      </div>
      <ul v-else class="ios-card divide-y" :aria-busy="loading">
        <li v-for="p in shown" :key="p.id" class="px-4 py-3 flex items-start gap-3" :data-person="p.id" :data-flags="p.link?.flags.join(' ') || undefined">
          <div class="min-w-0 flex-1 space-y-1">
            <p class="text-sm font-medium t-text truncate">{{ p.name }}</p>
            <p class="text-xs t-text-muted truncate">
              <template v-if="p.link?.unit">
                <NuxtLink v-if="unitPath(p)" :to="unitPath(p)!" class="underline-offset-2 hover:underline" data-testid="access-person-unit">Unit {{ p.link.unit.number }}</NuxtLink>
                <span v-else data-testid="access-person-unit">Unit {{ p.link.unit.number }}</span>
              </template>
              <template v-else-if="p.unit">Unit {{ p.unit }}</template>
              <template v-if="(p.link?.unit || p.unit) && p.email"> · </template>
              <template v-if="p.email">{{ p.email }}</template>
            </p>
            <p v-if="p.link?.matchedBy === 'email'" class="text-xs t-text-muted flex items-center gap-1" data-testid="access-person-member">
              <Icon name="lucide:user-check" class="size-3.5 shrink-0" aria-hidden="true" />
              <span class="truncate">Member in HOA Connect<template v-if="memberAlias(p)"> as {{ memberAlias(p) }}</template></span>
            </p>
            <ul v-if="p.link?.flags.length" class="space-y-0.5" aria-label="Needs a look">
              <li
                v-for="f in p.link.flags"
                :key="f"
                class="type-meta flex items-center gap-1 font-medium text-warning"
                :data-flag="f"
              >
                <Icon name="lucide:circle-alert" class="size-3.5 shrink-0" aria-hidden="true" />{{ accessLinkFlagText(f, p.link) }}
              </li>
            </ul>
          </div>
          <span class="type-meta shrink-0 inline-flex items-center gap-1.5" data-testid="access-person-state">
            <span class="status-dot" :class="{ 'status-dot--ok': p.active }" aria-hidden="true" />{{ p.active ? "Active" : "Suspended" }}
          </span>
        </li>
      </ul>
      <div v-if="next" class="flex justify-center">
        <AppButton variant="outline" :disabled="loading" @click="load(true)">{{ loading ? "Loading…" : "Load more" }}</AppButton>
      </div>
    </template>
  </section>
</template>
