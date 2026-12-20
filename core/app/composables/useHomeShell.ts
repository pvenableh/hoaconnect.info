/**
 * useHomeShell — what every home page hands HomePage (docs/plan-home-hybrid.md
 * steps 13–15): the community, the person, their hats, the greeting and the
 * tile context (modules and plan features). The admin, member and manager pages
 * bind it (`v-bind="shell"`) and add only their header action.
 *
 * Reads: none beyond the role context the page already loaded, except one for
 * an admin: whether the plan includes forms to sign (`/api/org/forms/access`),
 * which locks two catalog tiles and the "Form to sign" entry in New.
 */
import type { TileContext } from "#core/shared/home/tiles";

export function greetingFor(hour: number, firstName?: string | null): string {
  const part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return firstName ? `${part}, ${firstName}` : part;
}

export function useHomeShell() {
  const orgId = useState<string | null>("selectedOrgId", () => null);
  const { user } = useDirectusAuth();
  const { context, capabilities, billed } = useRoleContext();
  const { isEnabled } = useModules();
  const { can: canUseAi } = useAiAccess();

  const isAdmin = computed(() => !!context.value?.hats.admin);
  /** undefined until known: an unknown plan does not lock anything. */
  const formsAllowed = ref<boolean | undefined>(undefined);
  const formsMessage = ref<string | null>(null);
  watch(
    () => [orgId.value, isAdmin.value] as const,
    async ([org, admin]) => {
      formsAllowed.value = undefined;
      formsMessage.value = null;
      if (!org || !admin || typeof window === "undefined") return;
      const res = await $fetch<{ allowed: boolean; message: string | null }>("/api/org/forms/access", { query: { orgId: org } }).catch(() => null);
      if (orgId.value !== org) return;
      formsAllowed.value = res?.allowed;
      formsMessage.value = res?.message ?? null;
    },
    { immediate: true },
  );

  const tileContext = computed<TileContext>(() => ({
    modules: { payments: isEnabled("payments"), funds: isEnabled("funds"), polls: isEnabled("polls"), meetings: isEnabled("meetings") },
    features: { forms: formsAllowed.value, ai: canUseAi("director") },
  }));

  // The hour is the browser's; on the server the greeting is the plain one, then settles.
  const hour = ref<number | null>(null);
  onMounted(() => (hour.value = new Date().getHours()));
  const title = computed(() => {
    const u = user.value as { firstName?: string | null; first_name?: string | null } | null;
    const first = u?.firstName ?? u?.first_name ?? null;
    return hour.value === null ? (first ? `Hello, ${first}` : "Today") : greetingFor(hour.value, first);
  });

  const shell = computed(() => ({
    roleContext: context.value,
    organizationId: orgId.value,
    userId: (user.value as { id?: string } | null)?.id ?? null,
    memberId: context.value?.membershipId ?? null,
    capabilities: capabilities.value ?? [],
    billed: billed.value ?? null,
    title: title.value,
    tileContext: tileContext.value,
  }));

  return { shell, formsAllowed, formsMessage, isAdmin };
}
