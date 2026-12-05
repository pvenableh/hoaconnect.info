/**
 * 1033 Lenox migration, phase 9: the storage counter.
 *
 * `hoa_organizations.storage_used_bytes` is a stored counter
 * (core/server/utils/storage-enforcement.ts): app uploads and deletes adjust it,
 * and `recomputeOrgStorage` corrects it by summing `filesize` over the org's
 * folder subtree. The migration's copyFile writes files without touching it, so
 * this recomputes it the same way (as `pnpm recompute:org-storage` does) for
 * this org only, and logs what the total is made of. Idempotent: re-run it after
 * any later file copy.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/phase9-storage.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/phase9-storage.ts
 */
import { DRY, appendLog, getOrg, src, tgt } from "../lib/migrate-1033";

const filter = (f: unknown) => encodeURIComponent(JSON.stringify(f));
const size = (f: any) => Number(f.filesize) || 0;
const sum = (files: any[]) => files.reduce((n, f) => n + size(f), 0);

async function main() {
  console.log(`\n💾 1033 Lenox phase 9 (storage counter)${DRY ? "  (DRY RUN — no writes)" : ""}`);
  const org = await getOrg();
  if (!org.folder) throw new Error("The org has no root folder.");

  const folders: any[] = (await tgt(`/folders?limit=-1&fields=id,name,parent`)).data;
  const subtree: string[] = [org.folder];
  for (let i = 0; i < subtree.length; i++) subtree.push(...folders.filter((f) => f.parent === subtree[i]).map((f) => f.id));
  const files: any[] = [];
  for (let i = 0; i < subtree.length; i += 50) {
    files.push(
      ...(await tgt(`/files?limit=-1&fields=id,folder,filesize&filter=${filter({ folder: { _in: subtree.slice(i, i + 50) } })}`)).data
    );
  }

  // Files the migration copied keep their legacy id.
  const legacy = new Set<string>((await src(`/files?limit=-1&fields=id`)).data.map((f: any) => f.id));
  const copied = files.filter((f) => legacy.has(f.id));
  const all: string[] = [...legacy];
  const outside: string[] = [];
  const inTree = new Set(files.map((f) => f.id));
  for (let i = 0; i < all.length; i += 50) {
    const found: any[] = (await tgt(`/files?limit=-1&fields=id&filter=${filter({ id: { _in: all.slice(i, i + 50) } })}`)).data;
    outside.push(...found.map((f) => f.id).filter((id) => !inTree.has(id)));
  }

  const name = new Map(folders.map((f) => [f.id, f.name]));
  const byFolder = new Map<string, any[]>();
  for (const f of files) byFolder.set(name.get(f.folder), [...(byFolder.get(name.get(f.folder)) ?? []), f]);
  const breakdown = [...byFolder].map(
    ([k, v]) => `${k}: ${v.length} files, ${sum(v)} bytes (${v.filter((f) => legacy.has(f.id)).length} copied from legacy)`
  );

  const total = sum(files);
  const read = async () => Number((await tgt(`/items/hoa_organizations/${org.id}?fields=storage_used_bytes`)).data.storage_used_bytes) || 0;
  const before = await read();
  if (!DRY && before !== total) {
    await tgt(`/items/hoa_organizations/${org.id}`, { method: "PATCH", body: JSON.stringify({ storage_used_bytes: total }) });
  }
  const after = DRY ? before : await read();

  const lines = [
    `counter before: ${before}`,
    `files in the org's folders: ${files.length}, ${total} bytes (difference ${total - before})`,
    `of which copied from legacy: ${copied.length}, ${sum(copied)} bytes`,
    `copied files outside the org's folders: ${outside.length}${outside.length ? ` (${outside.join(", ")})` : ""}`,
    DRY ? (before === total ? "no change needed" : `would set the counter to ${total}`) : `counter after: ${after}`,
  ];
  for (const l of [...lines, ...breakdown]) console.log(`   ${l}`);
  if (!DRY) {
    const file = appendLog(
      "phase9",
      [`\n## Phase 9 run, ${new Date().toISOString()}`, "", ...[...lines, ...breakdown].map((l) => `- ${l}`), ""].join("\n")
    );
    console.log(`\n   log appended to ${file}`);
  }
}

main().catch((e) => {
  console.error("\n❌ Error:", e?.message ?? e);
  process.exit(1);
});
