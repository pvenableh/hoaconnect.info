// useSettingsOrganization — the community's row for a settings form that takes
// `organization` and emits `updated` (Features, Payment setup). The same read the
// Organization page makes, and the same save: the row is replaced and the fields
// the dock and module gates read are pushed to activeHoa, so nothing reloads.
import type { HoaOrganization } from "#core/types/directus";
import type { Ref } from "vue";
import { toast } from "vue-sonner";

// Synchronous on purpose: the page awaits useSelectedOrg at its own top level
// (where <script setup> keeps Nuxt's instance) and passes the id in.
export function useSettingsOrganization(selectedOrgId: Ref<string | null | undefined>) {
  const { patchActiveHoa } = useActiveHoa();
  const { get } = useDirectusItems<HoaOrganization>("hoa_organizations");

  const { data: organization, pending, refresh } = useAsyncData(
    () => `settings-organization-${selectedOrgId.value}`,
    async () => {
      if (!selectedOrgId.value) return null;
      try {
        return await get(selectedOrgId.value, { fields: ["*", "settings.*", "subscription_plan.*", "hero.*"] });
      } catch {
        toast.error("Couldn't load your community's settings");
        return null;
      }
    },
    { watch: [selectedOrgId], server: false },
  );

  function updated(next: HoaOrganization, message = "Saved") {
    organization.value = next;
    patchActiveHoa({
      id: next.id,
      modules: (next as any).modules,
      show_board: (next as any).show_board,
      maintenance_mode: (next as any).maintenance_mode,
      name: next.name,
    });
    toast.success(message);
  }

  return { organization, pending, refresh, updated };
}
