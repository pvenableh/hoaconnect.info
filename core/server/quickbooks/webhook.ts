/**
 * QuickBooks webhook helpers (docs/spec-quickbooks.md §4, §5).
 *
 * `verifyIntuitSignature` checks Intuit's `intuit-signature` header: the
 * base64 HMAC-SHA256 of the raw body keyed by the app's verifier token.
 * `realmsOf` reads the company ids out of either payload shape. Neither
 * keeps or logs any body content.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

/** True only when `header` is the base64 HMAC-SHA256 of `raw` under `verifier`. */
export function verifyIntuitSignature(raw: Buffer, header: string | null, verifier: string): boolean {
  if (!header || !verifier || !Buffer.isBuffer(raw)) return false;
  const want = createHmac("sha256", verifier).update(raw).digest();
  const got = Buffer.from(header.trim(), "base64");
  if (got.length !== want.length) return false;
  return timingSafeEqual(got, want);
}

const REALM = /^[A-Za-z0-9_-]{1,32}$/;

function realmOf(v: unknown): string | null {
  const s = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : typeof v === "string" ? v.trim() : "";
  return REALM.test(s) ? s : null;
}

/**
 * Company ids in a webhook body: the classic `eventNotifications[].realmId`
 * and the CloudEvents array's `intuitaccountid`. Deduped, junk ignored.
 */
export function realmsOf(body: unknown): string[] {
  const found = new Set<string>();
  const add = (v: unknown) => {
    const r = realmOf(v);
    if (r) found.add(r);
  };
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  if (Array.isArray(body)) {
    for (const e of body) if (isObj(e)) add(e.intuitaccountid);
  } else if (isObj(body) && Array.isArray(body.eventNotifications)) {
    for (const n of body.eventNotifications) if (isObj(n)) add(n.realmId);
  }
  return [...found];
}
