// Editing presence (plan-inbox-and-presence §3.1). Pure rules, no I/O.
//
// A beat is a timestamp on a `hoa_presence` row; it is good for a little over
// two missed beats. A closed tab just ages out; `leaving` clears it early.

/** The client beats this often while an editor is open and its tab is visible. */
export const EDITING_BEAT_MS = 15_000;
/** A beat counts this long. */
export const EDITING_LIFE_MS = 40_000;
/** Clock skew tolerated between this server's clock and a stored stamp. */
export const EDITING_SKEW_MS = 5_000;

export function isEditingNow(beatAt: string | Date | null | undefined, now: Date): boolean {
  if (!beatAt) return false;
  const t = new Date(beatAt).getTime();
  if (!Number.isFinite(t)) return false;
  const age = now.getTime() - t;
  return age >= -EDITING_SKEW_MS && age <= EDITING_LIFE_MS;
}

/** Oldest `beat_at` that still counts at `now`, for a `_gte` filter. */
export function editingSince(now: Date): string {
  return new Date(now.getTime() - EDITING_LIFE_MS).toISOString();
}

/** Directus has no composite unique key, so the row's identity is this string. */
export function presenceKey(organization: string, user: string, collection: string, id: string): string {
  return `${organization}|${user}|${collection}|${id}`;
}

/** "Dana is editing this too" / "Dana and Sam are…" / "Dana, Sam and Lee are…" / "Dana, Sam and 2 others are…". */
export function editingLine(names: readonly string[]): string {
  const n = names.filter(Boolean);
  if (n.length === 0) return "";
  if (n.length === 1) return `${n[0]} is editing this too`;
  if (n.length === 2) return `${n[0]} and ${n[1]} are editing this too`;
  if (n.length === 3) return `${n[0]}, ${n[1]} and ${n[2]} are editing this too`;
  return `${n[0]}, ${n[1]} and ${n.length - 2} others are editing this too`;
}

// Save notes (spec-presence §3): who last saved a record through a route that
// writes with the app's token. Kept in `hoa_presence` under a collection name
// no editor beats on, so presence never shows them.

export const SAVE_NOTE_PREFIX = "saved:";
/** How far a note's time may sit from the row's `date_updated` and still be that save. */
export const SAVE_NOTE_WINDOW_MS = 15_000;

export function saveNoteKey(collection: string, id: string): string {
  return `saved|${collection}|${id}`;
}

/** The note was written just after the save that stamped the row `at`. */
export function saveNoteMatches(noteAt: string | null | undefined, at: string | null | undefined): boolean {
  if (!noteAt || !at) return false;
  const a = new Date(noteAt).getTime();
  const b = new Date(at).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= SAVE_NOTE_WINDOW_MS;
}
