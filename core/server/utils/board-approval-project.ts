/** The project an approval would start: from its decision, else from what was frozen on the record. */
import type { handoffOf } from "./board-approvals";
import { decisionProjectDraft } from "#core/shared/track/handoff";

export function approvalDraft(approval: any, handoff: ReturnType<typeof handoffOf>) {
  if (handoff) return handoff.draftFor(approval.option_id);
  return {
    draft: decisionProjectDraft({
      title: approval.idea?.title ?? approval.motion,
      description: null,
      optionCount: 1,
      option: { cost: approval.option_cost },
    }),
    files: [],
  };
}
