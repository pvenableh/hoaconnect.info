/**
 * The sample QuickBooks company (docs/spec-quickbooks.md §5, Decided 8): what
 * the demo accounting adapter serves, with no network. Invented people and
 * invented numbers; the shapes are Intuit's documented ones, the same as the
 * hand-written fixtures in tests/fixtures/quickbooks/ (a test keeps the two
 * identical).
 *
 * Fixed dates, not laid back from `now`: a QuickBooks company is a ledger, and
 * the sample needs to be the same every run. Pure data, no clock, no network.
 */
import type { AccountingEntity, AccountingRows, QboClass, QboItem } from "../connections/categories";
import type { QboCreditMemo, QboCustomer, QboInvoice, QboPayment } from "../quickbooks/mirror";

export const DEMO_QBO_REALM = "9341450000000001";
export const DEMO_QBO_COMPANY_NAME = "Harbor Books (Sample)";

/** What CompanyInfo answers (the fields we read). */
export const DEMO_QBO_COMPANY_INFO = Object.freeze({
  Id: DEMO_QBO_REALM,
  CompanyName: DEMO_QBO_COMPANY_NAME,
  LegalName: "Harbor Sample Homeowners Association",
  Country: "US",
});

export const DEMO_QBO_CLASSES: readonly QboClass[] = Object.freeze([
  { Id: "c-1", Name: "Operating", FullyQualifiedName: "Operating", Active: true },
  { Id: "c-2", Name: "Reserve", FullyQualifiedName: "Reserve", Active: true },
  { Id: "c-3", Name: "Roof assessment", FullyQualifiedName: "Roof assessment", Active: true },
]);

export const DEMO_QBO_ITEMS: readonly QboItem[] = Object.freeze([
  { Id: "i-1", Name: "Monthly dues", FullyQualifiedName: "Monthly dues", Type: "Service", Active: true },
  { Id: "i-2", Name: "Reserve contribution", FullyQualifiedName: "Reserve contribution", Type: "Service", Active: true },
  { Id: "i-3", Name: "Late fee", FullyQualifiedName: "Late fee", Type: "Service", Active: true },
  { Id: "i-4", Name: "Roof special assessment", FullyQualifiedName: "Roof special assessment", Type: "Service", Active: true },
]);

const addr = (line1: string) => ({ Id: "a", Line1: line1, City: "Harborview", CountrySubDivisionCode: "WA", PostalCode: "98000" });
const meta = (at: string) => ({ CreateTime: at, LastUpdatedTime: at });

export const DEMO_QBO_CUSTOMERS: readonly QboCustomer[] = Object.freeze([
  { Id: "cu-1", SyncToken: "0", DisplayName: "Avery Sample - Unit 1A", GivenName: "Avery", FamilyName: "Sample", PrimaryEmailAddr: { Address: "avery@example.com" }, BillAddr: addr("100 Harbor Way, Unit 1A"), Active: true, Balance: 0, MetaData: meta("2026-01-05T09:00:00-08:00") },
  { Id: "cu-2", SyncToken: "0", DisplayName: "Blake Example - Unit 1B", GivenName: "Blake", FamilyName: "Example", PrimaryEmailAddr: { Address: "blake@example.com" }, BillAddr: addr("100 Harbor Way, Unit 1B"), Active: true, Balance: 215, MetaData: meta("2026-01-05T09:00:00-08:00") },
  { Id: "cu-3", SyncToken: "0", DisplayName: "Casey Demo - Unit 2A", GivenName: "Casey", FamilyName: "Demo", PrimaryEmailAddr: { Address: "casey@example.com" }, BillAddr: addr("100 Harbor Way, Unit 2A"), Active: true, Balance: 0, MetaData: meta("2026-01-05T09:00:00-08:00") },
  { Id: "cu-4", SyncToken: "0", DisplayName: "Devon Placeholder", GivenName: "Devon", FamilyName: "Placeholder", PrimaryEmailAddr: { Address: "devon@example.com" }, BillAddr: addr("100 Harbor Way, Unit 2B"), Active: true, Balance: 0, MetaData: meta("2026-01-05T09:00:00-08:00") },
  { Id: "cu-5", SyncToken: "0", DisplayName: "Emery Testwell", GivenName: "Emery", FamilyName: "Testwell", Active: true, Balance: 0, MetaData: meta("2026-01-05T09:00:00-08:00") },
  { Id: "cu-6", SyncToken: "0", DisplayName: "Harbor Sample Landscaping", CompanyName: "Harbor Sample Landscaping", Active: false, Balance: 0, MetaData: meta("2026-01-05T09:00:00-08:00") },
]);

