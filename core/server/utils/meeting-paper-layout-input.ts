/**
 * The layout input for a meeting paper, built in one place: the PDF is drawn from it, and a signed
 * set of minutes is recorded and hashed from it (core/server/utils/minutes-signature.ts), so what was
 * signed is what the PDF prints from the meeting and the two cannot disagree.
 */
import type { PaperBlock, PaperKind, PaperStatus } from "#core/shared/meetings/paper/blocks";
import { attendeesFromRows, type PaperLayoutInput } from "#core/shared/meetings/paper/layout";
import { orgTimeZone } from "#core/shared/org-timezone";

export interface PaperLayoutSource {
  meeting: Record<string, any>;
  org: Record<string, any> | null | undefined;
  kind: PaperKind;
  status: PaperStatus;
  blocks: readonly PaperBlock[];
  postedAt?: string | null;
  revisedAt?: string | null;
  approvedAt?: string | null;
  /** The working copy for someone who works meetings, not what members see. */
  preview?: boolean;
  /** Signed minutes: the line that replaces the blank signature lines. */
  signature?: { line: string } | null;
}

export function paperLayoutInput(src: PaperLayoutSource): PaperLayoutInput {
  return {
    kind: src.kind,
    status: src.status,
    blocks: src.blocks,
    meeting: {
      title: src.meeting.title ?? null,
      meeting_date: src.meeting.meeting_date ?? null,
      end_date: src.meeting.end_date ?? null,
      location: src.meeting.location ?? null,
      virtual_url: src.meeting.virtual_url ?? null,
    },
    attendees: attendeesFromRows(src.meeting.attendees),
    quorum: src.meeting.quorum ?? null,
    community: String(src.org?.name ?? "").trim(),
    timeZone: orgTimeZone(src.org),
    postedAt: src.postedAt ?? null,
    revisedAt: src.revisedAt ?? null,
    approvedAt: src.approvedAt ?? null,
    preview: src.preview === true,
    signature: src.signature ?? null,
  };
}
