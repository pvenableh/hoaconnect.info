/**
 * The questions of §2.3, built from the connected company's lists and what is
 * already saved (docs/spec-quickbooks-push.md).
 */
import { readItems } from "@directus/sdk";
import { accountQuestions, type AccountQuestion, type MapRow } from "#core/shared/quickbooks/accounts";
import { refId } from "#core/server/quickbooks/oauth";
import { fundsOf, withCompany } from "#core/server/quickbooks/setup";

export interface AccountMapRead {
  questions: AccountQuestion[];
  /** QuickBooks' names by question role, for saving beside the id. */
  names: Map<string, string>;
  rows: Array<MapRow & { id: string; key: string }>;
  tracking: { classes: boolean; locations: boolean } | null;
}

export async function readAccountMap(orgId: string, link: Record<string, any>): Promise<AccountMapRead> {
  const [funds, saved, company] = await Promise.all([
    fundsOf(orgId),
    getTypedDirectus().request(
      readItems("quickbooks_account_map" as any, { filter: { link: { _eq: link.id } }, fields: ["id", "map_key", "role", "fund", "request_type", "qbo_id"], limit: -1 } as any)
    ),
    withCompany(orgId, link, async (a) => {
      const all = async (entity: "Item" | "Class") =>
        (await a.query(entity, { startPosition: 1, maxResults: 1000 })).items.map((i) => ({ id: String(i.Id), name: String(i.FullyQualifiedName ?? i.Name ?? ""), active: i.Active !== false }));
      const push = a.push!;
      return { accounts: await push.accounts(), departments: await push.departments(), tracking: await push.preferences(), items: await all("Item"), classes: await all("Class") };
    }),
  ]);
  const rows = ((saved ?? []) as Array<Record<string, any>>).map((r) => ({
    id: String(r.id),
    key: String(r.map_key),
    role: r.role,
    fundId: refId(r.fund),
    requestType: r.request_type ?? null,
    qboId: String(r.qbo_id),
  }));
  const names = new Map<string, string>(
    [...company.accounts, ...company.departments, ...company.items, ...company.classes].map((o) => [String(o.id), o.name])
  );
  const questions = accountQuestions({ mode: link.mode === "app_leads" ? "app_leads" : "quickbooks_leads", tracking: company.tracking, funds, map: rows, ...company });
  return { questions, names, rows, tracking: company.tracking };
}
