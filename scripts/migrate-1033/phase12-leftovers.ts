/**
 * 1033 Lenox migration, phase 12: leftovers
 * (docs/spec-1033-final-migration.md, M2b).
 *
 *   avatar   the one legacy `people.image` (Peter's) is copied into the org's
 *            Images folder and set as that member's `directus_users.avatar`,
 *            only while the avatar is empty. If the token cannot read users,
 *            nothing is widened: the photo is uploaded in the profile instead.
 *
 * `state`, `people.url` and meeting ↔ announcement links stay archive only.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/phase12-leftovers.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/phase12-leftovers.ts
 */
import {
  DRY,
  HttpError,
  appendLog,
  copyFile,
  getOrg,
  loadMemberMap,
  orgFolder,
  printTallies,
  readSource,
  tally,
  tallyLines,
  tgt,
  type TargetOrg,
} from "../lib/migrate-1033";

const notes: string[] = [];

async function setAvatar(org: TargetOrg) {
  const people = (await readSource("people", "id,image")).filter((p) => p.image);
  if (people.length !== 1) throw new Error(`Expected one legacy person with a photo, found ${people.length}. Stopping.`);
  const person = people[0];
  const skip = (why: string) => {
    tally("avatar", "skipped");
    notes.push(`legacy person #${person.id}: ${why}`);
  };

  const memberId = (await loadMemberMap(org.id)).get(person.id);
  if (!memberId) return skip("no matching member; photo not set");
  const user = (await tgt(`/items/hoa_members/${memberId}?fields=user`))?.data?.user;
  if (!user) return skip("the member has no login; photo not set");
  let row: { avatar?: string | null };
  try {
    row = (await tgt(`/users/${user}?fields=id,avatar`)).data;
  } catch (e) {
    if (e instanceof HttpError && e.status === 403) return skip("the token cannot read directus_users; upload the photo in the profile");
    throw e;
  }
  if (!("avatar" in row)) return skip("the token cannot read the avatar field; upload the photo in the profile");
  if (row.avatar) return skip(`user ${user} already has an avatar; left as is`);

  const file = await copyFile(person.image, await orgFolder(org, "Images"), "avatar photos");
  if (!file) return skip("legacy photo file is missing");
  if (!DRY) await tgt(`/users/${user}`, { method: "PATCH", body: JSON.stringify({ avatar: file }) });
  tally("avatar", "filled");
  notes.push(`user ${user}: avatar empty → ${file}`);
}

async function main() {
  console.log(`\n🧹 1033 Lenox phase 12 (leftovers)${DRY ? "  (DRY RUN — no writes)" : ""}`);
  await setAvatar(await getOrg());

  printTallies();
  console.log("");
  for (const n of notes) console.log(`   - ${n}`);

  if (!DRY) {
    const file = appendLog(
      "phase12",
      [`\n## Phase 12 run, ${new Date().toISOString()}`, "", "```", ...tallyLines(), "```", "", ...notes.map((n) => `- ${n}`), ""].join("\n")
    );
    console.log(`\n   log appended to ${file}`);
  }
  console.log(DRY ? "\n🔍 Dry run — nothing was written." : "\n✅ Phase 12 written.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e?.message ?? e);
  process.exit(1);
});
