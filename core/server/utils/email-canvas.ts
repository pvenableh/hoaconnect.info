/**
 * Does `builder_canvas` exist yet (scripts/add-email-canvas-fields.ts,
 * `pnpm add:email-canvas`)? Until it does, saves leave the canvas out and reads
 * don't ask for it, so a builder draft reopens as MJML, as it always has. A yes
 * is kept for the process, a no (or a failed read) for a minute.
 */
import * as sdk from "@directus/sdk";

export const CANVAS_FIELD = "builder_canvas";
type CanvasCollection = "hoa_emails" | "hoa_email_templates";

const NEGATIVE_TTL_MS = 60_000;
const cached = new Map<CanvasCollection, { value: boolean; at: number }>();

export async function hasCanvasField(directus: { request: (op: any) => Promise<any> }, collection: CanvasCollection): Promise<boolean> {
  const now = Date.now();
  const hit = cached.get(collection);
  if (hit && (hit.value || now - hit.at < NEGATIVE_TTL_MS)) return hit.value;
  let value = false;
  try {
    // Looked up at call time, so a test's partial mock of the SDK still loads this file.
    const rows = await directus.request((sdk as any).readFieldsByCollection(collection));
    value = Array.isArray(rows) && rows.some((r: any) => r?.field === CANVAS_FIELD);
  } catch {
    /* read again in a minute */
  }
  cached.set(collection, { value, at: now });
  return value;
}

/** Tests only. */
export function _resetCanvasFieldCache(): void {
  cached.clear();
}
