/**
 * The block builder's canvas as it is stored with a draft or a template
 * (`builder_canvas`, a JSON field on hoa_emails and hoa_email_templates), so
 * both reopen as blocks. The email itself is still `content`, the assembled
 * MJML: nothing that sends or renders an email reads the canvas.
 *
 * Each placed block keeps a copy of its library block's source. Reopening then
 * assembles exactly what was saved, whatever has since happened to the library.
 */
import type { HoaNewsletterBlock } from "../../types/directus";
import type { CanvasBlock } from "./blocks";

type StoredSource = Pick<HoaNewsletterBlock, "id" | "name" | "slug" | "category" | "mjml_source" | "variables_schema">;

export interface StoredCanvas {
  version: 1;
  backgroundColor: string;
  blocks: Array<{ block: StoredSource; variables: Record<string, string | number | boolean> }>;
}

const DEFAULT_BACKGROUND = "#f4f4f4";

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function storedVariables(raw: unknown): StoredCanvas["blocks"][number]["variables"] {
  const out: StoredCanvas["blocks"][number]["variables"] = {};
  if (!isRecord(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") out[key] = value;
  }
  return out;
}

const storedSource = (b: Record<string, unknown> | HoaNewsletterBlock): StoredSource => ({
  id: String(b.id),
  name: String(b.name ?? ""),
  slug: String(b.slug ?? ""),
  category: (b.category ?? null) as StoredSource["category"],
  mjml_source: String(b.mjml_source ?? ""),
  variables_schema: (b.variables_schema ?? null) as StoredSource["variables_schema"],
});

/** The canvas to store, in order; null when there is nothing on it. */
export function storeCanvas(blocks: CanvasBlock[], backgroundColor: string): StoredCanvas | null {
  if (!blocks.length) return null;
  return {
    version: 1,
    backgroundColor,
    blocks: [...blocks]
      .sort((a, b) => a.sort - b.sort)
      .map((b) => ({ block: storedSource(b.block), variables: storedVariables(b.variables) })),
  };
}

/**
 * A stored canvas read back (an object, or JSON text), or null when it is
 * missing, empty or not one we wrote: a block that can't be read would be lost
 * on the next save, so a damaged canvas is refused whole and the email opens
 * as MJML.
 */
export function readCanvas(raw: unknown): StoredCanvas | null {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.blocks) || !value.blocks.length) return null;
  const blocks: StoredCanvas["blocks"] = [];
  for (const b of value.blocks) {
    if (!isRecord(b) || !isRecord(b.block) || b.block.id == null || typeof b.block.mjml_source !== "string") return null;
    blocks.push({ block: storedSource(b.block), variables: storedVariables(b.variables) });
  }
  return {
    version: 1,
    backgroundColor: typeof value.backgroundColor === "string" ? value.backgroundColor : DEFAULT_BACKGROUND,
    blocks,
  };
}
