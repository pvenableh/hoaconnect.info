/**
 * Bulk actions over a selection (docs/plan-ux-rollout.md W5.1, 2.9 "Bulk and
 * filters on a phone"). One shape for the phone's `AppSelectionBar` and the
 * desk's bulk bar in `AppResourceIndex`, so a verb is written once.
 *
 * The rule the shape enforces: a verb that sends something (an email, a
 * reminder, an invitation) or touches money is `outward`, and an outward verb
 * always ends in a confirm that names how many records it acts on. Nothing
 * outward-facing runs on one tap.
 */
import type { ConfirmOptions } from "#core/app/composables/useConfirm";

export interface SelectionAction {
  /** Title Case verb: "Assign", "Close", "Send Reminder". */
  label: string;
  icon?: string;
  /** Runs once the confirm (if any) says yes. Reads the page's own selected rows. */
  run: () => unknown;
  /** Paints the verb in the destructive colour. */
  danger?: boolean;
  /**
   * Sends something or touches money. Always confirmed, and the confirm names
   * the count ("Send reminders to 3 households?").
   */
  outward?: boolean;
  /** A custom confirm, given the count. Its title should say the count too. */
  confirm?: (count: number) => ConfirmOptions;
  testid?: string;
}

export interface SelectionNoun {
  one: string;
  other: string;
}

export const MAX_BAR_VERBS = 3;

export function countLabel(count: number, noun: SelectionNoun): string {
  return `${count} ${count === 1 ? noun.one : noun.other}`;
}

/** The confirm an action asks before it runs, or null when it runs at once. */
export function selectionConfirm(action: SelectionAction, count: number, noun: SelectionNoun): ConfirmOptions | null {
  if (action.confirm) return action.confirm(count);
  if (!action.outward) return null;
  return {
    title: `${action.label}: ${countLabel(count, noun)}?`,
    body: `This acts on ${countLabel(count, noun)} at once.`,
    confirmLabel: action.label,
    destructive: action.danger,
  };
}

/** Split the verbs: at most three on the bar, the rest behind its ⋯. */
export function splitSelectionActions(actions: readonly SelectionAction[]): {
  bar: SelectionAction[];
  more: SelectionAction[];
} {
  return { bar: actions.slice(0, MAX_BAR_VERBS), more: actions.slice(MAX_BAR_VERBS) };
}
