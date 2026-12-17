<!--
  SettingsAiAccess — Setup › Features, under the Assistant switches
  (docs/plan-ai-access.md §4 P3). Who may use each AI surface: a row per
  surface with group chips and a live "reaches N people", then the people, each
  with what they can use and why, and an override.

  A chip saves at once. A locked or off surface shows its state and no
  controls. The counts are the server's resolver run here over the same people,
  so they follow a change at once. Renders nothing for anyone the route
  refuses (not an admin or the billing account owner).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import MembersAiAccessLines from "~/components/Members/AiAccessLines.vue";
import MembersAiAccessSheet from "~/components/Members/AiAccessSheet.vue";
import {
  AI_SURFACES,
  AI_SURFACE_FEATURE,
  groupsForSurface,
  type AiGroup,
  type AiOrg,
  type AiPolicy,
  type AiSurface,
} from "#core/shared/ai/access";
import { AI_GROUP_LABELS, AI_SURFACE_LABELS, reachOf, type AiPerson } from "#core/shared/ai/people";
import { useAiMemory } from "#core/app/composables/useAiMemory";
import { featureState } from "#core/shared/features/feature-state";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  orgId: string;
  /** The community's switches and operator locks, as the switches above show them. */
  modules: Record<string, unknown>;
  locks: Record<string, { reason: string }>;
}>();

interface View {
  policy: AiPolicy;
  improveOptIn: boolean;
  counts: Record<AiGroup, number>;
  people: AiPerson[];
  walletCredits: number | null;
}
const view = ref<View | null>(null);
const failed = ref(false);
const refused = ref(false);

async function load() {
  failed.value = false;
  try {
    const read = await $fetch<View>("/api/org/ai-access", { query: { orgId: props.orgId } });
    // A choice made while this was read is not in it: read again after that one.
    if (waiting && view.value) reread = true;
    else view.value = read;
  } catch (e: any) {
    if (e?.statusCode === 403) refused.value = true;
    else failed.value = true;
  }
}
onMounted(load);
watch(() => props.orgId, () => {
  view.value = null;
  refused.value = false;
  load();
});

const org = computed<AiOrg>(() => ({ modules: props.modules, feature_locks: props.locks, ai_access: view.value?.policy }));

const surfaces = computed(() =>
  AI_SURFACES.map((key) => {
    const state = featureState(org.value, AI_SURFACE_FEATURE[key]);
    let off = "";
    if (state.state === "locked") off = `Locked by HOA Connect: ${state.reason || "Not available for this community."}`;
    else if (state.state === "off") off = state.via ? "Off while the Assistant is off." : "Off. Turn its switch on above to choose who.";
    return { key, ...AI_SURFACE_LABELS[key], off };
  }),
);

const chosen = (surface: AiSurface, group: AiGroup) => !!view.value?.policy.audiences[surface].includes(group);
const reaches = (surface: AiSurface) => {
  const n = view.value ? reachOf(surface, org.value, view.value.people) : 0;
  return `Reaches ${n} ${n === 1 ? "person" : "people"}`;
};

// Saves go one after another: each PATCH merges onto what is stored, so two at
// once could drop one surface's change.
let queue: Promise<unknown> = Promise.resolve();
let waiting = 0;
let reread = false;
type Change = { audiences?: Partial<Record<AiSurface, AiGroup[]>>; member_monthly_credits?: number | null; ai_improve_opt_in?: boolean };
/** Sends one change in its turn; false when it was refused (and said so). */
function send(change: Change, failed: string): Promise<boolean> {
  const orgId = props.orgId;
  waiting++;
  const sent = queue.then(async () => {
    try {
      await $fetch("/api/org/ai-access", { method: "PATCH", body: { orgId, ...change } });
      return true;
    } catch (e: any) {
      toast.error(failureReason(e, failed));
      reread = true;
      return false;
    }
  });
  // After a refusal the page shows what is stored, once nothing waits behind it:
  // reading sooner would flip back a choice that is still to be sent.
  queue = sent.then(async () => {
    waiting--;
    if (waiting || !reread) return;
    reread = false;
    await load();
  });
  return sent;
}
function toggle(surface: AiSurface, group: AiGroup) {
  const current = view.value;
  if (!current) return;
  const offered = groupsForSurface(surface);
  const next = offered.filter((g) => (g === group ? !chosen(surface, group) : chosen(surface, g)));
  view.value = { ...current, policy: { ...current.policy, audiences: { ...current.policy.audiences, [surface]: next } } };
  void send({ audiences: { [surface]: next } }, "Could not save who can use it");
}

