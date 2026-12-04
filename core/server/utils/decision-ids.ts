/**
 * Deterministic ids for decisions (docs/spec-decisions.md, "The records").
 *
 * A UUIDv5 (RFC 9562 §5.5) of a fixed namespace and a name. The same inputs
 * always give the same id, so:
 *  - an option row's id is `decisionOptionId(poll, key)`: the option migration
 *    is idempotent, and a key reused by another poll (`o1`, `o2` on the live
 *    test data) gets its own row;
 *  - step 2's vote rows use the same function over (poll, unit) and
 *    (poll, member[, option]), so two owners voting at once collide on the
 *    primary key instead of making two votes.
 *
 * Node only (SHA-1 from node:crypto); scripts import it as well as routes.
 */
import { createHash } from "node:crypto";

/** The namespace every decision id is made in. Never change it: ids already written depend on it. */
export const DECISION_ID_NAMESPACE = "a0a28b9b-509b-4947-816a-2e7fb770589d";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A UUIDv5 of `name` in `namespace`. */
export function uuidV5(name: string, namespace: string = DECISION_ID_NAMESPACE): string {
  if (!UUID_RE.test(namespace)) throw new Error(`Not a UUID namespace: ${namespace}`);
  const ns = Buffer.from(namespace.replace(/-/g, ""), "hex");
  const hash = createHash("sha1").update(ns).update(name, "utf8").digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 9562 variant
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The `hoa_poll_options` row id of a poll's option key. */
export function decisionOptionId(pollId: string, key: string): string {
  return uuidV5(`option:${pollId}:${key}`);
}

/** A ballot's vote row for a unit: two owners voting at once collide here, so the second is a change. */
export function ballotVoteId(pollId: string, unitId: string): string {
  return uuidV5(`vote:${pollId}:unit:${unitId}`);
}

/** A poll's vote row for a member: one per (poll, member), or per (poll, member, option) on a multiple-choice poll. */
export function pollVoteId(pollId: string, memberId: string, optionKey?: string | null): string {
  return uuidV5(optionKey ? `vote:${pollId}:member:${memberId}:option:${optionKey}` : `vote:${pollId}:member:${memberId}`);
}
