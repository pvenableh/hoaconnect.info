/**
 * The pay link's token and short code (docs/spec-pay-link.md §2.2, §2.3,
 * D-100, D-102). Pure: the keys and the clock are passed in, as in
 * `quickbooks/state.ts`.
 *
 * Token: 37 bytes, base64url without padding (50 characters):
 *
 *   0       version (0x01 a pay link; 0x02 a resend handle, §2.6)
 *   1–16    pay_links.id (UUID, 16 raw bytes)
 *   17–20   expiry, uint32 big-endian, Unix seconds
 *   21–36   HMAC-SHA256 over bytes 0–20, first 16 bytes
 *
 * It holds no org, member, amount or name: those come from the row.
 *
 * Short code: 10 Crockford base32 symbols derived from the link id, never
 * stored. The row stores only `codeHash(code)`.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const PAY_TOKEN_VERSION = 0x01;
/** The resend handle `/p/[code]` puts on `/pay/expired?l=` (§2.6): same layout, 15 minutes. */
export const RESEND_HANDLE_VERSION = 0x02;
export const RESEND_HANDLE_TTL_S = 15 * 60;

/** Links work for 60 days (Decided 4). */
export const PAY_LINK_TTL_DAYS = 60;
export const PAY_LINK_TTL_S = PAY_LINK_TTL_DAYS * 86_400;
/** A secret shorter than this means links are off everywhere (§2.2). */
export const PAY_LINK_MIN_KEY_BYTES = 32;

const TOKEN_BYTES = 37;
const SIGNED_BYTES = 21;
const TAG_BYTES = 16;
export const PAY_TOKEN_LENGTH = 50;
const TOKEN_RE = /^[A-Za-z0-9_-]{50}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PayTokenError = "malformed" | "bad_signature" | "expired";
export interface PayTokenClaims {
  linkId: string;
  /** Expiry, Unix seconds. */
  exp: number;
}
export type PayTokenResult = PayTokenClaims | { error: PayTokenError; linkId?: string };

/**
 * The keys from the environment: current first, then previous during a
 * rotation. Each is base64 and must decode to at least 32 bytes; an empty
 * list means pay links are off.
 */
export function payLinkKeys(current: string | null | undefined, previous?: string | null): Buffer[] {
  const out: Buffer[] = [];
  for (const raw of [current, previous]) {
    const v = (raw ?? "").trim();
    if (!v) continue;
    const key = Buffer.from(v, "base64");
    if (key.length >= PAY_LINK_MIN_KEY_BYTES) out.push(key);
  }
  return out;
}

const tag = (bytes: Buffer, key: Buffer): Buffer => createHmac("sha256", key).update(bytes).digest().subarray(0, TAG_BYTES);

function uuidBytes(id: string): Buffer {
  if (!UUID_RE.test(id)) throw new Error("pay link id must be a UUID");
  return Buffer.from(id.replace(/-/g, ""), "hex");
}

function uuidOf(bytes: Buffer): string {
  const h = bytes.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function signPayToken(claims: PayTokenClaims, key: Buffer, version: number = PAY_TOKEN_VERSION): string {
  if (!Number.isInteger(claims.exp) || claims.exp < 0 || claims.exp > 0xffffffff) throw new Error("pay link expiry out of range");
  const buf = Buffer.alloc(TOKEN_BYTES);
  buf[0] = version;
  uuidBytes(claims.linkId).copy(buf, 1);
  buf.writeUInt32BE(claims.exp, 17);
  tag(buf.subarray(0, SIGNED_BYTES), key).copy(buf, SIGNED_BYTES);
  return buf.toString("base64url");
}

/**
 * The link id and expiry of a well-signed token, or why not. The signature
 * is checked before the expiry, so `expired` always means a token we made
 * (and carries its link id, for the resend). Each key is tried in turn
 * (current, then previous). A version other than the one expected is
 * `malformed`.
 */
export function verifyPayToken(token: string | null | undefined, keys: Buffer[], now: Date, version: number = PAY_TOKEN_VERSION): PayTokenResult {
  if (typeof token !== "string" || !TOKEN_RE.test(token) || !keys.length) return { error: "malformed" };
  const buf = Buffer.from(token, "base64url");
  // Base64url has slack bits in the last symbol: only the canonical spelling is accepted.
  if (buf.length !== TOKEN_BYTES || buf.toString("base64url") !== token) return { error: "malformed" };
  if (buf[0] !== version) return { error: "malformed" };
  const signed = buf.subarray(0, SIGNED_BYTES);
  const got = buf.subarray(SIGNED_BYTES);
  if (!keys.some((k) => timingSafeEqual(tag(signed, k), got))) return { error: "bad_signature" };
  const linkId = uuidOf(buf.subarray(1, 17));
  const exp = buf.readUInt32BE(17);
  if (Math.floor(now.getTime() / 1000) >= exp) return { error: "expired", linkId };
  return { linkId, exp };
}

export const isTokenError = (r: PayTokenResult): r is { error: PayTokenError; linkId?: string } => "error" in r;

/** The expiry a link minted now carries: 60 days, whole seconds. */
export const payLinkExpiry = (now: Date): number => Math.floor(now.getTime() / 1000) + PAY_LINK_TTL_S;

// ── The short code (§2.3) ────────────────────────────────────────────────────

export const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const PAY_CODE_LENGTH = 10;

/** The link's code: the first 50 bits of HMAC("code:" + id) in Crockford base32. */
export function payLinkCode(linkId: string, key: Buffer): string {
  const mac = createHmac("sha256", key).update(`code:${linkId.toLowerCase()}`).digest();
  let out = "";
  let acc = 0;
  let bits = 0;
  let i = 0;
  while (out.length < PAY_CODE_LENGTH) {
    acc = (acc << 8) | mac[i++]!;
    bits += 8;
    while (bits >= 5 && out.length < PAY_CODE_LENGTH) {
      bits -= 5;
      out += CROCKFORD[(acc >> bits) & 31];
    }
    acc &= (1 << bits) - 1;
  }
  return out;
}

/** Printed as `K7M2-QX9R-4T`. */
export const formatPayCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;

/**
 * A typed code, forgiven: case ignored, `-` and spaces dropped, I and L read
 * as 1, O as 0, U as V. Null when it is not 10 Crockford symbols (refused
 * with no read).
 */
export function normalizePayCode(input: string | null | undefined): string | null {
  if (typeof input !== "string" || input.length > 40) return null;
  const s = input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0")
    .replace(/U/g, "V");
  if (s.length !== PAY_CODE_LENGTH) return null;
  for (const ch of s) if (!CROCKFORD.includes(ch)) return null;
  return s;
}

/** `pay_links.code_hash`: hex HMAC("lookup:" + code). */
export const payCodeHash = (code: string, key: Buffer): string => createHmac("sha256", key).update(`lookup:${code}`).digest("hex");
