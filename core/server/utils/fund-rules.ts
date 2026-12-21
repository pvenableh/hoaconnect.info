/**
 * The community's law and each fund's rule fields (core/shared/funds/florida.ts).
 * The fields exist only with PAYMENT_OPTIONS=1: without it nothing is read and
 * no rule applies, so no working route breaks before the schema apply.
 */
import { readItems } from "@directus/sdk";
import { floridaLawOf, type FloridaLaw } from "#core/shared/funds/florida";
import { paymentOptionsOn } from "./payment-options";

export const RULE_FUND_FIELDS = ["id", "name", "kind", "status", "purpose", "sirs", "shares_operating_account", "assessment_notice", "close_out"] as const;

export interface FundRuleRow {
  id: string;
  name: string;
  kind: string;
  status?: string | null;
  purpose?: string | null;
  sirs?: boolean | null;
  shares_operating_account?: boolean | null;
  assessment_notice?: unknown;
  close_out?: unknown;
}

export interface FundRules {
  on: boolean;
  law: FloridaLaw | null;
  funds: FundRuleRow[];
}

export async function readFundRules(orgId: string): Promise<FundRules> {
  if (!paymentOptionsOn()) return { on: false, law: null, funds: [] };
  const d = getTypedDirectus();
  const [org] = ((await d.request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["id", "governing_law"] as never, limit: 1 })
  )) ?? []) as any[];
  const funds = ((await d.request(
    readItems("finance_funds" as never, { filter: { organization: { _eq: orgId } } as never, fields: [...RULE_FUND_FIELDS] as never, limit: -1 })
  )) ?? []) as FundRuleRow[];
  return { on: true, law: floridaLawOf(org), funds };
}
