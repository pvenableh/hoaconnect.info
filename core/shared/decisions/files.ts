/**
 * A decision's files as the routes give them (docs/spec-decisions.md, "Rich
 * options"): the cover, and each option's images and attachments in order.
 * Every file is a record file, served only through the asset proxy
 * (`/api/directus/assets/:id`, `mayOpenDecisionFile`), so the URL is that and
 * never a Directus one.
 *
 * Pure: no Directus.
 */
import { refId } from "./records";

export interface DecisionFileOut {
  readonly id: string;
  readonly type: string | null;
  readonly title: string | null;
  readonly filename: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly sort: number | null;
  readonly url: string;
  /** "light" or "dark", measured at upload; null before the backfill or for a non-image. */
  readonly tone: "light" | "dark" | null;
}

const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** A junction row (`directus_files_id` expanded), a file row or a bare file id, as the routes return it. */
export function decisionFileOut(file: any, sort: number | null = null): DecisionFileOut | null {
  const f = file && typeof file === "object" && "directus_files_id" in file ? file.directus_files_id : file;
  const id = refId(f);
  if (!id) return null;
  const obj = f && typeof f === "object" ? f : {};
  return {
    id,
    type: obj.type ?? null,
    title: obj.title ?? null,
    filename: obj.filename_download ?? null,
    width: num(obj.width),
    height: num(obj.height),
    sort: num(file?.sort) ?? sort,
    url: `/api/directus/assets/${id}`,
    tone: obj.tone === "light" || obj.tone === "dark" ? obj.tone : null,
  };
}

/** Junction rows grouped by option row id, each list in its order. */
export function filesByOption(rows: readonly any[] | undefined): Map<string, DecisionFileOut[]> {
  const out = new Map<string, DecisionFileOut[]>();
  const sorted = [...(rows ?? [])].sort((a, b) => (num(a?.sort) ?? 0) - (num(b?.sort) ?? 0));
  for (const row of sorted) {
    const option = refId(row?.hoa_poll_options_id);
    const file = decisionFileOut(row);
    if (!option || !file) continue;
    out.set(option, [...(out.get(option) ?? []), file]);
  }
  return out;
}
