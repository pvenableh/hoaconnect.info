/**
 * What is "waiting" on a page: the assistant's pending proposals, counted
 * within one record or one area of the app (docs/plan-ai-companion.md §3.5).
 *
 * One definition for both ends. The server turns a scope into the filter it
 * counts with (`pending-count`), and the client uses the same scope to put the
 * cards for this page first in "Waiting for you", so the count on the mark and
 * the cards it opens can never describe different sets.
 *
 * Pure: no Vue, no Directus.
 */
import { ACTION_CATALOG } from "./actions";
import { deriveRouteFocus } from "./route-focus";

/** The proposals that reach people (an email, an announcement, a board note). They are approved one at a time. */
export const OUTBOUND_ACTION_TYPES: readonly string[] = ACTION_CATALOG.filter((a) => a.outbound).map((a) => a.key);

export const isOutboundType = (actionType: string | null | undefined): boolean =>
  !!actionType && OUTBOUND_ACTION_TYPES.includes(actionType);

/** What a page calls a record versus what `ai_actions.entity_type` calls it. */
const GROUNDED: Record<string, string> = { violation: "request", ticket: "request" };
export const groundedEntityType = (type: string): string => GROUNDED[type] ?? type;

export type WaitingScope =
  /** Everything waiting in the community. */
  | { kind: "all" }
  /** One record. */
  | { kind: "entity"; entityType: string; entityId: string }
  /** An area of the app: proposals about these kinds of record, or of these kinds of action. */
  | { kind: "area"; area: string; entityTypes?: string[]; actionTypes: string[] }
  /** An area no proposal belongs to: nothing to count, nothing to read. */
  | { kind: "none" };

/**
 * Route scope (`deriveRouteFocus`) → what proposals belong to it. A proposal is
 * in an area when its record is of one of the area's kinds, OR when it carries
 * no record at all (made from general chat, about something new) and its action
 * is one of the area's kinds. `communications` goes by action alone, whatever
 * the record. Scopes absent here cover the whole community; "none" has no cards.
 * Record kinds are the ones proposals carry: `entityRefFor` writes request,
 * member, project and task, and a page's own word (meeting, vendor, channel,
 * violation, ticket) otherwise. Money and documents have no proposal of their own.
 */
interface AreaDef {
  entityTypes?: string[];
  actionTypes: string[];
}
const AREAS: Record<string, AreaDef | "none"> = {
  requests: {
    entityTypes: ["request", "violation", "ticket"],
    actionTypes: ["create_request", "log_violation", "update_request_status", "assign_request"],
  },
  work: { entityTypes: ["project", "task"], actionTypes: ["create_task", "assign_vendor", "set_due_date"] },
  governance: { entityTypes: ["meeting"], actionTypes: ["schedule_meeting"] },
  people: { entityTypes: ["member", "vendor"], actionTypes: ["update_member_field"] },
  communications: { actionTypes: [...OUTBOUND_ACTION_TYPES] },
  money: "none",
  documents: "none",
  settings: "none",
};

const TYPE_RE = /^[a-z][a-z_]{0,39}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface WaitingScopeInput {
  entityType?: unknown;
  entityId?: unknown;
  route?: unknown;
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * A scope from what a caller sent, or `null` when what it sent is not valid
 * (half an entity, a type or id of the wrong shape, a route that is not a path).
 * A record wins over a route; neither is the whole community.
 */
export function parseWaitingScope(input: WaitingScopeInput): WaitingScope | null {
  // A repeated query parameter arrives as an array, a number as a number: neither is a scope.
  for (const v of [input.entityType, input.entityId, input.route]) {
    if (v !== undefined && v !== null && typeof v !== "string") return null;
  }
  const type = text(input.entityType);
  const id = text(input.entityId);
  if (type || id) {
    if (!type || !id || !TYPE_RE.test(type) || !ID_RE.test(id)) return null;
    return { kind: "entity", entityType: groundedEntityType(type), entityId: id };
  }
  const route = text(input.route);
  if (!route) return { kind: "all" };
  if (route.length > 300 || !route.startsWith("/") || route.startsWith("//")) return null;
  const path = route.split(/[?#]/)[0]!;
  const { scope } = deriveRouteFocus(path);
  const area = AREAS[scope];
  if (area === "none") return { kind: "none" };
  if (!area) return { kind: "all" };
  return { kind: "area", area: scope, ...area };
}

/** The filter fields a scope adds to "this community's pending proposals". */
export function waitingScopeFilter(scope: WaitingScope): Record<string, unknown> {
  switch (scope.kind) {
    case "entity":
      return { entity_type: { _eq: scope.entityType }, entity_id: { _eq: scope.entityId } };
    case "area":
      // Keys beside `organization` and `status` are ANDed with them: this only narrows.
      if (!scope.entityTypes) return { action_type: { _in: scope.actionTypes } };
      return {
        _or: [
          { entity_type: { _in: scope.entityTypes } },
          { _and: [{ entity_type: { _null: true } }, { action_type: { _in: scope.actionTypes } }] },
        ],
      };
    default:
      return {};
  }
}

/** The fields of a proposal a scope looks at. */
export interface WaitingCard {
  action_type: string;
  entity_type?: string | null;
  entity_id?: string | null;
}

/** Whether a proposal belongs to a scope: the client's counterpart of `waitingScopeFilter`. */
export function inWaitingScope(card: WaitingCard, scope: WaitingScope): boolean {
  switch (scope.kind) {
    case "all":
      return true;
    case "none":
      return false;
    case "entity":
      return card.entity_type === scope.entityType && String(card.entity_id ?? "") === scope.entityId;
    case "area":
      if (!scope.entityTypes) return scope.actionTypes.includes(card.action_type);
      return card.entity_type
        ? scope.entityTypes.includes(card.entity_type)
        : scope.actionTypes.includes(card.action_type);
  }
}

/** The page's own cards first, the rest after, each group in its given order. */
export function waitingFirst<T extends WaitingCard>(cards: readonly T[], scope: WaitingScope): T[] {
  if (scope.kind === "all") return [...cards];
  const mine = cards.filter((c) => inWaitingScope(c, scope));
  return [...mine, ...cards.filter((c) => !inWaitingScope(c, scope))];
}

/** The Summon mark's words: "Ask about {page}" when nothing waits, "{N} waiting. Review" when something does. */
export function summonLabel(page: string | null | undefined, waiting: number): string {
  if (waiting > 0) return `${waiting} waiting. Review`;
  const name = (page ?? "").trim();
  return name ? `Ask about ${name}` : "Ask about this page";
}
