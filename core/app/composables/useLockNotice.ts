/**
 * useLockNotice: a plain sentence under a date field when the date falls in a month the board has signed off
 * (docs/spec-month-close.md §3.2). The ledger books such a change on the first day of the next open month, as a
 * correction naming the signed-off one, so the person is told before saving, not after.
 *
 *   const lockNote = useLockNotice(() => props.orgId, () => form.paidDate);
 *   <p v-if="lockNote" class="type-meta" data-testid="lock-notice">{{ lockNote }}</p>
 *
 * Silent where it does not apply: a community that keeps no ledger (404), or a person who may not read it (403).
 */
import { computed, ref, toValue, watch, type MaybeRefOrGetter } from "vue";
import { lockNotice } from "../../shared/ledger/close/lock-notice";

const cache = new Map<string, Promise<string[]>>();
const lockedMonths = (orgId: string): Promise<string[]> => {
  if (!cache.has(orgId)) {
    cache.set(
      orgId,
      $fetch<{ locked: string[] }>("/api/org/ledger/month/locked", { query: { orgId } }).then(
        (r) => r.locked ?? [],
        () => [] as string[],
      ),
    );
    // A signed-off month does not change within a minute, but a new sign-off should show up on the next form.
    setTimeout(() => cache.delete(orgId), 60_000);
  }
  return cache.get(orgId)!;
};

export function useLockNotice(orgId: MaybeRefOrGetter<string | null | undefined>, date: MaybeRefOrGetter<string | null | undefined>) {
  const locked = ref<string[]>([]);
  watch(
    () => toValue(orgId),
    async (id) => {
      locked.value = id ? await lockedMonths(id) : [];
    },
    { immediate: true },
  );
  return computed(() => (locked.value.length ? lockNotice(toValue(date), locked.value) : null));
}
