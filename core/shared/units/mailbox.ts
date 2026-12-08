/** A unit's mailbox number as stored: trimmed text of at most 40 characters, or null. */
export function mailboxInput(v: unknown): string | null {
  return v == null ? null : String(v).trim().slice(0, 40) || null;
}
