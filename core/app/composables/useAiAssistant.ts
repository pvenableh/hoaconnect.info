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
// where the trust dial, what is waiting and what already ran live). Consumed
// once by the panel.
const requestedView = ref<"actions" | null>(null);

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
    isOpen.value = true;
  };
  /** Open the panel and auto-send `prompt` (lands in the focused item's thread). */
  const openWith = (prompt: string) => {
    if (!askOn.value) return;
    pendingPrompt.value = prompt;
    isOpen.value = true;
  };
  /** Open the panel on its review queue: the dial, what waits, what ran. */
  const openReview = () => {
    if (!reviewOn.value) return;
    requestedView.value = "actions";
    isOpen.value = true;
  };
  /** Read-and-clear the requested view (the panel watches for it). */
  const consumeRequestedView = (): "actions" | null => {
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
  };
};
