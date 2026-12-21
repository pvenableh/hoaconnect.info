/**
 * Who owns each kind of record (docs/spec-quickbooks-push.md §6). Pure.
 *
 * One owner per record: what HOA Connect owns it writes to QuickBooks once,
 * what QuickBooks owns HOA Connect copies, and neither edits the other's.
 * The lock (core/server/utils/quickbooks.ts, Q.4) refuses an app write to a
 * kind whose owner is not `app`.
 *
 * | | charge | credit | online | offline | fund |
 * |---|---|---|---|---|---|
 * | no link, frozen or confirming | app | app | app | app | app |
 * | B, HOA Connect records | app | app | app | app | app |
 * | B, the bookkeeper records | app | app | app | quickbooks | app |
 * | C, HOA Connect records | quickbooks | quickbooks | app | app | app |
 * | C, the bookkeeper records | quickbooks | quickbooks | app | quickbooks | app |
 * | D | other_system | other_system | other_system | other_system | app |
 */

/**
 * The community's payment setup (docs/spec-payment-options.md). Declared here
 * until `core/shared/payments/options.ts` is on this branch; the merge keeps
 * that file's (the same union).
 */
export type PaymentSetup = "hoa_connect" | "quickbooks_app_bills" | "quickbooks_bookkeeper_bills" | "other_system";

export type RecordKind = "charge" | "credit" | "online_payment" | "offline_payment" | "fund";
export type Owner = "app" | "quickbooks" | "other_system";

export const RECORD_KINDS: readonly RecordKind[] = ["charge", "credit", "online_payment", "offline_payment", "fund"];

/** The fields of `quickbooks_links` the lock reads. `offline_recorder` is null while the push flag is off (the field is not read). */
export interface OwnerLink {
  mode?: "app_leads" | "quickbooks_leads" | string | null;
  status?: string | null;
  offline_recorder?: "app" | "bookkeeper" | string | null;
}

const all = (o: Owner): Record<RecordKind, Owner> => ({ charge: o, credit: o, online_payment: o, offline_payment: o, fund: o });

/** Is the link one QuickBooks writes or copies through? Frozen and `confirming` links are not. */
export const linkInForce = (link: OwnerLink | null | undefined): link is OwnerLink =>
  !!link && link.status !== "frozen" && link.status !== "confirming";

export function ownersOf(i: { setup: PaymentSetup | null; link: OwnerLink | null }): Record<RecordKind, Owner> {
  if (i.setup === "other_system") return { ...all("other_system"), fund: "app" };
  if (!linkInForce(i.link)) return all("app");
  const bookkeeper = i.link.offline_recorder === "bookkeeper";
  const offline: Owner = bookkeeper ? "quickbooks" : "app";
  if (i.link.mode === "app_leads") return { ...all("app"), offline_payment: offline };
  return { charge: "quickbooks", credit: "quickbooks", online_payment: "app", offline_payment: offline, fund: "app" };
}
