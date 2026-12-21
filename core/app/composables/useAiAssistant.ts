// useAiAssistant — global state for the slide-over AI assistant panel.
//
// The assistant is an ambient surface you pop open over the current page, not a
// full-page destination. A launcher button toggles it; deep links can open it
// on a specific conversation.

const isOpen = ref(false);
const activeConversationId = ref<string | null>(null);
// A prompt to auto-send once the panel opens (e.g. from an inline entity card's
// "ask about this" pill). Consumed once by the panel.
const pendingPrompt = ref<string | null>(null);
// A view to open on (the account menu's Assistant row opens the review queue,
// where the trust dial, what is waiting and what already ran live; a page's mark
// opens it on "here": only what waits for that page). Consumed once by the panel.
type RequestedView = "actions" | "here" | null;
const requestedView = ref<RequestedView>(null);
// Each time something asks for the panel, even while it is already open: a
// docked panel that stepped aside for a record comes back to the front.
const summoned = ref(0);

// Docked to the right-hand column instead of floating as a sheet (from
// 1280px; the panel decides). Remembered per person on this device: keyed by
// the signed-in user, so a shared computer keeps each person's choice.
const docked = ref(false);
let dockOwner: string | null = null;
const dockKey = (userId: string) => `hoa:ai-dock:${userId}`;
// Gated on storage itself, not `import.meta.client`: the server has none, and
// vitest has no `import.meta.client`, so the choice stays under test.
const hasStorage = () => typeof localStorage !== "undefined";
function loadDock(userId: string | null | undefined) {
  dockOwner = userId ?? null;
  if (!hasStorage() || !userId) {
    docked.value = false;
    return;
  }
  try {
    docked.value = localStorage.getItem(dockKey(userId)) === "1";
  } catch {
    docked.value = false;
  }
}
function setDocked(on: boolean) {
  docked.value = on;
  if (!hasStorage() || !dockOwner) return;
  try {
    if (on) localStorage.setItem(dockKey(dockOwner), "1");
    else localStorage.removeItem(dockKey(dockOwner));
  } catch {
    /* storage is off: the choice holds until a reload */
  }
}

export const useAiAssistant = () => {
  // "Off means off": the panel opens for chat only for someone who may use the
  // assistant here, and for its review queue only with notices; with neither,
  // nothing can open it.
  const { can } = useAiAccess();
  const askOn = computed(() => can("assistant"));
  const reviewOn = computed(() => can("notices"));
  const available = computed(() => askOn.value || reviewOn.value);
  const open = (conversationId?: string | null) => {
    if (!askOn.value) return;
    if (conversationId !== undefined) activeConversationId.value = conversationId;
    summoned.value++;
    isOpen.value = true;
  };
  /** Open the panel and auto-send `prompt` (lands in the focused item's thread). */
  const openWith = (prompt: string) => {
    if (!askOn.value) return;
    pendingPrompt.value = prompt;
    summoned.value++;
    isOpen.value = true;
  };
  /** Open the panel on its review queue; `here` shows only what waits for the page on screen. */
  const openReview = (opts: { here?: boolean } = {}) => {
    if (!reviewOn.value) return;
    requestedView.value = opts.here ? "here" : "actions";
    summoned.value++;
    isOpen.value = true;
  };
  /** Read-and-clear the requested view (the panel watches for it). */
  const consumeRequestedView = (): RequestedView => {
    const v = requestedView.value;
    requestedView.value = null;
    return v;
  };
  /** Read-and-clear the seeded prompt (the panel calls this on open). */
  const consumePendingPrompt = (): string | null => {
    const p = pendingPrompt.value;
    pendingPrompt.value = null;
    return p;
  };
  const close = () => {
    isOpen.value = false;
  };
  const toggle = () => {
    if (!available.value) return;
    if (!isOpen.value) summoned.value++;
    isOpen.value = !isOpen.value;
  };
  const setConversation = (id: string | null) => {
    activeConversationId.value = id;
  };

  return {
    askOn,
    reviewOn,
    available,
    isOpen,
    activeConversationId,
    open,
    openWith,
    openReview,
    requestedView,
    consumeRequestedView,
    consumePendingPrompt,
    close,
    toggle,
    setConversation,
    summoned: readonly(summoned),
    docked: readonly(docked),
    loadDock,
    setDocked,
  };
};
