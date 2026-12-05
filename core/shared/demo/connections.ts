/**
 * The demo community's Connections (docs/spec-connections.md, Build order 6):
 * Harborview Lofts shows Building access and Cameras from the demo adapter
 * (core/server/connections/demo.ts), which reads no network and needs no
 * credentials.
 *
 *   active_addons   connection_access and connection_cameras on, written here:
 *                   the add-on route refuses a demo community.
 *   lobby-doors     access_control, provider demo, "Lobby and garage doors".
 *   lobby-cameras   cameras, provider demo, "Lobby cameras".
 *
 * Each connection's `secret` (a required column) is `{}` sealed with the
 * server's key, as the create route seals the demo provider's credentials.
 * Never a real provider's credentials: the plan names the demo provider only,
 * and every other connection on the community is removed.
 *
 * Two parts, as ./pages.ts:
 *
 *   planDemoConnections()  — pure. The rows, with fixed ids (UUIDv5,
 *                            `demo-connection:` names).
 *   seedDemoConnections()  — makes the demo community's connections exactly
 *                            the plan: removes the ones it does not name (what
 *                            a walk or a visitor added), puts back a label,
 *                            status or setting a visitor changed, reseals a
 *                            secret that no longer opens with the current key,
 *                            and clears the community's view log (every row on
 *                            the demo is a visitor's or a walk's). A second run
 *                            writes nothing.
 *
 * Without the key (CONNECTIONS_SECRET_KEY), nothing is created or resealed and
 * the seed says so; the add-ons and the view log are still put right.
 * Refuses a community that is not a demo.
 */
import { spaceUuid } from "../../server/utils/space-ids";
import {
  openCredentials,
  sealCredentials,
  needsReseal,
  type ConnectionKeys,
} from "../../server/utils/connection-secrets";
import type { ConnectionCategory } from "../connections/records";
import type { ScenarioCtx } from "./scenario";

export type DemoConnectionKey = "access" | "cameras";

export const DEMO_CONNECTION_ADDONS = ["connection_access", "connection_cameras"] as const;

export const DEMO_CONNECTION_LABELS: Readonly<Record<DemoConnectionKey, string>> = {
  access: "Lobby and garage doors",
  cameras: "Lobby cameras",
};

const CATEGORY: Readonly<Record<DemoConnectionKey, ConnectionCategory>> = {
  access: "access_control",
  cameras: "cameras",
};

export const demoConnectionId = (orgId: string, key: DemoConnectionKey) => spaceUuid(`demo-connection:${orgId}:${key}`);

/** The fields the seed owns on each row (besides the secret, the author and last_ok_at). */
const OWNED = ["organization", "category", "provider", "label", "status", "secret_hint", "settings", "last_error"] as const;

export function planDemoConnections(orgId: string): Record<string, any>[] {
  return (Object.keys(DEMO_CONNECTION_LABELS) as DemoConnectionKey[]).map((key) => ({
    id: demoConnectionId(orgId, key),
    organization: orgId,
    category: CATEGORY[key],
    provider: "demo",
    label: DEMO_CONNECTION_LABELS[key],
    status: "active",
    secret_hint: null,
    settings: null,
    last_error: null,
  }));
}

/** `active_addons` with both connection add-ons on; null when it already has them. */
export function demoAddonsWithConnections(current: unknown): Record<string, unknown> | null {
  const map = current && typeof current === "object" && !Array.isArray(current) ? (current as Record<string, unknown>) : {};
  if (DEMO_CONNECTION_ADDONS.every((k) => map[k] === true)) return null;
  return { ...map, ...Object.fromEntries(DEMO_CONNECTION_ADDONS.map((k) => [k, true])) };
}

/** True when the sealed value opens for this community with the current key. */
function opensWithCurrent(sealed: unknown, orgId: string, keys: ConnectionKeys): boolean {
  if (typeof sealed !== "string") return false;
  try {
    if (needsReseal(sealed, keys)) return false;
    openCredentials(sealed, orgId, keys);
    return true;
  } catch {
    return false;
  }
}

