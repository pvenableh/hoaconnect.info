<script setup lang="ts">
/**
 * Who can see and check the books (docs/spec-month-close.md §7; package Y.3).
 * One list of people and groups, each with five plain switches; a starting-point picker per row
 * (board member, treasurer, manager, accountant, adviser, committee). Changes save as you flip them.
 * GET/POST /api/org/ledger/oversight decide who may open this (an admin or a board member; 404 with
 * FUND_LEDGER off). An accountant or an adviser sees only name, unit and balance of owners.
 */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import { OVERSIGHT_GRANTS, type OversightGrantName } from "#core/shared/ledger/close/grants";
import { GRANT_WORDS, NAMED_SETS, withBooksView } from "#core/shared/ledger/close/oversight-settings";
import type { OversightView, OversightHolder } from "#core/server/utils/oversight";

definePageMeta({ middleware: ["nav-gate", "subscription"], layout: "auth" });

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();

const { data, status, error, refresh } = await useAsyncData(
  () => `oversight-${selectedOrgId.value}`,
  () => (selectedOrgId.value ? $fetch<OversightView>("/api/org/ledger/oversight", { query: { orgId: selectedOrgId.value } }) : Promise.resolve(null)),
  { server: false, watch: [selectedOrgId] },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
watch(error, (e) => {
  if ((e as { statusCode?: number } | null)?.statusCode === 404) showError({ statusCode: 404, statusMessage: "Page not found" });
});

const saving = useSaving();
const post = (body: Record<string, unknown>, _key: string) =>
  saving.run(async () => {
    try {
      await $fetch("/api/org/ledger/oversight", { method: "POST", body: { orgId: selectedOrgId.value, ...body } });
      await refresh();
    } catch (e) {
      toast.error(failureReason(e, "Couldn't save that. Try again."));
    }
  });
const holderKey = (h: Pick<OversightHolder, "kind" | "id">) => (h.kind === "person" ? { member: h.id } : { group: h.id });

function toggle(h: OversightHolder, grant: OversightGrantName, on: boolean) {
  const next = on ? [...h.grants, grant] : h.grants.filter((g) => g !== grant);
  // Turning off "see the books" turns off everything that needs it.
  const wanted = on ? withBooksView(next) : grant === "books_view" ? [] : next;
  return post({ action: "set", ...holderKey(h), grants: wanted }, `${h.kind}-${h.id}`);
}
function applySet(h: OversightHolder, key: string) {
  const s = NAMED_SETS.find((x) => x.key === key);
  if (!s) return;
  return post({ action: "set", ...holderKey(h), grants: [...s.grants], preset: s.key }, `${h.kind}-${h.id}`);
}

const addWho = ref("");
const addSet = ref("adviser");
async function addPerson() {
  const s = NAMED_SETS.find((x) => x.key === addSet.value);
  if (!addWho.value || !s) return;
  await post({ action: "set", member: addWho.value, grants: [...s.grants], preset: s.key }, "add");
  addWho.value = "";
}

const groupName = ref("");
const groupPeople = ref<string[]>([]);
const allPeople = computed(() => [...(data.value?.holders.filter((h) => h.kind === "person").map((h) => ({ id: h.id, name: h.name })) ?? []), ...(data.value?.candidates ?? [])].sort((a, b) => a.name.localeCompare(b.name)));
async function makeGroup() {
  if (!groupName.value.trim()) return;
  await post({ action: "make_group", name: groupName.value, members: groupPeople.value }, "group");
  groupName.value = "";
  groupPeople.value = [];
}
function setMembers(h: OversightHolder, id: string, on: boolean) {
  const have = (h.members ?? []).map((m) => m.id);
  return post({ action: "group_members", group: h.id, members: on ? [...have, id] : have.filter((x) => x !== id) }, `group-${h.id}`);
}
const selectClass = "px-3 py-2 border rounded-md bg-background text-sm";
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-4">
      <AppPageHeader title="Who can see and check the books" description="Give each person only the parts they need." :back-to="buildOrgPath('/finances')" back-label="Finances" />

      <div v-if="pending && !data" class="py-16 flex justify-center">
        <span class="spinner-ios" role="status" aria-label="Loading" />
      </div>
      <div v-else-if="(error && !pending) || !data" class="ios-card">
        <AppEmptyState icon="lucide:key-round" title="This isn't available" :description="failureReason(error, 'Check your connection and try again.')" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try again</AppButton></template>
        </AppEmptyState>
      </div>

      <template v-else>
        <section class="ios-card p-4 space-y-1">
          <p class="type-body">The person who checks a month can't also sign it off, and the person who types a year-end entry can't approve it. That holds for everyone.</p>
          <p class="type-meta">An accountant or an adviser sees owners' names, units and balances, and nothing more about them.</p>
          <p v-if="data.usingDefaults" class="type-meta" data-testid="oversight-defaults">These are the starting choices: board members see the books and sign off a month; the Treasurer also checks a month and does year-end entries; a manager with billing checks a month. Change any switch to make them your own.</p>
        </section>

        <section v-for="h in data.holders" :key="`${h.kind}-${h.id}`" class="ios-card p-4 space-y-3" :aria-label="h.name" :data-testid="`holder-${h.kind}-${h.id}`">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 class="type-card">{{ h.name }}</h2>
              <p v-if="h.title" class="type-meta">{{ h.title }}</p>
            </div>
            <label class="flex items-center gap-2 text-sm t-text-muted">
              Starting point
              <select :class="selectClass" :value="h.set ?? ''" :disabled="saving.is()" :data-testid="`set-${h.id}`" @change="applySet(h, ($event.target as HTMLSelectElement).value)">
                <option value="" disabled>Custom</option>
                <option v-for="s in NAMED_SETS" :key="s.key" :value="s.key">{{ s.label }}</option>
              </select>
            </label>
          </div>
          <ul class="space-y-2">
            <li v-for="g in OVERSIGHT_GRANTS" :key="g" class="flex items-start justify-between gap-3">
              <div>
                <p class="type-body">{{ GRANT_WORDS[g].label }}</p>
                <p class="type-meta">{{ GRANT_WORDS[g].help }}</p>
              </div>
              <AppSwitch :model-value="h.grants.includes(g)" :disabled="saving.is()" :aria-label="`${GRANT_WORDS[g].label}: ${h.name}`" :data-testid="`grant-${h.id}-${g}`" @update:model-value="(v: boolean) => toggle(h, g, v)" />
            </li>
          </ul>
          <div v-if="h.kind === 'group'" class="space-y-1">
            <p class="type-micro">Who is in this group</p>
            <label v-for="p in allPeople" :key="p.id" class="flex items-center gap-2 text-sm">
              <input type="checkbox" :checked="h.members?.some((m) => m.id === p.id)" :disabled="saving.is()" @change="setMembers(h, p.id, ($event.target as HTMLInputElement).checked)" />
              {{ p.name }}
            </label>
            <AppButton variant="outline" size="sm" @click="post({ action: 'end_group', group: h.id }, `group-${h.id}`)">End this group</AppButton>
          </div>
        </section>

        <section v-if="data.history?.length" class="ios-card p-4 space-y-2" aria-label="Recent changes" data-testid="oversight-history">
          <h2 class="type-card">Recent changes</h2>
          <ul class="space-y-1">
            <li v-for="(h, n) in data.history" :key="n" class="type-meta">{{ h.text }}</li>
          </ul>
        </section>

        <section class="ios-card p-4 space-y-3" aria-label="Add someone" data-testid="oversight-add">
          <h2 class="type-card">Add someone</h2>
          <p class="type-meta">An accountant, a bookkeeper, or an owner who will look over the books. They need to be a member first.</p>
          <div class="flex flex-wrap items-center gap-2">
            <select v-model="addWho" :class="selectClass" aria-label="Person" data-testid="add-who">
              <option value="" disabled>Pick a person</option>
              <option v-for="c in data.candidates" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
            <select v-model="addSet" :class="selectClass" aria-label="Starting point" data-testid="add-set">
              <option v-for="s in NAMED_SETS.filter((x) => x.key !== 'committee')" :key="s.key" :value="s.key">{{ s.label }}</option>
            </select>
            <AppButton :saving="saving.is()" :disabled="!addWho" data-testid="add-go" @click="addPerson">Add</AppButton>
          </div>
        </section>

        <section class="ios-card p-4 space-y-3" aria-label="Make a group" data-testid="oversight-group">
          <h2 class="type-card">Make a committee</h2>
          <p class="type-meta">A group holds the same switches together. Each person is still judged on their own: one person can't both check and sign off.</p>
          <input v-model="groupName" :class="selectClass" class="w-full" placeholder="Finance committee" aria-label="Name" data-testid="group-name" />
          <label v-for="p in allPeople" :key="p.id" class="flex items-center gap-2 text-sm">
            <input v-model="groupPeople" type="checkbox" :value="p.id" />
            {{ p.name }}
          </label>
          <AppButton :saving="saving.is()" :disabled="!groupName.trim()" data-testid="group-make" @click="makeGroup">Make the committee</AppButton>
        </section>
      </template>
    </PageContainer>
  </div>
</template>
