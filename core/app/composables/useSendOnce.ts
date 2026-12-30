/**
 * One press of Send, one send (docs/email-composer-tracking-plan.md, H5).
 *
 *   const sendOnce = useSendOnce();
 *   await sendOnce.attempt(() => emailSystem.sendEmail(…));
 *   :disabled="!!sendOnce.locked.value"
 *
 * While an attempt runs, a second does nothing. After one that worked, Send stays off:
 * the page is on its way elsewhere and a late press would mail everyone again. After one
 * whose answer never came, or a server error, it may have sent (`mayHaveSent`), so Send
 * stays off too and the page points at the email's own record. A refusal (4xx) sent
 * nothing, so Send comes back. So does an attempt that resolves undefined: the save guard's
 * "Review theirs" sends nothing.
 */
import { readonly, ref } from "vue";
import { isAlreadySent, mayHaveSent } from "#core/shared/email/send-outcome";

export function useSendOnce() {
  /** Why Send is off for good on this page: it `sent`, or it is `unclear` whether it did. */
  const locked = ref<"sent" | "unclear" | null>(null);
  let running = false;

  /** Runs `send` unless one is running or already went. Rethrows its error. */
  async function attempt<T>(send: () => Promise<T | undefined>): Promise<T | undefined> {
    if (running || locked.value) return undefined;
    running = true;
    try {
      const result = await send();
      if (result !== undefined) locked.value = "sent";
      return result;
    } catch (e) {
      if (isAlreadySent(e)) locked.value = "sent";
      else if (mayHaveSent(e)) locked.value = "unclear";
      throw e;
    } finally {
      running = false;
    }
  }

  return { attempt, locked: readonly(locked) };
}
