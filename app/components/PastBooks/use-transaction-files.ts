/**
 * The files on a community's past payments (docs/spec-transaction-files.md §6):
 * read once beside the year, kept here so a row's count and its panel agree.
 * A failed read leaves the screen as it is without files.
 */
import { computed, reactive, ref, watch, type Ref } from "vue";
import type { TransactionFile } from "#core/shared/bank/transaction-files";

interface FilesAnswer {
  ready: boolean;
  canAttach: boolean;
  memberNames: string[];
  files: TransactionFile[];
}

export function useTransactionFiles(orgId: Ref<string | null | undefined>) {
  const answer = ref<FilesAnswer | null>(null);

  async function load() {
    const id = orgId.value;
    answer.value = null;
    if (!id) return;
    try {
      const got = await $fetch<FilesAnswer>("/api/org/past-books/files", { query: { orgId: id } });
      if (id === orgId.value) answer.value = Array.isArray(got?.files) ? got : null;
    } catch {
      // A past books helper, or the read failed: rows show no files.
    }
  }
  watch(orgId, load, { immediate: true });

  const byRow = computed(() => {
    const out = new Map<string, TransactionFile[]>();
    for (const f of answer.value?.files ?? []) for (const r of f.rowIds) out.set(r, [...(out.get(r) ?? []), f]);
    return out;
  });

  return reactive({
    ready: computed(() => !!answer.value?.ready),
    canAttach: computed(() => !!answer.value?.canAttach),
    memberNames: computed(() => answer.value?.memberNames ?? []),
    files: computed(() => answer.value?.files ?? []),
    ofRow: (rowId: string) => byRow.value.get(rowId) ?? [],
    /** A file as the server now has it. `from`: the community it was sent for, which may have been left since. */
    put(file: TransactionFile, from: string) {
      if (!answer.value || from !== orgId.value) return;
      const at = answer.value.files.findIndex((f) => f.id === file.id);
      if (at < 0) answer.value.files.push(file);
      else answer.value.files[at] = file;
    },
    drop(id: string, from: string) {
      if (answer.value && from === orgId.value) answer.value.files = answer.value.files.filter((f) => f.id !== id);
    },
  });
}

export type TransactionFilesStore = ReturnType<typeof useTransactionFiles>;
