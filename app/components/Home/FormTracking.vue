<script setup lang="ts">
/**
 * HomeFormTracking — the admin's and board's tracking list for forms to sign:
 * per open form, who has signed (with a signed-copy PDF) and who has not. The
 * server route checks the admin or board hat for this organization
 * (`/api/org/forms/pending`); a refusal renders nothing.
 */
const props = defineProps<{ organizationId: string | null | undefined; upgradePrompt?: boolean }>();

interface Tracked {
  id: string;
  title: string;
  dueDate: string | null;
  reached: number;
  signed: Array<{ memberId: string; name: string; signedAt: string; signedName: string }>;
  pending: Array<{ memberId: string; name: string; residency: string }>;
}
const { data } = await useAsyncData(
  () => `home-form-tracking-${props.organizationId}`,
  async () =>
    props.organizationId
      ? await $fetch<{ forms: Tracked[] }>("/api/org/forms/pending", { query: { orgId: props.organizationId } }).catch(() => ({ forms: [] }))
      : { forms: [] },
  { watch: [() => props.organizationId], server: false, default: () => ({ forms: [] as Tracked[] }) }
);
// Admin home only: a plan without forms to sign sees one quiet upgrade line.
const { data: access } = await useAsyncData(
  () => `home-form-access-${props.organizationId}`,
  async () =>
    props.upgradePrompt && props.organizationId
      ? await $fetch<{ allowed: boolean; message: string | null }>("/api/org/forms/access", { query: { orgId: props.organizationId } }).catch(() => null)
      : null,
  { watch: [() => props.organizationId], server: false, default: () => null }
);
const forms = computed(() => data.value?.forms ?? []);
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
// due_date is a date-only value: read it in UTC so Dec 10 is not shown as Dec 9.
const dueDay = (d: string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const openId = ref<string | null>(null);
const openForm = computed(() => forms.value.find((f) => f.id === openId.value) ?? null);
const sheetOpen = computed({
  get: () => openForm.value !== null,
  set: (v: boolean) => {
    if (!v) openId.value = null;
  },
});
const copyHref = (f: Tracked, memberId: string) => `/api/org/forms/${f.id}/signed-copy?orgId=${props.organizationId}&memberId=${memberId}`;
</script>

<template>
  <AppCard v-if="access && !access.allowed" class="mb-4 p-4" data-testid="home-form-upgrade">
    <h2 class="t-eyebrow">Forms to sign</h2>
    <p class="text-sm t-text-muted">{{ access.message }}</p>
    <NuxtLink to="/settings/subscription" class="text-sm font-medium underline underline-offset-4">See plans</NuxtLink>
  </AppCard>
  <div v-if="forms.length" class="space-y-3" data-testid="home-form-tracking">
    <h2 class="t-eyebrow">Forms to sign</h2>
    <AppGroupedList>
      <button
        v-for="f in forms"
        :key="f.id"
        type="button"
        class="flex w-full items-center gap-3 px-4 py-3 text-left"
        data-record-row
        data-testid="home-form-tracking-form"
        @click="openId = f.id"
      >
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm font-medium t-text">{{ f.title }}</span>
          <span class="block truncate text-sm t-text-muted">
            {{ f.pending.length ? `${f.pending.length} ${f.pending.length === 1 ? "has" : "have"} not signed` : "Everyone has signed" }}
            <!-- The count once, as the acknowledgment row says it; the sheet gives "N of M signed". -->
            <span v-if="f.dueDate"> · due {{ dueDay(f.dueDate) }}</span>
          </span>
        </span>
        <Icon name="lucide:chevron-right" class="size-4 shrink-0 t-text-muted" />
      </button>
    </AppGroupedList>

    <AppBottomSheet
      v-model:open="sheetOpen"
      :title="openForm?.title ?? ''"
      :description="openForm ? `${openForm.signed.length} of ${openForm.reached} signed` : ''"
      :confirm-discard="false"
    >
      <template v-if="openForm">
        <h3 v-if="openForm.pending.length" class="t-eyebrow mb-1">Not signed yet</h3>
        <ul v-if="openForm.pending.length" class="divide-y" aria-label="Not signed yet">
          <li v-for="p in openForm.pending" :key="p.memberId" class="py-2 text-sm t-text">
            {{ p.name }} <span class="t-text-muted">· {{ p.residency }}</span>
          </li>
        </ul>
        <p v-else class="text-sm t-text-muted">Everyone has signed.</p>
        <h3 v-if="openForm.signed.length" class="t-eyebrow mb-1 mt-4">Signed</h3>
        <ul v-if="openForm.signed.length" class="divide-y text-sm" aria-label="Signed">
          <li v-for="s in openForm.signed" :key="s.memberId" class="flex items-center justify-between gap-3 py-2">
            <span class="min-w-0 truncate t-text">{{ s.name }} <span class="t-text-muted">· {{ day(s.signedAt) }}</span></span>
            <a :href="copyHref(openForm, s.memberId)" class="shrink-0 text-xs font-medium underline underline-offset-4" :aria-label="`Download signed copy for ${s.name}`" download>Signed copy</a>
          </li>
        </ul>
      </template>
    </AppBottomSheet>
  </div>
</template>