// ── Per-person monthly limit ────────────────────────────────────────────────
const capInput = ref("");
watch(
  () => view.value?.policy.member_monthly_credits,
  (cap) => (capInput.value = cap == null ? "" : String(cap)),
  { immediate: true },
);
const walletLine = computed(() =>
  view.value?.walletCredits == null ? "" : `The community has ${view.value.walletCredits.toLocaleString("en-US")} credits.`,
);
const saving = useSaving();
async function saveCap() {
  const current = view.value;
  if (!current) return;
  const text = String(capInput.value ?? "").trim();
  const cap = text === "" ? null : Number(text);
  if (cap !== null && (!Number.isInteger(cap) || cap < 0)) {
    toast.error("Enter a whole number of credits, or leave it empty for no limit.");
    return;
  }
  if (cap === current.policy.member_monthly_credits) return;
  await saving.run(async () => {
    if (!(await send({ member_monthly_credits: cap }, "Could not save the limit"))) return;
    if (view.value) view.value = { ...view.value, policy: { ...view.value.policy, member_monthly_credits: cap } };
    toast.success("Limit saved");
  });
}

// ── Help improve the assistant ──────────────────────────────────────────────
function setImprove(on: boolean) {
  const current = view.value;
  if (!current) return;
  view.value = { ...current, improveOptIn: on };
  void send({ ai_improve_opt_in: on }, "Could not save that");
}

// ── What it remembers (the community's switch) ─────────────────────────────
// Off means the assistant neither reads nor saves memories for anyone here. What
// is already saved stays, and people can still forget it from their account.
const memory = useAiMemory(computed(() => props.orgId));
onMounted(memory.load);
watch(() => props.orgId, memory.load);
const memorySaving = useSaving();
const setMemory = (on: boolean) =>
  memorySaving.run(async () => {
    try {
      await memory.setSwitch({ community: on });
    } catch (e) {
      toast.error(failureReason(e, "Could not save that"));
    }
  });

// Background learning: a recap of a quiet conversation and a nightly pass. The
// platform pays for it, under a daily ceiling in credits (1,000 credits = $1).
const backgroundSaving = useSaving();
const bgCapInput = ref("");
const syncBgCap = () => (bgCapInput.value = memory.background.value.cap == null ? "" : String(memory.background.value.cap));
watch(() => memory.background.value.cap, syncBgCap, { immediate: true });
const bgCapDollars = computed(() => {
  const n = bgCapInput.value.trim() === "" ? null : Number(bgCapInput.value);
  if (n == null || !Number.isFinite(n) || n < 0) return null;
  return `$${(n / 1000).toFixed(n % 10 === 0 ? 2 : 3)}`;
});
const bgCapLine = computed(() =>
  bgCapInput.value.trim() === ""
    ? "Empty means 40 credits a day for each active staff member."
    : Number(bgCapInput.value) === 0
      ? "0 stops it."
      : bgCapDollars.value
        ? `That is ${bgCapDollars.value} a day at most.`
        : "Use a whole number of credits.",
);
const setBackground = (on: boolean) =>
  backgroundSaving.run("switch", async () => {
    try {
      await memory.setSwitch({ background: on });
    } catch (e) {
      toast.error(failureReason(e, "Could not save that"));
    }
  });
const saveBgCap = () =>
  backgroundSaving.run("cap", async () => {
    const text = bgCapInput.value.trim();
    if (text !== "" && !/^\d+$/.test(text)) return void toast.error("Use a whole number of credits, or leave it empty.");
    try {
      await memory.setSwitch({ backgroundCap: text === "" ? null : Number(text) });
      toast.success("Saved");
    } catch (e) {
      toast.error(failureReason(e, "Could not save that"));
    }
  });

