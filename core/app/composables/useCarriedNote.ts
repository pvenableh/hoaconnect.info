// useCarriedNote: what "Start fresh" brought along, and where it may go.
// The note is the person's own earlier questions. It goes only with the first
// message of a conversation that has no id yet (a fresh one), and it is let go
// only once a turn has succeeded, so a failed send keeps it for the retry.

import type { CarriedNote } from "#core/shared/ai/thread-spend";

export function useCarriedNote() {
  const carried = ref<CarriedNote | null>(null);

  /** What to send with this message: the note for a fresh conversation, nothing for an existing one. */
  const noteFor = (conversationId: string | null | undefined): string | null =>
    conversationId ? null : (carried.value?.note ?? null);

  const bring = (note: CarriedNote | null) => {
    carried.value = note;
  };
  /** Let it go: the turn succeeded, the person left it out, or another conversation is now the one in view. */
  const drop = () => {
    carried.value = null;
  };

  return { carried, noteFor, bring, drop };
}