const dues = (id: string, amount: number, cls = "c-1") => ({
  Id: id,
  LineNum: Number(id),
  Amount: amount,
  DetailType: "SalesItemLineDetail",
  SalesItemLineDetail: { ItemRef: { value: "i-1", name: "Monthly dues" }, ClassRef: { value: cls, name: cls === "c-1" ? "Operating" : "Reserve" }, Qty: 1, UnitPrice: amount },
});
const reserve = (id: string, amount: number) => ({
  Id: id,
  LineNum: Number(id),
  Amount: amount,
  DetailType: "SalesItemLineDetail",
  SalesItemLineDetail: { ItemRef: { value: "i-2", name: "Reserve contribution" }, ClassRef: { value: "c-2", name: "Reserve" }, Qty: 1, UnitPrice: amount },
});

/** Dues are split 190 Operating and 25 Reserve; unit 1B also owes a roof assessment. */
export const DEMO_QBO_INVOICES: readonly QboInvoice[] = Object.freeze([
  { Id: "inv-1", SyncToken: "0", DocNumber: "1001", TxnDate: "2026-11-01", DueDate: "2026-11-15", CustomerRef: { value: "cu-1", name: "Avery Sample - Unit 1A" }, Line: [dues("1", 190), reserve("2", 25)], TotalAmt: 215, Balance: 0, MetaData: meta("2026-11-01T08:00:00-08:00") },
  { Id: "inv-2", SyncToken: "0", DocNumber: "1002", TxnDate: "2026-11-01", DueDate: "2026-11-15", CustomerRef: { value: "cu-2", name: "Blake Example - Unit 1B" }, Line: [dues("1", 190), reserve("2", 25)], TotalAmt: 215, Balance: 215, MetaData: meta("2026-11-01T08:00:00-08:00") },
  { Id: "inv-3", SyncToken: "0", DocNumber: "1003", TxnDate: "2026-11-01", DueDate: "2026-11-15", CustomerRef: { value: "cu-3", name: "Casey Demo - Unit 2A" }, Line: [dues("1", 190), reserve("2", 25)], TotalAmt: 215, Balance: 0, MetaData: meta("2026-11-01T08:00:00-08:00") },
  {
    Id: "inv-4",
    SyncToken: "0",
    DocNumber: "1004",
    TxnDate: "2026-11-10",
    DueDate: "2026-12-10",
    CustomerRef: { value: "cu-3", name: "Casey Demo - Unit 2A" },
    Line: [{ Id: "1", LineNum: 1, Amount: 600, DetailType: "SalesItemLineDetail", SalesItemLineDetail: { ItemRef: { value: "i-4", name: "Roof special assessment" }, ClassRef: { value: "c-3", name: "Roof assessment" }, Qty: 1, UnitPrice: 600 } }],
    TotalAmt: 600,
    Balance: 400,
    MetaData: meta("2026-11-10T08:00:00-08:00"),
  },
]);

/** Avery and Casey paid November dues by cheque; Casey paid part of the roof assessment. */
export const DEMO_QBO_PAYMENTS: readonly QboPayment[] = Object.freeze([
  { Id: "pay-1", SyncToken: "0", TxnDate: "2026-11-08", CustomerRef: { value: "cu-1", name: "Avery Sample - Unit 1A" }, TotalAmt: 215, UnappliedAmt: 0, PaymentRefNum: "4410", Line: [{ Amount: 215, LinkedTxn: [{ TxnId: "inv-1", TxnType: "Invoice" }] }], MetaData: meta("2026-11-08T10:00:00-08:00") },
  { Id: "pay-2", SyncToken: "0", TxnDate: "2026-11-12", CustomerRef: { value: "cu-3", name: "Casey Demo - Unit 2A" }, TotalAmt: 415, UnappliedAmt: 0, PaymentRefNum: "1208", Line: [{ Amount: 215, LinkedTxn: [{ TxnId: "inv-3", TxnType: "Invoice" }] }, { Amount: 200, LinkedTxn: [{ TxnId: "inv-4", TxnType: "Invoice" }] }], MetaData: meta("2026-11-12T10:00:00-08:00") },
]);

/** A goodwill credit for unit 1B, not applied yet. */
export const DEMO_QBO_CREDIT_MEMOS: readonly QboCreditMemo[] = Object.freeze([
  { Id: "cm-1", SyncToken: "0", DocNumber: "C-1", TxnDate: "2026-11-20", CustomerRef: { value: "cu-2", name: "Blake Example - Unit 1B" }, Line: [dues("1", 25)], TotalAmt: 25, RemainingCredit: 25, Balance: 25, MetaData: meta("2026-11-20T08:00:00-08:00") },
]);

/** Every entity's rows, in Id order. */
export const DEMO_QBO_ROWS: { readonly [E in AccountingEntity]: readonly AccountingRows[E][] } = Object.freeze({
  Class: DEMO_QBO_CLASSES,
  Item: DEMO_QBO_ITEMS,
  Customer: DEMO_QBO_CUSTOMERS,
  Invoice: DEMO_QBO_INVOICES,
  CreditMemo: DEMO_QBO_CREDIT_MEMOS,
  Payment: DEMO_QBO_PAYMENTS,
});
