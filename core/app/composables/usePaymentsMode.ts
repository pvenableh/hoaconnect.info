// usePaymentsMode — a community's Stripe mode, for the "Test mode" band and the
// pay sheet (docs/spec-payments-exact.md §7). Asks GET /api/org/payments-mode
// once per community; until it answers (or with no community) the platform's
// own mode stands, as the old badge showed it.

/** The publishable key of a mode: a test community loads Stripe.js with the test key. */
export function stripePublicKeyFor(testMode: boolean): string {
  const pub = useRuntimeConfig().public as Record<string, unknown>;
  const key = testMode ? pub.stripePublicKeyTest : pub.stripePublicKeyLive;
  return String(key || pub.stripePublicKey || "");
}

export function usePaymentsMode(orgId: MaybeRefOrGetter<string | null | undefined>) {
  const platformTest = useRuntimeConfig().public.stripeTestMode === true;
  const id = computed(() => toValue(orgId) || null);
  const { data } = useAsyncData(
    () => `payments-mode:${id.value ?? "none"}`,
    () =>
      id.value
        ? $fetch<{ testMode: boolean }>("/api/org/payments-mode", { query: { orgId: id.value } }).catch(() => null)
        : Promise.resolve(null),
    { server: false, watch: [id] },
  );
  const testMode = computed(() => (data.value ? data.value.testMode === true : platformTest));
  return { testMode };
}
