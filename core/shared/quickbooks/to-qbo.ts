/**
 * A record in our words (push.ts `QboWrite`) as the body Intuit's
 * Accounting API takes (docs/spec-quickbooks-push.md §5.1). Pure; the adapter
 * (core/server/connections/quickbooks.ts, Q.3) posts it.
 *
 * - Invoices and credit memos go with `EmailStatus: "NotSet"` and no billing
 *   email: QuickBooks never emails an owner because of us. Nothing here ever
 *   carries an email address.
 * - Every note starts with our marker (`HOA Connect hc:<source id>`), as
 *   `PrivateNote` (`Notes` on a customer).
 * - An update sends the whole record with the invoice's `Id` and `SyncToken`
 *   (`sparse: false`); a void sends `Id` and `SyncToken` alone, with
 *   `operation: "void"`.
 * - `transferAs: "journal"` writes a transfer as a journal entry between the
 *   two accounts (§9, if `Transfer` fails in the sandbox).
 */
import type { QboJournalLineWrite, QboWrite } from "./push";

export type QboWriteEntity = "Customer" | "Invoice" | "Payment" | "CreditMemo" | "JournalEntry" | "Transfer";

export interface ToQboOpts {
  /** The written record, for an update or a void. */
  ref?: { id: string; syncToken: string };
  transferAs?: "transfer" | "journal";
}

export interface QboBody {
  /** The endpoint: `/v3/company/<realm>/<entity lower>`. */
  entity: QboWriteEntity;
  /** `?operation=void`. */
  operation?: "void";
  body: Record<string, unknown>;
}

/** Intuit's limits on the fields we fill. */
export const LIMITS = { docNumber: 21, privateNote: 4000, description: 4000, displayName: 500, paymentRef: 21 } as const;

const amount = (cents: number): number => Math.round(cents) / 100;
const cut = (s: string, n: number): string => (s.length <= n ? s : s.slice(0, n));
const ref = (value: string) => ({ value });

function refFields(opts: ToQboOpts): Record<string, unknown> {
  return opts.ref ? { Id: opts.ref.id, SyncToken: opts.ref.syncToken, sparse: false } : {};
}

function salesLine(cents: number, itemId: string, description: string, classId?: string) {
  return {
    DetailType: "SalesItemLineDetail",
    Amount: amount(cents),
    Description: cut(description, LIMITS.description),
    SalesItemLineDetail: { ItemRef: ref(itemId), Qty: 1, UnitPrice: amount(cents), ...(classId ? { ClassRef: ref(classId) } : {}) },
  };
}

function journalLine(l: QboJournalLineWrite) {
  return {
    DetailType: "JournalEntryLineDetail",
    Amount: amount(l.cents),
    Description: cut(l.description, LIMITS.description),
    JournalEntryLineDetail: {
      PostingType: l.posting === "debit" ? "Debit" : "Credit",
      AccountRef: ref(l.accountId),
      ...(l.customerId ? { Entity: { Type: "Customer", EntityRef: ref(l.customerId) } } : {}),
      ...(l.classId ? { ClassRef: ref(l.classId) } : {}),
      ...(l.locationId ? { DepartmentRef: ref(l.locationId) } : {}),
    },
  };
}

export function toQbo(record: QboWrite, opts: ToQboOpts = {}): QboBody {
  switch (record.entity) {
    case "Customer":
      return {
        entity: "Customer",
        body: { ...refFields(opts), DisplayName: cut(record.displayName, LIMITS.displayName), Notes: cut(record.note, LIMITS.privateNote) },
      };
    case "Invoice":
      return {
        entity: "Invoice",
        body: {
          ...refFields(opts),
          CustomerRef: ref(record.customerId),
          TxnDate: record.day,
          ...(record.due ? { DueDate: record.due } : {}),
          DocNumber: cut(record.docNumber, LIMITS.docNumber),
          Line: record.lines.map((l) => salesLine(l.cents, l.itemId, l.description, l.classId)),
          ...(record.classId ? { ClassRef: ref(record.classId) } : {}),
          ...(record.locationId ? { DepartmentRef: ref(record.locationId) } : {}),
          EmailStatus: "NotSet",
          PrivateNote: cut(record.note, LIMITS.privateNote),
        },
      };
    case "InvoiceVoid":
      if (!opts.ref) throw new Error("toQbo: a void needs the invoice's id and SyncToken");
      return { entity: "Invoice", operation: "void", body: { Id: opts.ref.id, SyncToken: opts.ref.syncToken } };
    case "Payment":
      return {
        entity: "Payment",
        body: {
          ...refFields(opts),
          CustomerRef: ref(record.customerId),
          TxnDate: record.day,
          TotalAmt: amount(record.cents),
          ...(record.depositAccountId ? { DepositToAccountRef: ref(record.depositAccountId) } : {}),
          ...(record.reference ? { PaymentRefNum: cut(record.reference, LIMITS.paymentRef) } : {}),
          Line: record.lines.map((l) => ({ Amount: amount(l.cents), LinkedTxn: [{ TxnId: l.invoiceId, TxnType: "Invoice" }] })),
          PrivateNote: cut(record.note, LIMITS.privateNote),
        },
      };
    case "CreditMemo":
      return {
        entity: "CreditMemo",
        body: {
          ...refFields(opts),
          CustomerRef: ref(record.customerId),
          TxnDate: record.day,
          Line: [salesLine(record.cents, record.itemId, record.description, record.classId)],
          ...(record.classId ? { ClassRef: ref(record.classId) } : {}),
          ...(record.locationId ? { DepartmentRef: ref(record.locationId) } : {}),
          EmailStatus: "NotSet",
          PrivateNote: cut(record.note, LIMITS.privateNote),
        },
      };
    case "JournalEntry":
      return {
        entity: "JournalEntry",
        body: { ...refFields(opts), TxnDate: record.day, Line: record.lines.map(journalLine), PrivateNote: cut(record.note, LIMITS.privateNote) },
      };
    case "Transfer":
      if (opts.transferAs === "journal") {
        return toQbo(
          {
            entity: "JournalEntry",
            day: record.day,
            note: record.note,
            lines: [
              { posting: "debit", accountId: record.toAccountId, cents: record.cents, description: "Transfer" },
              { posting: "credit", accountId: record.fromAccountId, cents: record.cents, description: "Transfer" },
            ],
          },
          opts,
        );
      }
      return {
        entity: "Transfer",
        body: {
          ...refFields(opts),
          FromAccountRef: ref(record.fromAccountId),
          ToAccountRef: ref(record.toAccountId),
          Amount: amount(record.cents),
          TxnDate: record.day,
          PrivateNote: cut(record.note, LIMITS.privateNote),
        },
      };
  }
}
