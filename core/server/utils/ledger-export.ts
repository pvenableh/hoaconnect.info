/**
 * Lines for the files an accountant takes away (docs/spec-month-close.md §9, §11; packages Y.2, Y.5).
 * Read with the app's client in one batch; owners appear by name and unit only (spec §7.1).
 */
import { readItemsBatch } from "./directus-graphql";
import type { JournalLine } from "#core/shared/ledger/pack/journal";

const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);

export interface ExportRange {
  /** Inclusive ISO days. */
  from: string;
  to: string;
}

export async function loadJournal(orgId: string, range: ExportRange): Promise<{ lines: JournalLine[]; closing: Set<string>; fundNames: Record<string, string>; labels: Record<string, string> }> {
  const org = { organization: { _eq: orgId } };
  const read = await readItemsBatch<string>({
    lines: {
      collection: "ledger_lines",
      filter: { ...org, entry_date: { _gte: range.from, _lte: range.to } },
      fields: ["entry.id", "entry.rule", "entry.kind", "entry.memo", "entry.made_by", "entry.approval", "entry.source_collection", "entry.source_id", "entry_date", "fund", "account", "amount_cents", "member.id", "member.first_name", "member.last_name", "unit.unit_number", "charge"],
      sort: ["entry_date", "id"],
      limit: -1,
    },
    funds: { collection: "finance_funds", filter: org, fields: ["id", "name"], limit: -1 },
    labels: { collection: "ledger_account_labels", filter: org, fields: ["account", "label"], limit: -1 },
  });
  const closing = new Set<string>();
  const lines = ((read.lines ?? []) as any[]).map((l): JournalLine => {
    const e = (l.entry && typeof l.entry === "object" ? l.entry : {}) as Record<string, any>;
    const id = String(e.id ?? idOf(l.entry) ?? "");
    if (e.kind === "closing") closing.add(id);
    const m = l.member && typeof l.member === "object" ? (l.member as Record<string, any>) : null;
    return {
      entry: id,
      entry_date: String(l.entry_date),
      rule: String(e.rule ?? ""),
      kind: String(e.kind ?? "event"),
      memo: e.memo ?? null,
      made_by: e.made_by ?? null,
      source: e.source_collection ? `${e.source_collection}:${e.source_id ?? ""}` : null,
      fund: idOf(l.fund) ?? "",
      account: String(l.account),
      amount_cents: Number(l.amount_cents) || 0,
      member_name: m ? [m.first_name, m.last_name].filter(Boolean).join(" ").trim() || null : null,
      member: m ? String(m.id ?? "") || null : null,
      charge: idOf(l.charge),
      approved: !!idOf(e.approval),
      unit: l.unit && typeof l.unit === "object" ? ((l.unit as any).unit_number ?? null) : null,
    };
  });
  return {
    lines,
    closing,
    fundNames: Object.fromEntries(((read.funds ?? []) as any[]).map((f) => [String(f.id), String(f.name ?? "Fund")])),
    labels: Object.fromEntries(((read.labels ?? []) as any[]).map((l) => [String(l.account), String(l.label)])),
  };
}
