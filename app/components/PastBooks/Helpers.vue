<!--
  Helpers — Past Years' Helpers section (docs/spec-past-books.md §15 PB.11):
  who has been given time-limited access to the worksheet, until when, and the
  grant itself. Only an active member can be granted (invited, accepted and
  active first); a grant invites and emails no one. The warning that a helper
  sees other owners' payments is acknowledged before each grant. Renew gives
  60 more days from today; Take Back ends it at once. The board's switch lets
  property managers grant too (off unless set).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf, fdate } from "~/components/Bank/bank";
import { HELPER_LEVEL_TEXT, MAX_HELPER_DAYS, type HelperLevel } from "#core/shared/bank/past-helpers";

interface Grant {
  id: string;
  memberId: string | null;
  name: string;
  level: HelperLevel;
  levelText: string;
  status: "active" | "expired" | "revoked" | "inactive_member";
  expiresAt: string | null;
  grantedBy: string | null;
  grantedAt: string | null;
  renewedAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
}
interface HelpersAnswer {
  ready: boolean;
  warning: string;
  defaultDays: number;
  managersMayGrant: boolean;
  canSetManagers: boolean;
  grants: Grant[];
  members: Array<{ id: string; name: string }>;
}

const props = defineProps<{ orgId: string }>();
const { confirm } = useConfirm();

const data = ref<HelpersAnswer | null>(null);
const failed = ref("");
const saving = useSaving();
/** Renew, Take Back and the managers switch, each on its own. */
const rowSaving = useSaving({ rows: true });
const grantOpen = ref(false);
const form = reactive({ memberId: "", level: "read_note" as HelperLevel, days: 60, acknowledged: false });
const grantError = ref("");

async function load() {
  failed.value = "";
  try {
    data.value = await $fetch<HelpersAnswer>("/api/org/past-books/helpers", { query: { orgId: props.orgId } });
  } catch (e) {
    failed.value = errorOf(e);
  }
}
watch(() => props.orgId, load, { immediate: true });

const day = (iso: string | null) => (iso ? fdate(iso.slice(0, 10)) : "");
const statusOf = (g: Grant) => {
  if (g.status === "active") return { tone: "good" as const, label: `Until ${day(g.expiresAt)}` };
  if (g.status === "revoked") return { tone: "neutral" as const, label: `Taken back ${day(g.revokedAt)}${g.revokedBy ? ` by ${g.revokedBy}` : ""}` };
  if (g.status === "inactive_member") return { tone: "warn" as const, label: "No longer an active member" };
  return { tone: "neutral" as const, label: `Ended ${day(g.expiresAt)}` };
};
const open = computed(() => (data.value?.grants ?? []).filter((g) => g.status === "active"));
const past = computed(() => (data.value?.grants ?? []).filter((g) => g.status !== "active"));
const helping = computed(() => new Set(open.value.map((g) => g.memberId)));
const choosable = computed(() => (data.value?.members ?? []).filter((m) => !helping.value.has(m.id)));

function startGrant() {
  Object.assign(form, { memberId: "", level: "read_note", days: data.value?.defaultDays ?? 60, acknowledged: false });
  grantError.value = "";
  grantOpen.value = true;
}

async function grant() {
  if (!form.memberId || !form.acknowledged) return;
  await saving.run(async () => {
    grantError.value = "";
    try {
      await $fetch("/api/org/past-books/helpers", { method: "POST", body: { orgId: props.orgId, memberId: form.memberId, level: form.level, days: form.days, acknowledged: true } });
      toast.success("Access granted");
      grantOpen.value = false;
      await load();
    } catch (e) {
      grantError.value = errorOf(e);
    }
  });
}

const renew = (g: Grant) =>
  rowSaving.run(
    g.id,
    async () => {
      try {
        await $fetch(`/api/org/past-books/helpers/${encodeURIComponent(g.id)}/renew`, { method: "POST", body: { orgId: props.orgId } });
        toast.success(`${g.name}'s access renewed`);
        await load();
      } catch (e) {
        toast.error(errorOf(e));
      }
    },
    { button: "renew" },
  );

async function revoke(g: Grant) {
  const ok = await confirm({ title: `Take back ${g.name}'s access?`, body: "It ends at once. Their notes and suggestions stay.", confirmLabel: "Take Back Access", destructive: true });
  if (!ok) return;
  await rowSaving.run(
    g.id,
    async () => {
      try {
        await $fetch(`/api/org/past-books/helpers/${encodeURIComponent(g.id)}/revoke`, { method: "POST", body: { orgId: props.orgId } });
        toast.success("Access taken back");
        await load();
      } catch (e) {
        toast.error(errorOf(e));
      }
    },
    { button: "revoke" },
  );
}

const setManagers = (on: boolean) =>
  rowSaving.run(
    "managers",
    async () => {
      try {
        await $fetch("/api/org/past-books/helpers/settings", { method: "PATCH", body: { orgId: props.orgId, managersMayGrant: on } });
        if (data.value) data.value.managersMayGrant = on;
      } catch (e) {
        toast.error(errorOf(e));
      }
    },
    { choice: on },
  );