const qs = (o: Record<string, any>) =>
  "?" + Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`).join("&");

export async function seedDemoConnections(
  c: ScenarioCtx,
  t: { orgId: string; adminUserId: string; keys: ConnectionKeys | null }
): Promise<void> {
  const { dx, dry, log } = c;
  const say = (m: string) => log(`  ${dry ? "(dry) " : ""}${m}`);
  let writes = 0;
  const mut = async (label: string, method: "POST" | "PATCH" | "DELETE", endpoint: string, body?: unknown) => {
    writes++;
    say(label);
    if (dry) return null;
    return dx(endpoint, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  };

  log("  Connections:");
  try {
    await dx(`/fields/hoa_connections/secret`);
  } catch {
    log("  Connections skipped: hoa_connections does not exist here (pnpm create:connections).");
    return;
  }
  const orgRow = (await dx(`/items/hoa_organizations/${t.orgId}${qs({ fields: "id,is_demo,active_addons" })}`))?.data;
  if (!orgRow || orgRow.is_demo !== true) throw new Error(`Refusing to seed connections on ${t.orgId}: not a demo org`);

  // ── The add-ons ──
  const addons = demoAddonsWithConnections(orgRow.active_addons);
  if (addons) await mut(`add-ons: ${DEMO_CONNECTION_ADDONS.join(", ")} on`, "PATCH", `/items/hoa_organizations/${t.orgId}`, { active_addons: addons });

  // ── The connections ──
  const plan = planDemoConnections(t.orgId);
  // The sample bank feed is ./bank.ts's: it is not a stray here.
  const have: any[] = (
    (await dx(`/items/hoa_connections${qs({ filter: { organization: { _eq: t.orgId } }, fields: `id,${OWNED.join(",")},secret,user_created`, limit: -1 })}`))?.data ?? []
  ).filter((r: any) => r.category !== "bank_feed");
  const planned = new Set(plan.map((r) => r.id));
  const stray = have.filter((r) => !planned.has(String(r.id))).map((r) => String(r.id));
  if (stray.length) await mut(`connections: remove ${stray.length} the demo did not make`, "DELETE", "/items/hoa_connections", stray);

  for (const row of plan) {
    const found = have.find((r) => String(r.id) === row.id);
    if (!found) {
      if (!t.keys) {
        log(`  – "${row.label}" not created: CONNECTIONS_SECRET_KEY is not set here`);
        continue;
      }
      const sealed = sealCredentials({}, t.orgId, t.keys);
      await mut(`+ connection "${row.label}" (${row.category}, demo)`, "POST", "/items/hoa_connections", {
        ...row,
        secret: sealed.sealed,
        key_version: sealed.keyVersion,
        last_ok_at: null,
      });
      // App-token creates are authored as the token's user: the demo admin, in a second write.
      await mut(`  author: demo admin`, "PATCH", `/items/hoa_connections/${row.id}`, { user_created: t.adminUserId });
      continue;
    }
    const patch: Record<string, unknown> = {};
    for (const k of OWNED) if (JSON.stringify(found[k] ?? null) !== JSON.stringify(row[k] ?? null)) patch[k] = row[k];
    if (t.keys && !opensWithCurrent(found.secret, t.orgId, t.keys)) {
      const sealed = sealCredentials({}, t.orgId, t.keys);
      patch.secret = sealed.sealed;
      patch.key_version = sealed.keyVersion;
    }
    if ((found.user_created ?? null) !== t.adminUserId) patch.user_created = t.adminUserId;
    if (Object.keys(patch).length) {
      const what = Object.keys(patch).map((k) => (k === "secret" ? "secret resealed" : k)).filter((k) => k !== "key_version");
      await mut(`connection "${row.label}": put back ${what.join(", ")}`, "PATCH", `/items/hoa_connections/${row.id}`, patch);
    }
  }

  // ── The view log: every row on the demo is a visitor's or a walk's ──
  const views: any[] = (await dx(`/items/hoa_connection_views${qs({ filter: { organization: { _eq: t.orgId } }, fields: "id", limit: -1 })}`))?.data ?? [];
  const ids = views.map((v) => String(v.id));
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    await mut(`view log: clear ${chunk.length}`, "DELETE", "/items/hoa_connection_views", chunk);
  }
  if (!writes) log("  = connections already current");
}
