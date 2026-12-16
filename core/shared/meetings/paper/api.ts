/**
 * What the papers routes return (docs/plan-meeting-papers.md §8), shared by the
 * editor (MP.2), the member view (MP.3) and the rest. Two shapes, by who asks:
 *
 *   MeetingPaperWork   — whoever works meetings: the working copy and the posted one.
 *   MeetingPaperMember — everyone else the meeting reaches: the posted version
 *                        only. No draft blocks, and nothing that says a draft exists.
 */
import type { PaperBlock, PaperKind, PaperStatus } from "./blocks";
import type { MinutesSignatureView } from "./signature";

export interface MeetingPaperWork {
  id: string;
  status: PaperStatus;
  /** The working copy. */
  blocks: PaperBlock[];
  /** What members see; null until posted. */
  posted_blocks: PaperBlock[] | null;
  posted_at: string | null;
  revised_at: string | null;
  approved_at: string | null;
  approved_at_meeting: string | null;
  /** The save guard: send it back with the next PUT. */
  date_updated: string | null;
  /** The working copy differs from the posted one. */
  has_changes: boolean;
}

export interface MeetingPaperMember {
  status: "posted" | "approved";
  blocks: PaperBlock[];
  posted_at: string | null;
  revised_at: string | null;
  approved_at: string | null;
}

export interface MeetingPaperWorkResponse {
  kind: PaperKind;
  paper: MeetingPaperWork | null;
  /** Minutes only: the meeting's recorded quorum, "met" or "not_met"; null when not recorded. */
  quorum?: "met" | "not_met" | null;
  /** Minutes only: this person may mark them approved (an admin or a board seat). Absent when they may not. */
  may_approve?: true;
  /** Minutes only: who signed them, in what role and when. Present only while the signature stands for exactly these minutes. */
  signature?: MinutesSignatureView;
  /** Minutes only: this person may sign them now (approved, unsigned, and the plan includes it). Absent otherwise. */
  may_sign?: true;
  /** Minutes only: they could sign, but the plan does not include signing; the upgrade sentence. */
  sign_plan_message?: string;
  /** With `may_sign`: what the signer is shown, as a token. Send it back with the signature. */
  sign_seen?: string;
  /** With no paper yet: the old text field turned into blocks, saved only when someone saves. */
  seed: PaperBlock[];
}

export interface MeetingPaperMemberResponse {
  kind: PaperKind;
  paper: MeetingPaperMember | null;
  /** Minutes only, and only once they are posted: the recorded quorum; null when not recorded. */
  quorum?: "met" | "not_met" | null;
  /** Minutes only: this person may mark them approved (an admin or a board seat). Absent when they may not. */
  may_approve?: true;
  /** Minutes only: who signed them, in what role and when. Present only while the signature stands for exactly these minutes. */
  signature?: MinutesSignatureView;
  /** Minutes only: this person may sign them now (approved, unsigned, and the plan includes it). Absent otherwise. */
  may_sign?: true;
  /** Minutes only: they could sign, but the plan does not include signing; the upgrade sentence. */
  sign_plan_message?: string;
  /** With `may_sign`: what the signer is shown, as a token. Send it back with the signature. */
  sign_seen?: string;
}
