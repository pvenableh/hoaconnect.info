/** The community's members with a login, by name: who a project's dates can remind. */
import { displayName } from "#core/shared/members/display-name";

export interface LoginPerson {
  id: string;
  name: string;
}

export async function loginPeople(list: (query: any) => Promise<unknown>, orgId: string): Promise<LoginPerson[]> {
  const rows = (await list({
    fields: ["first_name", "last_name", "user.id", "user.first_name", "user.last_name"],
    filter: { organization: { _eq: orgId }, status: { _eq: "active" }, user: { _nnull: true } },
    sort: ["first_name", "last_name"],
    limit: 500,
  })) as any[];
  const byLogin = new Map<string, string>(rows.filter((r) => r.user?.id).map((r) => [String(r.user.id), displayName(r, r.user)]));
  return [...byLogin].map(([id, name]) => ({ id, name }));
}
