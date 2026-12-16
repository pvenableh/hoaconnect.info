// The marketing page's price cards: live from Directus (`subscription_plans`,
// public read), falling back to ~/config/marketing-pricing when no rows come
// back. Moved out of Landing.vue unchanged in behaviour.
import { PRICING, type PricingTier } from "~/config/marketing-pricing";

interface PlanRow {
  slug: string;
  name: string;
  price_monthly: number | null;
  price_yearly: number | null;
  min_units: number | null;
  max_units: number | null;
  onboarding_fee: number | null;
  included_credits: number | null;
  is_contact_only: boolean | null;
  is_featured: boolean | null;
  features: unknown;
}

// Build a band label from unit bounds (e.g. 31–60 → "31–60 units", null max → "200+ units").
export const unitRangeLabel = (min: number | null, max: number | null): string => {
  if (min == null && max == null) return "";
  if (max == null) return `${min ?? 0}+ units`;
  if (min == null || min <= 1) return `Up to ${max} units`;
  return `${min}–${max} units`;
};

// Whole-dollar money with thousands separators (e.g. 4490 → "4,490").
export const money = (amount: unknown): string => {
  const n = Number(amount);
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
};

export async function useMarketingPricing() {
  const config = useRuntimeConfig();
  const directusUrl = (config.public.directusUrl || "").replace(/\/$/, "");

  // useAsyncData + $fetch (what useFetch is) so the Directus envelope can be
  // typed and unwrapped to the rows; useFetch's generics refused the transform.
  const { data: plans, pending, error } = await useAsyncData(
    "marketing-subscription-plans",
    () =>
      $fetch<{ data?: PlanRow[] }>(`${directusUrl}/items/subscription_plans`, {
        query: {
          "filter[status][_eq]": "published",
          "filter[is_active][_eq]": true,
          sort: "sort",
          fields:
            "id,name,slug,description,price_monthly,price_yearly,min_units,max_units,onboarding_fee,included_credits,is_contact_only,billing_unit,is_featured,features,sort",
        },
      }).then((res) => res?.data ?? []),
    { default: (): PlanRow[] => [] }
  );

  // Normalize whichever source is available into ONE card shape.
  const tiers = computed<PricingTier[]>(() => {
    if (plans.value && plans.value.length > 0) {
      return plans.value.map((p) => {
        const credits = p.included_credits ?? null;
        return {
          slug: p.slug,
          name: p.name,
          unitRange: unitRangeLabel(p.min_units, p.max_units),
          monthly: p.price_monthly,
          annual: p.price_yearly ?? (p.price_monthly != null ? p.price_monthly * 10 : null),
          onboarding: p.onboarding_fee ?? null,
          includedCredits: credits,
          includedAiValueUsd: credits ? Math.round(credits / 1000) : null,
          featured: !!p.is_featured,
          contactOnly: !!p.is_contact_only || p.price_monthly == null,
          // The page's own lists (written to the claims in the plan) win for a known
          // band; the Directus rows still carry the autumn lists. Unknown slugs keep theirs.
          features:
            PRICING.find((t) => t.slug === p.slug)?.features ??
            (Array.isArray(p.features) ? (p.features as string[]) : []),
        };
      });
    }
    return PRICING;
  });

  return { tiers, pending, error };
}
