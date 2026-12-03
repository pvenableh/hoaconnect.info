/**
 * The demo community's Ledger: entries for things the demo really holds, so a
 * resident opening the Ledger reads a community's recent record rather than
 * "Nothing recorded yet".
 *
 * Only what happened in the demo's own data is written: each published
 * document, and each expense paid in the last three months. Every entry comes
 * from the builder the app uses when the same thing happens for real, so it
 * reads, and is filtered, exactly like one. No vote is invented: a decided
 * poll would need ballots nobody cast.
 *
 * The Ledger is append-only, so the reset never rewrites these. It adds only
 * what is missing, matched by event type and title, which survives the seed
 * replacing an expense row with a new id.
 *
 * Pure: the scenario reads the rows and writes what this returns.
 */
import type { LedgerActor, LedgerEntry } from "../ledger/entry";
import { buildDocumentPublishedEntry, buildExpenseRecordedEntry } from "../ledger/entries";

/** The label the expense form shows, as the pay route records it. */
const CATEGORY_LABELS: Record<string, string> = {
  maintenance: "Maintenance",
  utilities: "Utilities",
  insurance: "Insurance",
  landscaping: "Landscaping",
  admin: "Administration",
  other: "Other",
};

/** How far back paid expenses are recorded: enough for a few months of record. */
export const DEMO_LEDGER_DAYS = 92;

export interface DemoLedgerInput {
  organizationId: string;
  organizationName: string;
  actor: LedgerActor;
  now: Date;
  documents: readonly { id: string; title: string; status: string; date_published?: string | null; folder?: string | null }[];
  expenses: readonly {
    id: string;
    title: string;
    vendor?: string | null;
    amount: unknown;
    category?: string | null;
    status: string;
    expense_date?: string | null;
    paid_date?: string | null;
    paid_reference?: string | null;
    paid_without_approval?: boolean | null;
  }[];
  /** `${event_type}|${payload.title}` of the entries already there. */
  existing: ReadonlySet<string>;
}

export const demoLedgerKey = (eventType: string, title: string | null | undefined) => `${eventType}|${title ?? ""}`;

/** The entries the demo's Ledger is missing, oldest first. */
export function demoLedgerEntries(input: DemoLedgerInput): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  const base = { organizationId: input.organizationId, organizationName: input.organizationName, actor: input.actor };
  const since = new Date(input.now.getTime() - DEMO_LEDGER_DAYS * 86_400_000).toISOString().slice(0, 10);
  const nowIso = input.now.toISOString();

  for (const d of input.documents) {
    if (d.status !== "published" || input.existing.has(demoLedgerKey("document_published", d.title))) continue;
    const entry = buildDocumentPublishedEntry({
      ...base,
      document: { documentId: d.id, title: d.title, categoryName: d.folder ?? null },
      previousStatus: "draft",
      occurredAt: d.date_published ?? nowIso,
    });
    if (entry) out.push(entry);
  }

  for (const e of input.expenses) {
    const paid = (e.paid_date ?? e.expense_date ?? "").slice(0, 10);
    if (e.status !== "paid" || !paid || paid < since || paid > nowIso.slice(0, 10)) continue;
    if (input.existing.has(demoLedgerKey("expense_recorded", e.title))) continue;
    const entry = buildExpenseRecordedEntry({
      ...base,
      expense: {
        expenseId: e.id,
        title: e.title,
        vendor: e.vendor ?? null,
        categoryLabel: CATEGORY_LABELS[String(e.category ?? "")] ?? null,
        amount: e.amount,
        paidDate: paid,
      },
      previousStatus: "approved",
      occurredAt: `${paid}T15:00:00.000Z`,
      paidBy: input.actor.name,
      paidReference: e.paid_reference ?? null,
      paidWithoutApproval: e.paid_without_approval === true,
    });
    if (entry) out.push(entry);
  }

  return out.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
}
