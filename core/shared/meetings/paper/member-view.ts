/**
 * The member page's reading of a papers-route answer (docs/plan-meeting-papers.md
 * §8). The same route answers two shapes by who asks: a member gets the posted
 * version; someone with meetings work gets the working copy AND the posted one.
 * The member page must show the posted version either way, never the draft, so
 * this picks `posted_blocks` from the work shape and `blocks` from the member one.
 * Pure.
 */
import type { MeetingPaperMemberResponse, MeetingPaperWorkResponse } from "./api";
import { quorumText } from "./quorum";
import { paperIsEmpty, type PaperBlock } from "./blocks";
import type { MinutesSignatureView } from "./signature";

export interface PostedPaper {
  status: "posted" | "approved";
  blocks: PaperBlock[];
  postedAt: string | null;
  revisedAt: string | null;
  approvedAt: string | null;
  /** Minutes only: "Quorum present" or "No quorum"; null when not recorded. */
  quorum: string | null;
  /** Minutes only: who signed them, while the signature stands. */
  signature: MinutesSignatureView | null;
}

/** The posted paper to show, or null when nothing is posted (or the post is empty). */
export function postedPaperOf(res: MeetingPaperMemberResponse | MeetingPaperWorkResponse | null | undefined): PostedPaper | null {
  const paper = res?.paper;
  if (!paper) return null;
  let blocks: PaperBlock[] | null;
  let status: PostedPaper["status"];
  if ("posted_blocks" in paper) {
    // The work shape: only what was posted. A draft that was never posted has none.
    blocks = paper.posted_blocks;
    if (!blocks || paper.status === "draft") return null;
    status = paper.status === "approved" ? "approved" : "posted";
  } else {
    blocks = paper.blocks;
    status = paper.status;
  }
  if (!Array.isArray(blocks) || paperIsEmpty(blocks)) return null;
  return { status, blocks, postedAt: paper.posted_at, revisedAt: paper.revised_at, approvedAt: paper.approved_at, quorum: quorumText(res?.quorum), signature: res?.signature ?? null };
}
