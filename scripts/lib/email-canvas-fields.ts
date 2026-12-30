/**
 * The block builder's saved canvas (email composer plan, H1). The command is
 * scripts/add-email-canvas-fields.ts; this is the work, taking the Directus
 * client as an argument so tests run it against a fake one.
 *
 * Adds ONE nullable JSON field, `builder_canvas`, to hoa_emails and to
 * hoa_email_templates. No row is written and no permission is changed: it
 * lists the permission rows with a fixed field list, which would not cover the
 * new field. Idempotent; a dry run makes GET requests only. Nothing is written
 * when a collection is missing or the field exists with another type.
 */
export interface EmailCanvasApi {
  /** The parsed `data` of a response; throws on any status but 2xx. */
  (path: string, init?: { method?: "GET" | "POST"; body?: unknown }): Promise<any>;
}

export const CANVAS_COLLECTIONS = ["hoa_emails", "hoa_email_templates"] as const;

export const BUILDER_CANVAS = {
  field: "builder_canvas",
  type: "json",
  schema: { is_nullable: true, default_value: null },
  meta: {
    interface: "input-code",
    options: { language: "json" },
    special: ["cast-json"],
    hidden: true,
    readonly: true,
    width: "full",
    note: "The block builder's canvas, so the email reopens as blocks. Written by the composer; the email that is sent is `content`.",
  },
};

export async function runEmailCanvasFields(o: { api: EmailCanvasApi; apply: boolean; log?: (line: string) => void }) {
  const { api, apply, log = console.log } = o;
  const list = async (path: string): Promise<any[]> => (await api(path)) ?? [];

  // Everything is checked before the first write.
  const missing: string[] = [];
  const names = (await list("/collections")).map((c) => c.collection);
  for (const collection of CANVAS_COLLECTIONS) {
    if (!names.includes(collection)) throw new Error(`Stopped, nothing written: ${collection} does not exist`);
    const current = (await list(`/fields/${collection}`)).find((f) => f.field === BUILDER_CANVAS.field);
    if (current && current.type !== BUILDER_CANVAS.type) {
      throw new Error(`Stopped, nothing written: ${collection}.builder_canvas exists as "${current.type}", expected "json"`);
    }
    if (!current) missing.push(collection);
  }

  const filter = encodeURIComponent(JSON.stringify({ collection: { _in: CANVAS_COLLECTIONS } }));
  const narrow = (await list(`/permissions?filter=${filter}&fields=id,policy,collection,action,fields&limit=-1`)).filter(
    (r) => r.action !== "delete" && !(r.fields ?? []).includes("*")
  );
  for (const r of narrow) log(`   ⚠️  permission #${r.id} (${r.collection} ${r.action}) lists its fields and won't cover builder_canvas`);

  const changes: string[] = [];
  for (const collection of missing) {
    changes.push(`create ${collection}.builder_canvas (json, nullable)`);
    log(`   ${apply ? "creating" : "would create"} ${collection}.builder_canvas (json, nullable)`);
    if (apply) await api(`/fields/${collection}`, { method: "POST", body: BUILDER_CANVAS });
  }
  if (apply && missing.length) await api("/utils/cache/clear", { method: "POST" });
  return { changes, narrowPermissions: narrow.map((r) => r.id as number) };
}
