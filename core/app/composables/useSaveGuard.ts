/**
 * useSaveGuard — the editor's half of the save-time check
 * (docs/plan-inbox-and-presence.md §3.2).
 *
 *   const guard = useSaveGuard({ reload: () => refresh(), mine: () => draftText() });
 *   guard.stamp.value = row.date_updated;                 // when the editor loads
 *   await guard.save((expect) => items.update(id, data, {}, expect));
 *
 * `save` sends the stamp, restamps from the saved row's `date_updated`, and on a
 * 409 `{ code: "changed", by, at }` opens the one shared dialog
 * (`<AppSaveConflictDialog />`, mounted in app.vue):
 *   Review theirs   copies what I typed (`mine`) to the clipboard, runs `reload`,
 *                   and resolves `undefined`.
 *   Save mine anyway  calls the save again with no `expect`.
 * Any other error is thrown as before. Dialog state is module scope: one per tab.
 */
import { ref, shallowRef } from "vue";

export interface ChangedInfo {
  by: string | null;
  at: string | null;
}

interface Pending extends ChangedInfo {
  resolve: (choice: "theirs" | "mine") => void;
}

const pending = shallowRef<Pending | null>(null);

/** The dialog host's side. */
export function useSaveConflict() {
  return {
    pending,
    choose(choice: "theirs" | "mine") {
      const p = pending.value;
      pending.value = null;
      p?.resolve(choice);
    },
  };
}

const askConflict = (info: ChangedInfo) =>
  new Promise<"theirs" | "mine">((resolve) => {
    // A second conflict while one is open is answered "theirs": nothing is overwritten.
    if (pending.value) return resolve("theirs");
    pending.value = { ...info, resolve };
  });

export const isChangedError = (e: any): boolean => (e?.statusCode ?? e?.status ?? e?.response?.status) === 409 && e?.data?.data?.code === "changed";

const changedInfo = (e: any): ChangedInfo => ({ by: e?.data?.data?.by ?? null, at: e?.data?.data?.at ?? null });

export interface SaveGuardOptions {
  /** Reload the row (and the form) after "Review theirs". */
  reload?: () => unknown | Promise<unknown>;
  /** What I typed, as text, to copy before reloading. */
  mine?: () => string;
}

export function useSaveGuard(options: SaveGuardOptions = {}) {
  const stamp = ref<string | null>(null);

  const expect = () => ({ date_updated: stamp.value });

  async function save<R extends { date_updated?: string | null } | void | undefined>(
    run: (expect: { date_updated: string | null } | undefined) => Promise<R>
  ): Promise<R | undefined> {
    const done = (r: R) => {
      if (r && typeof r === "object" && "date_updated" in r) stamp.value = (r as any).date_updated ?? stamp.value;
      return r;
    };
    try {
      return done(await run(expect()));
    } catch (e: any) {
      if (!isChangedError(e)) throw e;
      const choice = await askConflict(changedInfo(e));
      if (choice === "mine") return done(await run(undefined));
      const text = options.mine?.();
      if (text && typeof navigator !== "undefined" && navigator.clipboard) await navigator.clipboard.writeText(text).catch(() => {});
      await options.reload?.();
      return undefined;
    }
  }

  return { stamp, expect, save };
}
