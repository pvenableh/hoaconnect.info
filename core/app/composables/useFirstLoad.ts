/**
 * useFirstLoad: true only until a read has answered once (docs/spec-saving-state.md).
 *
 * `v-if="pending"` draws the skeleton on every read, so the reread after a save
 * blanks the page, closes what was open and drops what was typed beside it.
 * Gate the skeleton on this instead and the old rows stay until the new ones land.
 *
 *   const first = useFirstLoad(pending);
 *   const first = useFirstLoad(pending, () => props.orgId); // another community is a first load again
 *
 * Where the data starts as null, `pending && !data` says the same and needs no helper.
 */
import { computed, ref, toValue, watch, type MaybeRefOrGetter } from "vue";

export function useFirstLoad(pending: MaybeRefOrGetter<boolean>, key?: () => unknown) {
  const answered = ref(!toValue(pending));
  watch(
    () => toValue(pending),
    (p) => {
      if (!p) answered.value = true;
    },
    { flush: "sync" },
  );
  if (key) watch(key, () => (answered.value = false), { flush: "sync" });
  return computed(() => !answered.value && toValue(pending));
}
