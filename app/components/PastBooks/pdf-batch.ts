/**
 * The upload sheet's batch of monthly PDF statements (PB.10): the dropped
 * files, the run over them, and Stop. Held by the sheet, so closing it keeps
 * what was read and the batch carries on from there when it opens again. The
 * rules are `core/shared/bank/statement-batch.ts`; the requests are PB.8's
 * read and the import.
 */
import { computed, markRaw, ref, shallowRef } from "vue";
import {
  balanceGaps, batchItems, inBatchOrder, markFiled, markTwins, runBatch, toRead, type BatchItem,
} from "#core/shared/bank/statement-batch";
import type { PastImport, PdfReadAnswer } from "./past-books";

export type PdfBatchItem = BatchItem<File, PdfReadAnswer>;

export function usePdfBatch(opts: {
  orgId: () => string;
  /** The statements the account already has. */
  filed: (accountId: string) => PastImport[];
  explain: (e: unknown) => string;
  /** After a run that imported something. */
  imported: () => void;
}) {
  const files = shallowRef<File[]>([]);
  const items = ref<PdfBatchItem[]>([]);
  const accountId = ref("");
  const running = ref(false);
  const stopping = ref(false);
  const stopped = ref("");
  /** Credits this batch's readings used. */
  const spent = ref(0);
  let prepared = 0;

  const active = computed(() => files.value.length > 0);
  /** Once a month is read, the account stays: its months belong to it. */
  const started = computed(() => running.value || items.value.some((i) => !!i.reading));
  const unread = computed(() => toRead(items.value as PdfBatchItem[]));
  const left = computed(() => items.value.filter((i) => i.status === "not_read").length);
  const list = computed(() => inBatchOrder(items.value as PdfBatchItem[]));
  const gaps = computed(() =>
    balanceGaps(
      items.value.flatMap((i) => (i.span ? [i.span] : [])),
      opts.filed(accountId.value),
    ),
  );

  /** The list for this account: what is filed already, and twins, marked before anything is read. */
  async function prepare() {
    const mine = ++prepared;
    stopped.value = "";
    if (!accountId.value) return void (items.value = []);
    const next = batchItems<File, PdfReadAnswer>(files.value, () => crypto.randomUUID());
    // Never proxied: a proxied File cannot go into a form.
    next.forEach((i) => markRaw(i.file));
    markFiled(next, opts.filed(accountId.value));
    await markTwins(next, (f) => f.arrayBuffer());
    if (mine === prepared) items.value = next;
  }

  function clear() {
    stopping.value = true;
    prepared += 1;
    files.value = [];
    items.value = [];
    accountId.value = "";
    stopped.value = "";
    spent.value = 0;
  }

  async function add(chosen: File[], account: string) {
    clear();
    files.value = chosen;
    accountId.value = account;
    await prepare();
  }

  async function chooseAccount(account: string) {
    if (started.value) return;
    accountId.value = account;
    await prepare();
  }

  const form = (orgId: string, account: string, file: File) => {
    const f = new FormData();
    f.append("orgId", orgId);
    f.append("accountId", account);
    f.append("file", file);
    return f;
  };

  async function run() {
    if (running.value || !items.value.length) return;
    running.value = true;
    stopping.value = false;
    stopped.value = "";
    const [orgId, account] = [opts.orgId(), accountId.value];
    const mine = prepared;
    let wrote = false;
    try {
      const why = await runBatch<File, PdfReadAnswer>(items.value as PdfBatchItem[], {
        read: async (i) => {
          const r = await $fetch<PdfReadAnswer>("/api/org/past-books/imports/read-pdf", { method: "POST", body: form(orgId, account, i.file) });
          if (mine === prepared) spent.value += r.credits ?? 0;
          return r;
        },
        importIt: async (i) => {
          const body = form(orgId, account, i.file);
          body.append("pdfStatement", JSON.stringify(i.reading!.pdf));
          body.append("clientKey", i.clientKey);
          const r = await $fetch<{ written: number; already: boolean }>("/api/org/past-books/imports", { method: "POST", body });
          wrote = true;
          return r;
        },
        stopped: () => stopping.value,
        explain: opts.explain,
      });
      if (mine === prepared) stopped.value = why;
    } finally {
      running.value = false;
      if (wrote) opts.imported();
    }
  }

  function stop() {
    if (running.value) stopping.value = true;
  }

  return { active, items, list, accountId, running, stopping, stopped, started, spent, unread, left, gaps, add, chooseAccount, clear, run, stop };
}
