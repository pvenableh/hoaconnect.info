/**
 * The dry run behind the send dialog (docs/email-composer-tracking-plan.md, H5):
 * the shape POST /api/org/communications/send-check answers with, and what the
 * dialog makes of it. Pure: no Vue, no Directus.
 */
import type { SuppressionReason } from "./email-class";
import type { MergeCheck } from "./merge-check";
import { runPreflight, type PreflightInput, type PreflightItem } from "./preflight";

export interface SendCheckPerson {
  id: string;
  name: string;
  email: string;
  /** Why the send skips them by itself; null = they get it. */
  held: SuppressionReason | null;
}

export interface SendCheckResult extends MergeCheck {
  /** Everyone the picked audience resolves to, as Send would resolve it. */
  people: SendCheckPerson[];
  /** The email already went out, or is going out. */
  alreadySent: boolean;
  /** What the server would refuse this send for (no mailing address), in its words. */
  refusal: string | null;
}

export const HELD_LABEL: Record<SuppressionReason, string> = {
  bounced: "Address bounced",
  opted_out: "Unsubscribed",
};

/** Who is mailed once the sender's exclusions are off. */
export function sendingTo(check: SendCheckResult, excluded: ReadonlySet<string>): SendCheckPerson[] {
  return check.people.filter((p) => !p.held && !excluded.has(p.id));
}

/** The ids Send is given: the resolved audience less the exclusions. Held people stay, so the send records them. */
export function recipientIdsFor(check: SendCheckResult, excluded: ReadonlySet<string>): string[] {
  return check.people.filter((p) => !excluded.has(p.id)).map((p) => p.id);
}

/** The checklist: preflight over what the server found, plus what only the server knows. */
export function sendChecklist(
  check: SendCheckResult,
  excluded: ReadonlySet<string>,
  email: Pick<PreflightInput, "subject" | "html" | "testSent">
): PreflightItem[] {
  const going = sendingTo(check, excluded);
  const ids = new Set(going.map((p) => p.id));
  const blocks: PreflightItem[] = [];
  const block = (id: string, label: string, detail: string) => blocks.push({ id, level: "block", label, detail, key: id });
  if (check.alreadySent) block("already-sent", "This email has already gone out", "Duplicate it from Communications to send it again.");
  if (check.refusal) block("refusal", "This can't be sent yet", check.refusal);

  return [
    ...blocks,
    ...runPreflight({
      ...email,
      audience: going.length,
      blankTags: check.blanks
        .map((b) => ({ tag: b.tag, missing: b.missing.filter((id) => ids.has(id)).length, total: going.length }))
        .filter((b) => b.missing > 0),
      foreignTags: check.foreign,
    }),
  ];
}