// ── People ─────────────────────────────────────────────────────────────────
const PAGE = 8;
const search = ref("");
const showAll = ref(false);
const matches = computed(() => {
  const q = search.value.trim().toLowerCase();
  const people = view.value?.people ?? [];
  return q ? people.filter((p) => `${p.name} ${p.detail}`.toLowerCase().includes(q)) : people;
});
const shown = computed(() => (showAll.value || search.value.trim() ? matches.value : matches.value.slice(0, PAGE)));

const editing = ref<AiPerson | null>(null);
const sheetOpen = ref(false);
function edit(person: AiPerson) {
  editing.value = person;
  sheetOpen.value = true;
}
function onSaved(person: AiPerson) {
  if (!view.value) return;
  view.value = { ...view.value, people: view.value.people.map((p) => (p.id === person.id ? person : p)) };
  editing.value = person;
}
</script>

<template>
  <div v-if="!refused" class="space-y-6" data-testid="ai-access">
    <section class="space-y-2" aria-labelledby="ai-access-who">
      <div class="px-4">
        <h2 id="ai-access-who" class="type-meta">Who can use the assistant</h2>
      </div>
      <p v-if="failed" class="type-meta px-4">
        Couldn't load who can use the assistant.
        <AppButton variant="link" size="sm" class="h-auto p-0" @click="load">Try again</AppButton>
      </p>
      <p v-else-if="!view" class="type-meta px-4">Loading…</p>
      <AppGroupedList v-else as="ul">
        <li v-for="s in surfaces" :key="s.key" class="ai-access__row space-y-2" :data-surface="s.key">
          <div class="space-y-0.5">
            <p class="type-card">{{ s.label }}</p>
            <p class="type-meta">{{ s.description }}</p>
          </div>
          <p v-if="s.off" class="type-meta" data-surface-state>{{ s.off }}</p>
          <template v-else>
            <div class="flex flex-wrap gap-1.5" role="group" :aria-label="`Who can use ${s.label}`">
              <ActionButton
                v-for="g in groupsForSurface(s.key)"
                :key="g"
                size="md"
                :pressed="chosen(s.key, g)"
                :icon="chosen(s.key, g) ? 'lucide:check' : undefined"
                :data-group="g"
                @click="toggle(s.key, g)"
              >
                {{ AI_GROUP_LABELS[g] }} {{ view.counts[g] }}
              </ActionButton>
            </div>
            <p class="type-meta" aria-live="polite" data-reach>{{ reaches(s.key) }}</p>
          </template>
        </li>
      </AppGroupedList>
      <p class="type-meta px-4">Admins always have access. No choice here gives anyone more than their role allows.</p>
    </section>

    <section v-if="view" class="space-y-2" aria-labelledby="ai-access-limit">
      <div class="px-4">
        <h2 id="ai-access-limit" class="type-meta">Monthly limit per person</h2>
      </div>
      <form :ref="saving.root" class="flex items-center gap-2" data-testid="ai-access-cap" @submit.prevent="saveCap">
        <AppInput v-model="capInput" type="number" min="0" step="1" inputmode="numeric" placeholder="No limit" aria-label="Credits one person may use each month" class="max-w-48" />
        <AppButton type="submit" variant="outline" :saving="saving.is()">Save</AppButton>
      </form>
      <p class="type-meta px-4">
        Credits one person can use in a month. After that they get search instead. {{ walletLine }}
      </p>
    </section>

    <!-- How much the assistant does on its own: the same dial the panel's review queue carries. -->
    <section v-if="view" class="space-y-2" aria-labelledby="ai-access-dial" data-testid="ai-access-dial">
      <div class="px-4">
        <h2 id="ai-access-dial" class="type-meta">What it does on its own</h2>
      </div>
      <AiTrustDial :org-id="orgId" can-edit />
    </section>

    <section v-if="view && memory.canSwitchCommunity.value" class="space-y-2" aria-labelledby="ai-access-memory" data-testid="ai-access-memory">
      <AppGroupedList>
        <div class="ai-access__row flex items-center justify-between gap-3">
          <div class="min-w-0 space-y-0.5">
            <p id="ai-access-memory" class="type-card">What the assistant remembers</p>
            <p class="type-meta">
              Lets the assistant keep notes for the board and for each person, and use them in later conversations. Off, it neither reads nor saves any. Notes already kept stay until someone forgets them.
            </p>
          </div>
          <AppSwitch
            :model-value="memory.switches.value.community"
            :disabled="memorySaving.is()"
            aria-labelledby="ai-access-memory"
            data-memory-community
            @update:model-value="setMemory"
          />
        </div>
        <div class="ai-access__row space-y-2" data-testid="ai-access-background">
          <div class="flex items-center justify-between gap-3">
            <div class="min-w-0 space-y-0.5">
              <p id="ai-access-background" class="type-card">Learning in the background</p>
              <p class="type-meta">
                After a conversation goes quiet, and once a night, the assistant may keep a short recap and a few lasting facts. HOA Connect pays for it, not your credits. The same rules apply: nothing about a resident, nothing secret.
              </p>
            </div>
            <AppSwitch
              :model-value="memory.background.value.enabled"
              :disabled="backgroundSaving.is()"
              aria-labelledby="ai-access-background"
              data-memory-background
              @update:model-value="setBackground"
            />
          </div>
          <form :ref="backgroundSaving.root" class="space-y-1" data-testid="ai-access-background-cap" @submit.prevent="saveBgCap">
            <div class="flex items-center gap-2">
              <AppInput v-model="bgCapInput" type="number" min="0" max="100000" step="1" inputmode="numeric" placeholder="Default" aria-label="Credits the assistant may use each day for background learning" class="max-w-48" />
              <AppButton type="submit" variant="outline" :saving="backgroundSaving.is('cap')">Save Limit</AppButton>
            </div>
            <p class="type-meta" data-bg-cap-line>Credits a day, 1,000 credits = $1. {{ bgCapLine }}</p>
          </form>
        </div>
      </AppGroupedList>
    </section>

    <section v-if="view" class="space-y-2" aria-labelledby="ai-access-improve">
      <AppGroupedList>
        <div class="ai-access__row flex items-center justify-between gap-3" data-testid="ai-access-improve">
          <div class="min-w-0 space-y-0.5">
            <p id="ai-access-improve" class="type-card">Help improve the assistant</p>
            <p class="type-meta">Lets HOA Connect keep assistant questions and answers to improve it. Off keeps only usage counts.</p>
          </div>
          <AppSwitch :model-value="view.improveOptIn" aria-label="Help improve the assistant" @update:model-value="setImprove" />
        </div>
      </AppGroupedList>
    </section>

    <section v-if="view" class="space-y-2" aria-labelledby="ai-access-people">
      <div class="px-4">
        <h2 id="ai-access-people" class="type-meta">People</h2>
      </div>
      <AppInput v-model="search" type="search" placeholder="Search people" aria-label="Search people" data-testid="ai-access-search" />
      <AppGroupedList as="ul" :empty="!matches.length" empty-icon="lucide:users" empty-title="No one found">
        <li v-for="p in shown" :key="p.id" class="ai-access__row flex items-start justify-between gap-3" :data-person="p.id">
          <div class="min-w-0 space-y-0.5">
            <p class="type-card">{{ p.name }}</p>
            <p v-if="p.detail || Object.keys(p.override).length" class="type-meta">
              {{ [p.detail, Object.keys(p.override).length && !p.admin ? "Has an override" : ""].filter(Boolean).join(" · ") }}
            </p>
            <MembersAiAccessLines :org="org" :person="p" />
          </div>
          <ActionButton v-if="!p.admin" :title="`Change access for ${p.name}`" hide-label="always" icon="lucide:ellipsis" circle data-person-change @click="edit(p)">
            Change
          </ActionButton>
        </li>
      </AppGroupedList>
      <AppButton v-if="!search.trim() && matches.length > PAGE" variant="link" size="sm" class="px-4" @click="showAll = !showAll">
        {{ showAll ? "Show fewer" : `Show all ${matches.length}` }}
      </AppButton>
    </section>

    <MembersAiAccessSheet v-model:open="sheetOpen" :org-id="orgId" :org="org" :person="editing" @saved="onSaved" />
  </div>
</template>

<style scoped>
.ai-access__row {
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
}
</style>
