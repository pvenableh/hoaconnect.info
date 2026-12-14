/**
 * The community's law fields, from their own route (the HOA Admin policy
 * cannot read them). One shared read per community: Settings, the late fees
 * card and the transfer sheet see the same value.
 */
import type { LawFields } from "#core/shared/law/governing-law";

export function useGoverningLaw(orgId: MaybeRefOrGetter<string>) {
  return useAsyncData(
    () => `governing-law-${toValue(orgId)}`,
    () => $fetch<LawFields>("/api/org/settings/governing-law", { query: { orgId: toValue(orgId) } }),
    { server: false, lazy: true, default: () => null as LawFields | null },
  );
}