const selectClass = "w-full px-3 py-2 border rounded-md bg-background";
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-4" aria-labelledby="past-helpers" data-testid="past-helpers">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0 space-y-1">
        <h2 id="past-helpers" class="type-card t-text">Helpers</h2>
        <p class="text-sm t-text-muted">Someone who knows the old books, such as a former treasurer, can read past years and leave notes for a while. They never see live money.</p>
      </div>
      <AppButton v-if="data?.ready" size="sm" :disabled="!choosable.length" data-testid="helper-grant-open" @click="startGrant">Add a Helper</AppButton>
    </div>

    <p v-if="failed" class="text-sm text-destructive" role="alert">{{ failed }}</p>
    <div v-else-if="!data" class="py-6 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading helpers" /></div>
    <p v-else-if="!data.ready" class="text-sm t-text-muted" data-testid="helpers-not-ready">Helpers are not set up for this community yet.</p>
    <template v-else>
      <AppEmptyState v-if="!data.grants.length" icon="lucide:user-plus" title="No helpers" description="Only an active member can be a helper. Invite them first if they are not." size="sm" />
      <ul v-if="open.length" class="divide-y" data-testid="helpers-open">
        <li v-for="g in open" :key="g.id" class="py-3 flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0 space-y-0.5">
            <p class="text-sm t-text">{{ g.name }} · {{ g.levelText }}</p>
            <AppStatusDot :tone="statusOf(g).tone" :label="statusOf(g).label" />
            <p v-if="g.grantedBy" class="text-xs t-text-muted">Granted by {{ g.grantedBy }}<template v-if="g.grantedAt"> on {{ day(g.grantedAt) }}</template></p>
          </div>
          <div class="flex gap-2">
            <AppButton size="sm" variant="outline" class="min-h-11 sm:min-h-0" :saving="rowSaving.is(g.id, 'renew')" :disabled="rowSaving.is(g.id)" data-testid="helper-renew" @click="renew(g)">Renew</AppButton>
            <AppButton size="sm" variant="ghost" class="min-h-11 sm:min-h-0" :saving="rowSaving.is(g.id, 'revoke')" :disabled="rowSaving.is(g.id)" data-testid="helper-revoke" @click="revoke(g)">Take Back</AppButton>
          </div>
        </li>
      </ul>
      <details v-if="past.length" class="text-sm">
        <summary class="cursor-pointer t-text">{{ past.length }} ended</summary>
        <ul class="mt-2 space-y-1">
          <li v-for="g in past" :key="g.id" class="flex flex-wrap items-center gap-x-3">
            <span class="t-text">{{ g.name }} · {{ g.levelText }}</span>
            <AppStatusDot :tone="statusOf(g).tone" :label="statusOf(g).label" />
          </li>
        </ul>
      </details>
      <div v-if="data.canSetManagers" class="flex items-center justify-between gap-3 pt-2">
        <Label for="managersMayGrantHelpers">Let property managers add helpers</Label>
        <AppSwitch id="managersMayGrantHelpers" :model-value="rowSaving.choice('managers', data.managersMayGrant)" :disabled="rowSaving.is('managers')" data-testid="helpers-managers-switch" @update:model-value="setManagers" />
      </div>
    </template>

    <AppBottomSheet :open="grantOpen" title="Add a helper" :detents="['large']" @update:open="(v: boolean) => (grantOpen = v)">
      <form :ref="saving.root" class="space-y-4" data-testid="helper-grant-form" @submit.prevent="grant">
        <div class="space-y-1">
          <Label for="helper-member">Member</Label>
          <select id="helper-member" v-model="form.memberId" :class="selectClass" data-testid="helper-member">
            <option value="">Choose an active member</option>
            <option v-for="m in choosable" :key="m.id" :value="m.id">{{ m.name }}</option>
          </select>
          <p class="text-xs t-text-muted">Not listed? Invite them first. Once they have accepted, they show here.</p>
        </div>
        <div class="space-y-1">
          <Label for="helper-level">They may</Label>
          <select id="helper-level" v-model="form.level" :class="selectClass" data-testid="helper-level">
            <option value="read_note">{{ HELPER_LEVEL_TEXT.read_note }}</option>
            <option value="suggest">{{ HELPER_LEVEL_TEXT.suggest }} (an officer or an admin confirms)</option>
          </select>
        </div>
        <div class="space-y-1">
          <Label for="helper-days">For how many days</Label>
          <input id="helper-days" v-model.number="form.days" type="number" min="1" :max="MAX_HELPER_DAYS" :class="selectClass" data-testid="helper-days">
        </div>
        <p class="text-sm text-warning" data-testid="helper-warning">{{ data?.warning }}</p>
        <label class="flex items-start gap-2 text-sm t-text">
          <input v-model="form.acknowledged" type="checkbox" class="mt-1" data-testid="helper-ack">
          I understand they will see other owners' payments.
        </label>
        <p v-if="grantError" class="text-sm text-destructive" role="alert">{{ grantError }}</p>
      </form>
      <template #footer>
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="ghost" @click="grantOpen = false">Cancel</AppButton>
          <AppButton type="button" :saving="saving.is()" :disabled="!form.memberId || !form.acknowledged" data-testid="helper-grant" @click="grant">Grant Access</AppButton>
        </div>
      </template>
    </AppBottomSheet>
  </section>
</template>
