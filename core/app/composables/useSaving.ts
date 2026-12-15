/**
 * useSaving: the app's one "saving, hold on" state (docs/spec-saving-state.md).
 *
 *   const saving = useSaving();
 *   const save = () => saving.run(async () => { …the writes, the reread, the toast… });
 *
 *   <form :ref="saving.root" @submit.prevent="save">
 *     …fields…
 *     <AppButton variant="outline" @click="close">Cancel</AppButton>
 *     <AppButton type="submit" :saving="saving.is()" :disabled="!valid">Save</AppButton>
 *   </form>
 *
 * While `run` works: a second `run` does nothing, every control under `root`
 * is frozen with its value kept, only the button whose key is running says
 * "Saving…", and the sheet around it cannot be dismissed. When the work ends,
 * well or badly, everything thaws and focus goes back where it was. `run`
 * never swallows an error: catch inside the work to show it, or around `run`.
 *
 * Several buttons: give each a key — `saving.run("decline", …)` with
 * `:saving="saving.is('decline')"`.
 * A list whose rows save on their own: `useSaving({ rows: true })`, the row's
 * id as the key, `:disabled="saving.is(row.id)"` on its controls; a row with
 * several buttons names the pressed one: `saving.run(row.id, …, { button: "remove" })`
 * with `:saving="saving.is(row.id, 'remove')"`.
 * A picker or switch that saves as it changes: pass `{ choice: value }` and bind
 * `saving.choice(key, current)`, so it never snaps back while the reread runs.
 */
import { computed, nextTick, onScopeDispose, shallowReactive, type ComponentPublicInstance, type ComputedRef } from "vue";
import { useUnsavedWork } from "./useUnsavedWork";

export type SavingKey = string | number;
type Work<T> = () => Promise<T> | T;
interface RunOptions {
  /** Which of a row's buttons was pressed, for `is(key, button)`. */
  button?: string;
  /** The value being saved, for `choice()` to show until the work ends. */
  choice?: unknown;
}

export interface Saving {
  run<T>(work: Work<T>, opts?: RunOptions): Promise<T | undefined>;
  run<T>(key: SavingKey, work: Work<T>, opts?: RunOptions): Promise<T | undefined>;
  is(key?: SavingKey, button?: string): boolean;
  choice<T>(key: SavingKey, current: T): T;
  active: ComputedRef<boolean>;
  root(el: Element | ComponentPublicInstance | null): void;
}

const DEFAULT_KEY = "save";

/**
 * What a freeze covers. Labels too: a click on one is passed to its field.
 * Links stay live, so a person is never stuck on a page by a slow save.
 */
const CONTROLS =
  'input, select, textarea, button, label, [contenteditable="true"], [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"], [role="slider"]';

/** Frozen by us, so a thaw never lifts an `inert` someone else set. */
const FROZEN = "data-saving-frozen";

/** One polite live region for saves outside a sheet (a sheet carries its own). */
function pageLive(): HTMLElement {
  let el = document.getElementById("saving-live");
  if (!el) {
    el = document.createElement("p");
    el.id = "saving-live";
    el.className = "sr-only";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  return el;
}

export function useSaving(options: { rows?: boolean } = {}): Saving {
  const running = shallowReactive(new Map<SavingKey, RunOptions>());
  /** Anything is saving. */
  const active = computed(() => running.size > 0);

  // ── The freeze ────────────────────────────────────────────────────────────
  let rootEl: HTMLElement | null = null;
  let thaw: (() => void) | null = null;

  /** `:ref="saving.root"` on the form, or on whatever holds the fields. */
  function root(el: Element | ComponentPublicInstance | null) {
    const node = el && "$el" in el ? (el.$el as unknown) : el;
    rootEl = node instanceof HTMLElement ? node : null;
  }

  function freeze() {
    if (!rootEl) return;
    // A sheet's footer and ✕ sit outside its form: the whole sheet freezes.
    const scope = rootEl.closest<HTMLElement>("[data-saving-scope]") ?? rootEl;
    const pressed = scope.querySelector<HTMLElement>("[data-saving]");
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const hold = () => {
      for (const el of scope.querySelectorAll<HTMLElement>(CONTROLS)) {
        if (el.hasAttribute("inert") || el.contains(pressed) || pressed?.contains(el)) continue;
        el.setAttribute("inert", "");
        el.setAttribute(FROZEN, "");
      }
    };
    hold();
    scope.setAttribute("data-saving-active", "");
    // Fields drawn during the save (a step, a new row) freeze with the rest.
    const seen = new MutationObserver(hold);
    seen.observe(scope, { childList: true, subtree: true });

    // Focus waits on the pressed button, never on a frozen field or <body>.
    const moved = !!before && before !== pressed && scope.contains(before) && !!before.closest(`[${FROZEN}]`);
    if (moved) pressed?.focus({ preventScroll: true });

    const live = scope.querySelector<HTMLElement>("[data-saving-live]") ?? pageLive();
    live.textContent = pressed?.textContent?.trim() || "Saving…";

    thaw = () => {
      seen.disconnect();
      scope.removeAttribute("data-saving-active");
      for (const el of scope.querySelectorAll<HTMLElement>(`[${FROZEN}]`)) {
        el.removeAttribute("inert");
        el.removeAttribute(FROZEN);
      }
      live.textContent = "";
      // Back to the field, unless focus went somewhere on purpose. Not under a
      // finger: the keyboard would rise over the message the save left.
      const at = document.activeElement;
      const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
      if (moved && !coarse && before.isConnected && (!at || at === document.body || at === pressed)) {
        before.focus({ preventScroll: true });
      }
    };
  }

  function release() {
    thaw?.();
    thaw = null;
  }

  // ── Running ───────────────────────────────────────────────────────────────
  function run<T>(work: Work<T>, opts?: RunOptions): Promise<T | undefined>;
  function run<T>(key: SavingKey, work: Work<T>, opts?: RunOptions): Promise<T | undefined>;
  async function run<T>(a: SavingKey | Work<T>, b?: Work<T> | RunOptions, c?: RunOptions): Promise<T | undefined> {
    const [key, work, opts] = typeof a === "function" ? [DEFAULT_KEY, a, b as RunOptions | undefined] : [a, b as Work<T>, c];
    // Checked before anything is awaited: a double press is two calls in one tick.
    if (options.rows ? running.has(key) : running.size) return undefined;
    running.set(key, opts ?? {});
    // After the redraw, so the pressed button can be told from the rest.
    if (!options.rows) void nextTick(() => running.size && !thaw && freeze());
    try {
      return await work();
    } finally {
      running.delete(key);
      if (!running.size) release();
    }
  }

  /** Is this button's (or row's) save running? With `button`, only if that one was pressed. */
  const is = (key: SavingKey = DEFAULT_KEY, button?: string) =>
    running.has(key) && (button === undefined || running.get(key)!.button === button);

  /** The value being saved under `key` while it saves, else `current`. */
  function choice<T>(key: SavingKey, current: T): T {
    const r = running.get(key);
    return r && "choice" in r ? (r.choice as T) : current;
  }

  // A silent app update must not reload the page under a write.
  useUnsavedWork().guardUnsaved(active);
  onScopeDispose(release);

  return { run, is, choice, active, root };
}
