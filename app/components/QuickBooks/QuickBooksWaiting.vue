<!--
  QuickBooksWaiting — "Needs you" on Setup › QuickBooks
  (docs/spec-quickbooks-push.md §3.5, §3.6, §8): holds and waiting writes, each
  a plain sentence and its button. A possible duplicate shows both payments
  side by side. Board seats read it without buttons.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { DECISION_WORDS, WAY_OUT_WORDS, dollars } from "#core/shared/quickbooks/push-words";
import type { HoldView, WaitingItem } from "#core/shared/quickbooks/waiting";
import { errorOf, ftime } from "./quickbooks";

const props = defineProps<{ orgId: string; canSettle: boolean; company: string }>();
const emit = defineEmits<{ changed: [] }>();

const holds = ref<HoldView[]>([]);
const rows = ref<WaitingItem[]>([]);
const loadError = ref("");

async function load() {
  loadError.value = "";
  try {
    const [h, o] = await Promise.all([
      $fetch<{ holds: HoldView[] }>("/api/org/quickbooks/holds", { query: { orgId: props.orgId } }),
      $fetch<{ rows: WaitingItem[] }>("/api/org/quickbooks/outbox", { query: { orgId: props.orgId } }),
    ]);
    holds.value = h.holds;
    rows.value = o.rows;
  } catch (e) {
    loadError.value = errorOf(e);
  }
}
onMounted(load);
watch(() => props.orgId, load);

const money = (n: number | null) => (n == null ? "" : dollars(Math.round(n * 100)));
const saving = useSaving();

async function post(key: string, url: string, body: Record<string, unknown>) {
  await saving.run(key, async () => {
    try {
      const r = await $fetch<{ deleteInQuickbooks?: string }>(url, { method: "POST", body: { orgId: props.orgId, ...body } });
      if (r?.deleteInQuickbooks) toast.success(`Now delete payment ${r.deleteInQuickbooks} in QuickBooks. This clears once it is gone.`);
      await load();
      emit("changed");
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-4" data-testid="qbo-waiting" aria-labelledby="qbo-waiting-title">
    <h3 id="qbo-waiting-title" class="type-card t-text">Needs you</h3>
    <p v-if="loadError" role="alert" class="text-sm text-destructive">{{ loadError }}</p>
    <p v-else-if="!holds.length && !rows.length" class="text-sm t-text-muted">Nothing is waiting.</p>

    <ul v-else class="divide-y">
      <li v-for="h in holds" :key="h.id" class="py-3 space-y-2" :data-hold="h.id">
        <p class="text-sm t-text">{{ h.words }}</p>
        <dl v-if="h.ours" class="grid grid-cols-2 gap-3 text-sm" data-testid="qbo-side-by-side">
          <div>
            <dt class="type-meta">In HOA Connect</dt>
            <dd class="tabular-nums">{{ money(h.ours.amount) }}<template v-if="h.ours.day"> · {{ h.ours.day }}</template><template v-if="h.ours.method"> · {{ h.ours.method }}</template></dd>
          </div>
          <div>
            <dt class="type-meta">In {{ company }}</dt>
            <dd class="tabular-nums">{{ money(h.amount) }}<template v-if="h.day"> · {{ h.day }}</template><template v-if="h.label"> · {{ h.label }}</template></dd>
          </div>
        </dl>
        <p v-else class="type-meta tabular-nums">{{ [h.label, money(h.amount), h.day].filter(Boolean).join(" · ") }}</p>
        <div v-if="canSettle" class="flex flex-wrap gap-2">
          <AppButton
            v-for="decision in h.decisions"
            :key="decision"
            size="sm"
            variant="outline"
            :saving="saving.is(`${h.id}:${decision}`)"
            :disabled="saving.active.value"
            :data-decision="decision"
            @click="post(`${h.id}:${decision}`, `/api/org/quickbooks/holds/${h.id}/settle`, { decision })"
          >{{ DECISION_WORDS[decision] }}</AppButton>
        </div>
      </li>

      <li v-for="r in rows" :key="r.id" class="py-3 space-y-1" :data-row="r.id">
        <p class="text-sm t-text">{{ r.words }}</p>
        <p class="type-meta tabular-nums">
          {{ [r.label, money(r.amount), r.day].filter(Boolean).join(" · ") }}<template v-if="r.nextTry"> · Next try {{ ftime(r.nextTry) }}</template>
        </p>
        <p v-if="r.wayOut.length && !r.wayOut.includes('try_again')" class="type-meta">{{ r.wayOut.map((w) => WAY_OUT_WORDS[w]).join(" · ") }}</p>
        <AppButton
          v-if="canSettle && r.wayOut.includes('try_again')"
          size="sm"
          variant="outline"
          :saving="saving.is(r.id)"
          :disabled="saving.active.value"
          @click="post(r.id, `/api/org/quickbooks/outbox/${r.id}/retry`, {})"
        >Try Again</AppButton>
      </li>
    </ul>
  </section>
</template>
