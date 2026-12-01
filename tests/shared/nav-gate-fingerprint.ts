/**
 * What the route gates admit, as data: for every page under app/pages/[slug],
 * the module module.global gates it on and, for each persona, whether nav-gate
 * admits it. Plus each entry's `needs`. Session 5 of
 * docs/plan-operate-first-ux.md regrouped the hubs and froze this fingerprint
 * first (fixtures/nav-gate-baseline.json), so a layout change cannot move a gate.
 */
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { NAV_ENTRIES, moduleForPath, routeAllowed, type NavContext, type NavNeed } from "#core/shared/nav/registry";
import { MANAGER_GRANT_KEYS, type AreaKey } from "#core/shared/transition/grants";
import { capabilitiesFor, type Actor } from "#core/shared/permissions";

export const PAGES_DIR = join(process.cwd(), "app/pages/[slug]");

/** Every page file under app/pages/[slug] as an org-relative route; a dynamic segment becomes "x". */
export function pageRoutes(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith(".vue")) {
        const rel = relative(PAGES_DIR, full).replace(/\.vue$/, "").replace(/(^|\/)index$/, "");
        out.push(`/${rel}`.replace(/\[[^\]]+\]/g, "x").replace(/\/$/, "") || "/");
      }
    }
  };
  walk(PAGES_DIR);
  return out;
}

function ctx(over: { admin?: boolean; actors?: Actor[]; areas?: AreaKey[]; residency?: NavContext["residency"]; flag?: boolean } = {}): NavContext {
  const areas = new Set(over.areas ?? []);
  return {
    admin: over.admin ?? false,
    capabilities: capabilitiesFor(over.actors ?? ["member"]),
    canWork: (k) => (over.admin ?? false) || areas.has(k),
    residency: over.residency ?? "owner",
    isEnabled: () => true,
    orgFlag: () => over.flag ?? true,
  };
}

export const GATE_PERSONAS: Record<string, NavContext> = {
  admin: ctx({ admin: true, actors: ["admin"] }),
  owner: ctx(),
  tenant: ctx({ residency: "tenant" }),
  nobody: ctx({ residency: "none" }),
  "owner:no-board-flag": ctx({ flag: false }),
  director: ctx({ actors: ["member", "board_member"] }),
  treasurer: ctx({ actors: ["member", "board_treasurer"] }),
  president: ctx({ actors: ["member", "board_president"] }),
  fullService: ctx({ residency: "none", actors: ["property_manager"], areas: [...MANAGER_GRANT_KEYS] }),
  ...Object.fromEntries(
    MANAGER_GRANT_KEYS.map((k) => [`manager:${k}`, ctx({ residency: "none", actors: ["property_manager"], areas: [k] })])
  ),
};

export interface GateFingerprint {
  needs: Record<string, readonly NavNeed[]>;
  routes: Record<string, { module: string | null; admits: string[] }>;
}

export function gateFingerprint(): GateFingerprint {
  const routes: GateFingerprint["routes"] = {};
  for (const rel of pageRoutes()) {
    routes[rel] = {
      module: moduleForPath(rel),
      admits: Object.entries(GATE_PERSONAS).filter(([, c]) => routeAllowed(rel, c)).map(([who]) => who),
    };
  }
  return { needs: Object.fromEntries(NAV_ENTRIES.map((e) => [e.id, e.needs])), routes };
}
