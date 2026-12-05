/**
 * The signed OAuth `state` (docs/spec-quickbooks.md §4-5). Bound to one
 * organization and user, expires, and is checked against a nonce cookie so a
 * state lifted from another browser is useless. Pure: the key and the clock
 * are passed in.
 *
 * Format: base64url(JSON payload) "." base64url(HMAC-SHA256 of the first part).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export interface StatePayload {
  orgId: string;
  userId: string;
  nonce: string;
  /** Expiry, epoch milliseconds. */
  exp: number;
}

/** Spec: the state lives ten minutes. */
export const STATE_TTL_MS = 10 * 60_000;

function mac(body: string, key: Buffer): Buffer {
  return createHmac("sha256", key).update(body).digest();
}

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export function signState(p: StatePayload, key: Buffer): string {
  const body = Buffer.from(JSON.stringify({ o: p.orgId, u: p.userId, n: p.nonce, e: p.exp })).toString("base64url");
  return `${body}.${mac(body, key).toString("base64url")}`;
}

/**
 * The org and user the state was issued for, or null: malformed, bad
 * signature, expired, cookie nonce missing or different, or (when given) a
 * different organization than `expectedOrgId`.
 */
export function verifyState(
  state: string | null | undefined,
  cookieNonce: string | null | undefined,
  key: Buffer,
  now: Date,
  expectedOrgId?: string,
): { orgId: string; userId: string } | null {
  if (!state || !cookieNonce) return null;
  const parts = state.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, sig] = parts as [string, string];
  if (!safeEqual(Buffer.from(sig, "base64url"), mac(body, key))) return null;
  let p: { o?: unknown; u?: unknown; n?: unknown; e?: unknown };
  try {
    p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof p.o !== "string" || typeof p.u !== "string" || typeof p.n !== "string" || typeof p.e !== "number") return null;
  if (now.getTime() >= p.e) return null;
  if (!safeEqual(Buffer.from(p.n), Buffer.from(cookieNonce))) return null;
  if (expectedOrgId !== undefined && p.o !== expectedOrgId) return null;
  return { orgId: p.o, userId: p.u };
}
