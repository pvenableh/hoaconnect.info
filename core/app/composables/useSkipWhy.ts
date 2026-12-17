// useSkipWhy: the "Why?" that follows Skip on a proposal card, shared by every
// place a card appears. A card can leave the list the moment it is skipped, so
// the state lives here, not in the card, and the list that holds the card
// keeps it on screen while the question is open. One question at a time.
//
//   waiting: Skip was pressed, the server has not answered yet.
//   asking:  the four chips show, for ten seconds.
//   noted:   a chip was picked; "Noted. The assistant will learn from it." shows briefly.

export const SKIP_WHY_MS = 10_000;
export const SKIP_NOTED_MS = 3_000;

export interface SkipWhyState {
  id: string;
  phase: "waiting" | "asking" | "noted";
}

let timer: ReturnType<typeof setTimeout> | null = null;

export function useSkipWhy() {
  const state = useState<SkipWhyState | null>("aiSkipWhy", () => null);

  function stop() {
    if (timer) clearTimeout(timer);
    timer = null;
  }
  function clear() {
    stop();
    state.value = null;
  }
  function after(ms: number) {
    stop();
    timer = setTimeout(clear, ms);
  }

  /** Skip was pressed on this card. */
  function begin(id: string) {
    stop();
    state.value = { id, phase: "waiting" };
    // If the skip never lands, the question goes away on its own.
    after(SKIP_WHY_MS + 5_000);
  }
  /** The card is now skipped: the ten seconds start. */
  function ask(id: string) {
    if (state.value?.id !== id || state.value.phase !== "waiting") return;
    state.value = { id, phase: "asking" };
    after(SKIP_WHY_MS);
  }
  /** A chip was picked. */
  function noted(id: string) {
    if (state.value?.id !== id) return;
    state.value = { id, phase: "noted" };
    after(SKIP_NOTED_MS);
  }

  const phaseOf = (id: string) => (state.value?.id === id ? state.value.phase : null);
  return { state, begin, ask, noted, clear, phaseOf };
}
