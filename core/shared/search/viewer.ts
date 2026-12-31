/**
 * Who is searching. Built from what the access helpers already answered, and
 * handed to each owning module's own visibility rule: no rule is written here.
 */
import type { Actor } from "../permissions";
import { capabilitiesFor, hasCapability } from "../permissions";
import type { LedgerViewer } from "../ledger/visibility";
import type { MeetingViewer } from "../meetings/audience";
import type { AudienceResidency } from "../audience/reach";
import { managersMayGrantHelpers } from "../bank/past-helpers";
import { pastBooksAccess } from "../bank/past-access";

export interface SearchViewer {
  readonly userId: string;
  readonly actors: readonly Actor[];
  readonly admin: boolean;
  /** An ACTIVE membership in this community. */
  readonly active: boolean;
  readonly works: { meetings: boolean; documents: boolean; communications: boolean; directory: boolean };
  readonly meeting: MeetingViewer;
  readonly ledger: LedgerViewer;
  /** Ids of the sent emails delivered to this person. */
  readonly sentToMe: ReadonlySet<string>;
  /** Reads every member's charges (admin, or `money:read`). */
  readonly money: boolean;
  /** Which requests this person works: all, violations only, or none. */
  readonly requests: "all" | "violations" | null;
}

export function searchViewerFrom(input: {
  userId: string;
  actors: readonly Actor[];
  residency?: AudienceResidency;
  /** Manager grants for an active Property Manager membership, else null. */
  grants?: Record<string, boolean> | null;
  /** Helper and committee areas. */
  helps?: readonly string[];
  sentToMe?: Iterable<string>;
  /**
   * May open the directory: the answer of `GET /api/org/directory`'s own gate
   * (requireAreaWork(…, "directory")), asked by the caller. Not derived here,
   * so the people groups can never drift from that page's rule. Absent is no.
   */
  directory?: boolean;
  /** `hoa_organizations.modules`: the board's switch that opens Past Years to property managers. Absent is off. */
  modules?: unknown;
}): SearchViewer {
  const actors = input.actors;
  const admin = actors.includes("admin");
  const active = actors.includes("member");
  const board = actors.some((a) => a.startsWith("board_"));
  // As GET /api/org/ledger judges it (pastAccessFor).
  const readsPastBooks = pastBooksAccess({
    isAdmin: admin,
    caps: capabilitiesFor([...actors]),
    bookkeeper: input.grants?.bookkeeper === true,
    canGrant: !!input.grants && managersMayGrantHelpers(input.modules),
  }).canRead;
  const works = (area: string) => admin || input.grants?.[area] === true || !!input.helps?.includes(area);
  return {
    userId: input.userId,
    actors,
    admin,
    active,
    works: { meetings: works("meetings"), documents: works("documents"), communications: works("communications"), directory: input.directory === true },
    meeting: { works: works("meetings"), active, residency: input.residency ?? "none", board },
    ledger: { isAdmin: admin, isMember: active, isBoard: board, isManager: !!input.grants, readsPastBooks },
    sentToMe: new Set(input.sentToMe ?? []),
    // The money and request scopes P6's prompts use (core/shared/ai/prompts.ts).
    money: admin || (active && hasCapability([...actors], "money:read")),
    requests: admin || works("inquiries") ? "all" : works("violations") ? "violations" : null,
  };
}

/** Governing documents are read with a seat (`requireGoverningAccess`'s own test). */
export const readsGoverning = (viewer: SearchViewer): boolean => hasCapability([...viewer.actors], "governing:read");
