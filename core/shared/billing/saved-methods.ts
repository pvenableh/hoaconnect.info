/**
 * A member's saved payment method as the owner's screens see it
 * (docs/spec-payments-owner.md §3.5): what `GET /api/org/money/my-methods`
 * answers, and how a method is named.
 */
export interface MyMethod {
  id: string;
  type: "card" | "us_bank_account";
  last4: string | null;
  /** A card's brand as Stripe spells it ("visa"), or the bank's name. */
  brand: string | null;
  isAutopay: boolean;
  lastUsedAt: string | null;
}

const CARD_BRANDS: Record<string, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
  diners: "Diners Club",
  jcb: "JCB",
  unionpay: "UnionPay",
};

/** "Visa ••4242", "Chase ••6789". */
export function savedMethodName(m: Pick<MyMethod, "type" | "brand" | "last4">): string {
  const brand = (m.brand ?? "").trim();
  const name = m.type === "us_bank_account" ? brand || "Bank account" : CARD_BRANDS[brand.toLowerCase()] ?? (brand && brand.toLowerCase() !== "unknown" ? brand : "Card");
  return m.last4 ? `${name} ••${m.last4}` : name;
}

/** Banks first, then cards; within each, the last used first (the route's order). */
export function bankFirst<T extends Pick<MyMethod, "type">>(methods: readonly T[]): T[] {
  return [...methods.filter((m) => m.type === "us_bank_account"), ...methods.filter((m) => m.type !== "us_bank_account")];
}
