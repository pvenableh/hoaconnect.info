/**
 * One field for the inbox's "mentioned you" rows (docs/spec-inbox.md §3):
 *
 *   hoa_thread_follows.mentioned   boolean, default false, not null
 *     true when the newest comment this person may read mentioned them;
 *     the next comment that does not mention them, or opening the thread, clears it.
 *
 * Server-written like the rest of the row. The member read row on
 * hoa_thread_follows (id, unread, muted) is left as it is: the inbox route reads
 * the field on the admin token, so no permission changes.
 *
 *   pnpm dotenv -- tsx scripts/add-thread-follow-mentioned.ts --dry-run   # print the change, write nothing
 *   pnpm dotenv -- tsx scripts/add-thread-follow-mentioned.ts             # apply, then wait 20 s
 *
 * Paced like scripts/add-inbox-and-presence.ts: the server must answer a ping
 * quickly before the write, or the run backs off (45 s, five times) and stops.
 * Idempotent: an existing boolean field is left alone; a field of another type
 * aborts before writing. Nothing here sends email or touches any member's data.
 * After the apply: `pnpm generate:types`, then `pnpm snapshot:layout`.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const dryRun = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("Missing DIRECTUS_URL or DIRECTUS_STATIC_TOKEN.");
  process.exit(1);
}

const COLLECTION = "hoa_thread_follows";
const FIELD = {
  field: "mentioned",
  type: "boolean",
  schema: { is_nullable: false, default_value: false },
  meta: {
    interface: "boolean",
    special: ["cast-boolean"],
    readonly: true,
    width: "half",
    note: "The newest comment this person may read mentioned them. Cleared on read and by the next comment that does not.",
  },
};

const PACE_MS = Number(process.argv.find((a) => a.startsWith("--pace="))?.split("=")[1] ?? 20_000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitUntilCalm(): Promise<void> {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const started = Date.now();
    try {
      const res = await fetch(`${DIRECTUS_URL}/server/ping`, { signal: AbortSignal.timeout(8_000) });
      const took = Date.now() - started;
      if (res.ok && took < 2_500) return;
      console.log(`  … server slow (${res.status} in ${took} ms), waiting 45 s (${attempt}/5)`);
    } catch {
      console.log(`  … server not answering, waiting 45 s (${attempt}/5)`);
    }
    await sleep(45_000);
  }
  throw new Error("The server is not calm enough to write to. Stopped; rerun later.");
}

async function directus(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
  const write = !!init.method && init.method !== "GET";
  await waitUntilCalm();
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}`, ...init.headers },
  });
  const text = await res.text();
  if (!dryRun) await sleep(write ? PACE_MS : Math.round(PACE_MS / 10));
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function fieldType(): Promise<string | null> {
  const res = await directus(`/fields/${COLLECTION}/${FIELD.field}`);
  if (res.status === 200) return res.body?.data?.type ?? "unknown";
  if (res.status === 403 || res.status === 404) return null;
  throw new Error(`Unexpected answer ${res.status} reading ${COLLECTION}.${FIELD.field}.`);
}

async function main() {
  console.log(`Directus: ${new URL(DIRECTUS_URL!).host} · ${dryRun ? "dry run" : "APPLY"}`);

  const coll = await directus(`/collections/${COLLECTION}`);
  if (coll.status !== 200) throw new Error(`${COLLECTION} not found (${coll.status}); nothing was written.`);

  const t = await fieldType();
  if (t === FIELD.type) {
    console.log(`  ✓ ${COLLECTION}.${FIELD.field} exists. Nothing to do.`);
    return;
  }
  if (t) throw new Error(`${COLLECTION}.${FIELD.field} exists as "${t}", expected "${FIELD.type}". Nothing was written.`);

  console.log(`POST /fields/${COLLECTION} ${FIELD.field} (boolean, not null, default false)`);
  if (dryRun) {
    console.log(`\n(dry run) 1 change would be made. Nothing written.`);
    return;
  }
  const res = await directus(`/fields/${COLLECTION}`, { method: "POST", body: JSON.stringify(FIELD) });
  if (res.status >= 300) throw new Error(`${res.status}: ${JSON.stringify(res.body).slice(0, 300)}`);
  if ((await fieldType()) !== FIELD.type) throw new Error(`${COLLECTION}.${FIELD.field} did not read back.`);
  console.log(`  ✅ ${COLLECTION}.${FIELD.field}`);
  console.log(`\nDone. Next: pnpm generate:types && pnpm snapshot:layout`);
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
