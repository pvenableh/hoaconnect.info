<!--
  PaymentWillPost — "Fees and interest that will post" on the collections desk
  (docs/spec-payments-desk.md §19.7, §19.8, D-46): what the billing worker
  adds tomorrow, household by household, with Skip per line for money:bill.
  Reads GET /api/org/money/will-post (the worker's own plan) and shows nothing
  when nothing will post. A line autopay may hold says so. A skip is for good.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { dollars } from "#core/shared/money/who-paid";
import type { WillPostRow } from "#core/shared/billing/collection-rules";
import { failureReason } from "#core/shared/failure-reason";

const props = withDefaults(
  defineProps<{
    orgId: string | null;
    /** Bumped by the desk after a write, so the list reads again. */
    version?: number;
  }>(),
  { version: 0 },
);

const rows = ref<WillPostRow[]>([]);
const canSkip = ref(false);
let token = 0;
async function load() {
  const orgId = props.orgId;
  const mine = ++token;
  if (!orgId) return;
  try {
    const res = await $fetch<{ rows: WillPostRow[]; canSkip: boolean }>("/api/org/money/will-post", { query: { orgId } });
    if (mine !== token) return;
    rows.value = res.rows;
    canSkip.value = res.canSkip;
  } catch {
    // The desk stands without it; a list that cannot be read shows nothing.
    if (mine === token) rows.value = [];
  }
}
watch(
  () => props.orgId,
  () => {
    rows.value = [];
    void load();
  },
  { immediate: true },
);
watch(() => props.version, load);

/** One group a household and home, in the route's order. */
const groups = computed(() => {
  const by = new Map<string, { key: string; title: string; rows: WillPostRow[] }>();
  for (const r of rows.value) {
    const key = `${r.memberId}|${r.unitId ?? ""}`;
    const group = by.get(key) ?? { key, title: r.unit ? `${r.name} · Unit ${r.unit}` : r.name, rows: [] };
    group.rows.push(r);
    by.set(key, group);
  }
  return [...by.values()];
});

const keyOf = (r: WillPostRow) => `${r.kind}:${r.parentId}:${r.period}`;
const saving = useSaving({ rows: true });
const { confirm } = useConfirm();
async function skip(r: WillPostRow) {
  const orgId = props.orgId;
  if (!orgId || saving.is(keyOf(r))) return;
  const what = r.kind === "late_fee" ? "late fee" : "interest";
  const ok = await confirm({
    title: `Skip this ${dollars(r.cents / 100)} ${what} for ${r.name}?`,
    body: "It is not added, now or later.",
    confirmLabel: "Skip",
  });
  if (!ok) return;
  await saving.run(keyOf(r), async () => {
    try {
      await $fetch("/api/org/money/will-post/skip", { method: "POST", body: { orgId, parentId: r.parentId, kind: r.kind, period: r.period, cents: r.cents } });
      toast.success(`${what === "late fee" ? "Late fee" : "Interest"} skipped`);
    } catch (e: any) {
      toast.error(failureReason(e, "Could not skip it"));
    }
    // Still held while the list reads again: until then the skipped line is in it.
    await load();
  });
}
</script>

<template>
  <section v-if="rows.length" class="space-y-2" aria-labelledby="will-post-title" data-testid="will-post">
    <h2 id="will-post-title" class="type-meta px-4">Fees and interest that will post tomorrow</h2>
    <div v-for="g in groups" :key="g.key" class="space-y-1" data-testid="will-post-group">
      <p class="type-card t-text px-4">{{ g.title }}</p>
      <AppGroupedList as="ul">
        <li v-for="r in g.rows" :key="keyOf(r)">
          <AppGroupedRow :title="r.label" :meta="r.mayBeHeld ? 'May be held by autopay' : undefined">
            <template #trailing>
              <AppButton
                v-if="canSkip"
                variant="outline"
                size="sm"
                :saving="saving.is(keyOf(r))"
                saving-label="Skipping…"
                :aria-label="`Skip: ${r.label} for ${r.name}`"
                data-testid="will-post-skip"
                @click="skip(r)"
              >
                Skip
              </AppButton>
            </template>
          </AppGroupedRow>
        </li>
      </AppGroupedList>
    </div>
  </section>
</template>
