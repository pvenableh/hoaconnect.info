/**
 * What a bank's own words say about a transfer between accounts
 * (docs/spec-bank-history-import.md F11). Both sides of a Chase transfer carry
 * the same transaction number and name the other account's last four. Pure.
 */
const TRANSFER = /^online\s+transfer\s+(to|from)\s+[a-z]+\s*\.{2,}\s*(\d{4})\s+transaction\s*#\s*:?\s*(\d+)/i;

/** "Online Transfer to MMA ...2222 transaction#: 20000000001 03/05" */
export function transferTextOf(name: string | null | undefined): { direction: "to" | "from"; last4: string; ref: string } | null {
  const m = TRANSFER.exec(String(name ?? "").trim());
  return m ? { direction: m[1]!.toLowerCase() as "to" | "from", last4: m[2]!, ref: m[3]! } : null;
}
