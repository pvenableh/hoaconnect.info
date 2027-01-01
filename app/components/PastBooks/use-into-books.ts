/**
 * A year's "Into the books" read (docs/spec-past-books.md §9), one for both
 * cards of Summary: what each fund starts with and what each home owes.
 */
import { errorOf } from "~/components/Bank/bank";
import type { IntoBooksAnswer } from "./past-years";

export function useIntoBooks(orgId: () => string, year: () => number) {
  const answer = ref<IntoBooksAnswer | null>(null);
  const failed = ref("");
  /** Another year's answer is never shown while its own is read. */
  let reading = 0;
  async function load() {
    const mine = ++reading;
    failed.value = "";
    try {
      const r = await $fetch<IntoBooksAnswer>(`/api/org/past-books/years/${year()}/books`, { query: { orgId: orgId() } });
      if (mine === reading) answer.value = r;
    } catch (e) {
      if (mine === reading) failed.value = errorOf(e);
    }
  }
  return reactive({ answer, failed, load });
}
