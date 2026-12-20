/**
 * The community's brand for a generated document
 * (docs/plan-branded-documents.md §3.2): the one loader of its logo, colour,
 * name and address. A caller adds `DOCUMENT_BRAND_FIELDS` to the organization
 * read it already makes, then hands the row to `documentBrand`, which reads at
 * most one image. Nothing here throws: an image that cannot be read is logged
 * and the letterhead carries the name alone.
 */
import { readAssetArrayBuffer } from "@directus/sdk";
import { pngSize, type DocumentBrand } from "#core/shared/documents/letterhead";
import { addressLines } from "#core/shared/money/launch-kit";

/** What `documentBrand` reads of a `hoa_organizations` row. */
export const DOCUMENT_BRAND_FIELDS = [
  "id", "name", "legal_name", "street_address", "city", "state", "zip", "email", "phone",
  "settings.logo", "settings.icon", "settings.colors",
] as const;

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

const textOf = (v: unknown): string => String(v ?? "").trim();

/** The community's colour as it is set (`settings.colors[0].primary`); null when none is. */
export function documentAccent(org: Record<string, any> | null | undefined): string | null {
  const c = Array.isArray(org?.settings?.colors) ? org!.settings.colors[0]?.primary : null;
  return typeof c === "string" && c.trim() ? c.trim() : null;
}

/**
 * Images by community and file, so a batch reads each once and a new logo (a new
 * file) shows at once. The promise is kept, so two documents drawn together share
 * one read; a failed read is dropped and tried again next time.
 */
const images = new Map<string, Promise<Uint8Array | null>>();
const CACHE_MAX = 100;

export const resetDocumentBrandCache = (): void => images.clear();

function image(orgId: string, fileId: string | null): Promise<Uint8Array | null> {
  if (!fileId) return Promise.resolve(null);
  const key = `${orgId}:${fileId}`;
  const kept = images.get(key);
  if (kept) return kept;
  const read = readPng(orgId, fileId).then((bytes) => {
    if (!bytes) images.delete(key);
    return bytes;
  });
  if (images.size >= CACHE_MAX) images.delete(images.keys().next().value!);
  images.set(key, read);
  return read;
}

async function readPng(orgId: string, fileId: string): Promise<Uint8Array | null> {
  try {
    const raw = await getTypedDirectus().request((readAssetArrayBuffer as any)(fileId, { width: 300, format: "png", fit: "inside" }));
    const bytes = new Uint8Array(raw as ArrayBuffer);
    // Directus sends an SVG back as it is; the letterhead can only draw a PNG.
    if (!pngSize(bytes)) throw new Error("not a PNG");
    return bytes;
  } catch (e: any) {
    console.warn("[document-brand] image not read", { orgId, fileId, message: e?.message ?? String(e) });
    return null;
  }
}

/** The brand of an organization row read with `DOCUMENT_BRAND_FIELDS`. */
export async function documentBrand(org: Record<string, any> | null | undefined): Promise<DocumentBrand> {
  const orgId = textOf(org?.id);
  const logo = await image(orgId, idOf(org?.settings?.logo));
  const icon = logo ? null : await image(orgId, idOf(org?.settings?.icon));
  return {
    name: textOf(org?.name),
    legalName: textOf(org?.legal_name) || null,
    addressLines: addressLines({ line1: org?.street_address, city: org?.city, state: org?.state, zip: org?.zip }),
    accent: documentAccent(org),
    logo,
    icon,
    contactLine: [textOf(org?.email), textOf(org?.phone)].filter(Boolean).join(" · ") || null,
  };
}
