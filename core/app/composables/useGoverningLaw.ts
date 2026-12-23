/**
 * The community's law fields, from their own route (the HOA Admin policy
 * cannot read them). One shared read per community: Settings, the late fees
 * card and the transfer sheet see the same value.
 */
import type { LawFields } from "#core/shared/law/governing-law";

export function useGoverningLaw(orgId: MaybeRefOrGetter<string>, enabled: MaybeRefOrGetter<boolean> = true) {
  // The route is admin only: a viewer who can't read it (a treasurer on the transfer sheet) never asks, so no 403 is logged.
  return useAsyncData(
    () => `governing-law-${toValue(orgId)}`,
    async () => (toValue(enabled) ? await $fetch<LawFields>("/api/org/settings/governing-law", { query: { orgId: toValue(orgId) } }) : null),
    { server: false, lazy: true, default: () => null as LawFields | null, watch: [() => toValue(enabled)] },
  );
}
