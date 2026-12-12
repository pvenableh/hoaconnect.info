/**
 * A 403 with `why` from any AI route turns that surface off on screen
 * (docs/plan-ai-access.md P4); a 402 `member_cap` turns off every surface
 * that spends, so the same fallbacks take over (P6). Wraps window.fetch, which `$fetch` and the
 * streaming calls (chat, draft) both go through.
 */
import { toast } from "vue-sonner";
import { SPENDING_SURFACES, watchAiRefusals } from "#core/shared/ai/refusal";

export default defineNuxtPlugin(() => {
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
  const { refuseAi } = useRoleContext();
  window.fetch = watchAiRefusals(window.fetch.bind(window), () => selectedOrgId.value, refuseAi, (orgId) => {
    for (const surface of SPENDING_SURFACES) refuseAi(orgId, surface);
    toast.info("You've used your AI allowance for this month. Search still works.");
  });
});
