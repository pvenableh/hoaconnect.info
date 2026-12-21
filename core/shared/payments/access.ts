/** Who may do what with payment options (docs/spec-payment-options.md §4). Pure. */
import { capabilitiesFor, type Actor } from "../permissions";

export interface PaymentHats {
  isAdmin: boolean;
  offices: readonly Actor[];
  managerGrants: Record<string, unknown> | null;
}

export interface PaymentAccess {
  /** The settings page and the member preview. */
  read: boolean;
  /** Switch methods, fee payer, external link. */
  methods: boolean;
  /** Pay-to details, setup, import and export: admins only. */
  admin: boolean;
  /** Match a bank line, settle a notice. */
  match: boolean;
}

export function paymentAccess(hats: PaymentHats): PaymentAccess {
  const caps = capabilitiesFor([...hats.offices]);
  const billing = hats.managerGrants?.billing === true;
  return {
    read: hats.isAdmin || billing || caps.includes("money:read"),
    methods: hats.isAdmin || billing,
    admin: hats.isAdmin,
    match: hats.isAdmin || billing || caps.includes("money:enter"),
  };
}
