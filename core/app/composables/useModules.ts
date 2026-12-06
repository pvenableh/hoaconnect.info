// useModules — per-org optional module on/off toggles (Phase 7b, Track B).
//
// Each org stores a `modules` JSON map on hoa_organizations (added by
// scripts/add-org-modules-field.ts). Disabled modules hide from the dock and
// their pages refuse access (via the `module` route middleware). This is org
// config, not a permission boundary — the server still enforces real access.
//
// Source of truth is the slug-resolved org from useActiveHoa (the /api/hoa/find
// payload's public field list includes `modules`; see server/utils/public-org.ts). Missing/unknown keys
// default to ENABLED so existing orgs — whose column is null until first save —
// lose nothing.

import { featureIsOn, orgWithLockedKeys } from "#core/shared/features/feature-state";
import { CORE_MODULE_KEYS } from "#core/shared/features/module-keys";

export { CORE_MODULE_KEYS, MODULE_GROUPS, ALL_MODULE_KEYS } from "#core/shared/features/module-keys";
export type { ModuleKey, ModuleDefinition, ModuleGroup } from "#core/shared/features/module-keys";

export function useModules() {
  const { activeHoa } = useActiveHoa();

  const modules = computed<Record<string, boolean>>(() => {
    const raw = (activeHoa.value as any)?.modules;
    if (!raw || typeof raw !== "object") return {};
    return raw as Record<string, boolean>;
  });

  /**
   * Is a module enabled? Defaults to true for core apps and any key the org
   * hasn't explicitly set (missing key === enabled).
   */
  const isEnabled = (key: string): boolean => {
    if ((CORE_MODULE_KEYS as readonly string[]).includes(key)) return true;
    return featureIsOn(orgWithLockedKeys(activeHoa.value as any), key);
  };

  /**
   * Does ANY of these keys resolve to enabled? Used to gate a consolidated dock
   * "hub" slot (People, Records, Requests…) that fronts several modules — the
   * hub shows as long as at least one of its children is on. A key that isn't a
   * real module (e.g. "teams", "approvals") is always enabled via isEnabled, so
   * including one as a sentinel keeps a hub permanently visible.
   */
  const anyEnabled = (keys: string[]): boolean => keys.some((k) => isEnabled(k));

  return { modules, isEnabled, anyEnabled };
}
