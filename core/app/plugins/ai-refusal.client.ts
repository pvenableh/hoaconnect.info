/**
 * A 403 with `why` from any AI route turns that surface off on screen
 * (docs/plan-ai-access.md P4). Wraps window.fetch, which `$fetch` and the
 * streaming calls (chat, draft) both go through.
 */
import { watchAiRefusals } from "#core/shared/ai/refusal";

export default defineNuxtPlugin(() => {
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
  const { refuseAi } = useRoleContext();
  window.fetch = watchAiRefusals(window.fetch.bind(window), () => selectedOrgId.value, refuseAi);
});
