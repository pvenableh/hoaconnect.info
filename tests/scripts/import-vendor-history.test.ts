import { describe, expect, it } from "vitest";
import { importVendors, type Manifest } from "../../scripts/lib/vendor-import";

const ORG = "org-1";
const PDF = new Uint8Array([1, 2, 3, 4]);

/** A small Directus: enough of /items, /files and /folders to run the import twice. */
function fake(seed: Record<string, any[]> = {}) {
  const db: Record<string, any[]> = {
    hoa_vendors: [{ id: "v1", company: "Brouss Elevators", status: "active", category: "other", phone: "305-1" }],
    vendor_contacts: [], vendor_records: [], vendor_record_payments: [], transaction_files: [], transaction_file_rows: [], hoa_projects: [], files: [], folders: [],
    bank_transactions: [
      { id: "r1", date: "2022-10-19", amount: "-160.00", name: "Brouss" },
      { id: "r2", date: "2022-11-02", amount: "-160.00", name: "Brouss" },
      { id: "r3", date: "2022-11-02", amount: "-160.00", name: "Someone else" },
    ],
    ...seed,
  };
  const calls: string[] = [];
  const org = { id: ORG, name: "Test", folder: "root", storage_used_bytes: 10 };
  const api = async (path: string, init: any = {}) => {
    const method = init.method ?? "GET";
    if (method !== "GET") calls.push(`${method} ${path}`);
    const [, a, b, id] = path.split("?")[0]!.split("/");
    if (path.startsWith("/items/hoa_organizations/")) return Object.assign(org, init.body ?? {});
    const name = a === "items" ? b! : a!;
    const itemId = a === "items" ? id : b;
    const rows = db[name]!;
    if (method === "POST") {
      const body = init.body instanceof FormData ? { filesize: (init.body.get("file") as File).size, description: init.body.get("description") } : init.body;
      const made = { id: `${name}-${rows.length + 1}`, ...body };
      rows.push(made);
      return made;
    }
    if (method === "PATCH") return Object.assign(rows.find((r) => r.id === itemId), init.body);
    if (name === "folders") {
      const f = JSON.parse(decodeURIComponent(path.split("filter=")[1]!));
      return rows.filter((r) => r.parent === f.parent._eq && r.name === f.name._eq);
    }
    if (name === "transaction_file_rows") return rows.map((r) => ({ ...r, document: { file: db.files!.find((f) => f.id === db.transaction_files!.find((d) => d.id === r.document)?.file) } }));
    return rows;
  };
  return { db, api, calls, org };
}

const manifest = (): Manifest => ({
  organization: ORG,
  author: "u1",
  vendors: [
    {
      vendor: "brouss elevators", existing: true, fields: { phone: "999", email: "a@b.co", category: "elevator" }, people: [{ name: "Tony" }],
      records: [{ key: "k1", kind: "contract", title: "Maintenance", outcome: "accepted", file: "c.pdf", payments: [["2022-10-19", -160]] }],
      onPayment: [{ file: "i.pdf", kind: "invoice", payment: ["2022-11-02", -160, "brouss"] }],
    },
    { vendor: "Never Hired Co", fields: { services: "Roofing" } },
  ],
});
const run = (f: ReturnType<typeof fake>, apply: boolean, m = manifest()) => importVendors({ api: f.api, manifest: m, apply, read: async () => PDF, log: () => {} });

describe("importing vendors from a folder", () => {
  it("writes nothing on a dry run, and counts what it would write", async () => {
    const f = fake();
    const { counts } = await run(f, false);
    expect(f.calls).toEqual([]);
    expect(counts).toEqual({ vendors: 1, filled: 1, people: 1, records: 1, files: 2, payments: 1, onPayments: 1 });
  });

  it("reuses a vendor, fills only blanks, and keeps an invoice on its payment", async () => {
    const f = fake();
    await run(f, true);
    expect(f.db.hoa_vendors![0]).toMatchObject({ phone: "305-1", email: "a@b.co", category: "elevator" });
    expect(f.db.hoa_vendors![1]).toMatchObject({ company: "Never Hired Co", status: "reference", show_to_members: false, user_created: "u1" });
    expect(f.db.vendor_records).toHaveLength(1);
    expect(f.db.vendor_record_payments![0]).toMatchObject({ row: "r1", row_text: "2022-10-19 · Brouss · -160.00" });
    expect(f.db.transaction_files![0]).toMatchObject({ kind: "invoice", owners_see: false });
    expect(f.db.transaction_file_rows![0]).toMatchObject({ row: "r2" });
    expect(f.db.files!.map((x) => x.description)).toEqual(["record-vendor", "record-transaction-file"]);
    expect(f.org.storage_used_bytes).toBe(18);
  });

  it("adds nothing when run again", async () => {
    const f = fake();
    await run(f, true);
    f.calls.length = 0;
    await run(f, true);
    expect(f.calls).toEqual([]);
  });

  it("stops before any write when a payment or a vendor is not certain", async () => {
    const f = fake();
    const m = manifest();
    m.vendors[0]!.onPayment![0]!.payment = ["2022-11-02", -160];
    m.vendors[1]!.existing = true;
    await expect(run(f, true, m)).rejects.toThrow(/2 bank rows[\s\S]*Never Hired Co is not in the directory/);
    expect(f.calls).toEqual([]);
  });
});
