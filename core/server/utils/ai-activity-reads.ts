/**
 * The operator console's reads of the AI history (docs/plan-ai-access.md §4
 * P8), across communities, with the app's token. Every caller has passed
 * `requireOpsPermission(event, "ai.content")` first.
 *
 * Text is content: a list never carries it, and whatever hands it over records
 * who opened it (`recordViews`), or hands nothing over.
 */
import { createItems } from "@directus/sdk";
import { z } from "zod";
import { AI_ACTIVITY_SURFACES, UNANSWERED_WHYS, activityRow, type ActivityRow } from "#core/shared/ai/activity";
import { AI_ROUTES } from "#core/shared/ai/route";
import { AI_SUBJECTS } from "#core/shared/ai/subject";
import { readItemsBatch, type BatchSpec } from "./directus-graphql";

/** The most turns one view or file covers; the console says when there were more. */
export const ACTIVITY_READ_LIMIT = 5000;
export const EXPORT_LIMIT = 2000;

const META_FIELDS = [
  "id", "date_created", "surface", "route", "why", "subject", "conversation", "credits", "input_tokens", "output_tokens", "model",
  "organization.id", "organization.name", "user.id", "user.first_name", "user.last_name", "user.email",
];

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const querySchema = z.object({
  org: z.string().max(64).optional(),
  user: z.string().max(64).optional(),
  subject: z.enum(AI_SUBJECTS).optional(),
  surface: z.enum(AI_ACTIVITY_SURFACES).optional(),
  route: z.enum(AI_ROUTES).optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
  from: day.optional(),
  to: day.optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});
export type ActivityQuery = z.infer<typeof querySchema>;

/** 400 on a filter the console would never send. Empty values mean "any". */
export function parseActivityQuery(raw: Record<string, unknown>): ActivityQuery {
  const given = Object.fromEntries(Object.entries(raw ?? {}).filter(([, v]) => v !== "" && v != null));
  const parsed = querySchema.safeParse(given);
  if (!parsed.success) throw createError({ statusCode: 400, message: "Check the filters." });
  return parsed.data;
}

/** The query as a Directus filter. `days` (default 30) applies when no `from` is given. */
export function activityFilter(q: ActivityQuery, now: Date = new Date()): Record<string, any> {
  const from = q.from ? `${q.from}T00:00:00.000Z` : new Date(now.getTime() - (q.days ?? 30) * 86_400_000).toISOString();
  const and: Record<string, any>[] = [{ date_created: { _gte: from } }];
  if (q.to) and.push({ date_created: { _lte: `${q.to}T23:59:59.999Z` } });
  if (q.org) and.push({ organization: { _eq: q.org } });
  if (q.user) and.push({ user: { _eq: q.user } });
  if (q.subject) and.push({ subject: { _eq: q.subject } });
  if (q.surface) and.push({ surface: { _eq: q.surface } });
  if (q.route) and.push({ route: { _eq: q.route } });
  return { _and: and };
}

const spec = (filter: Record<string, any>, fields: string[], limit: number): BatchSpec => ({
  collection: "ai_activity",
  filter,
  fields,
  sort: ["-date_created"],
  limit,
});

/** The filtered turns, newest first, without their text: one batched read. */
export async function readActivityRows(q: ActivityQuery): Promise<{ rows: ActivityRow[]; truncated: boolean }> {
  const { turns } = await readItemsBatch({ turns: spec(activityFilter(q), META_FIELDS, ACTIVITY_READ_LIMIT + 1) });
  return { rows: turns.slice(0, ACTIVITY_READ_LIMIT).map(activityRow), truncated: turns.length > ACTIVITY_READ_LIMIT };
}

type WithText = ActivityRow & { question: string | null; answer: string | null };
const withText = (raw: any): WithText => ({ ...activityRow(raw), question: raw.question ?? null, answer: raw.answer ?? null });

/** Turns with their text, narrowed by `extra`. The caller records the views. */
export async function readActivityText(q: ActivityQuery, extra: Record<string, any>[], limit: number): Promise<WithText[]> {
  const filter = { _and: [...(activityFilter(q)._and as any[]), ...extra] };
  const { turns } = await readItemsBatch({ turns: spec(filter, [...META_FIELDS, "question", "answer"], limit) });
  return turns.map(withText);
}

export const unansweredFilter = { why: { _in: [...UNANSWERED_WHYS] } };

/** One turn with its content, or null. */
export async function readActivityTurn(id: string): Promise<(WithText & { citations: any[]; entityType: string | null }) | null> {
  const { turns } = await readItemsBatch({
    turns: spec({ id: { _eq: id } }, [...META_FIELDS, "question", "answer", "citations", "entity_type"], 1),
  });
  const raw = turns[0];
  if (!raw) return null;
  return { ...withText(raw), citations: Array.isArray(raw.citations) ? raw.citations : [], entityType: raw.entity_type ?? null };
}

/**
 * Who opened which turns' text (§2.19). Throws if it cannot be written, so the
 * text is not handed over unrecorded. Turns with no text have nothing to open.
 */
export async function recordViews(viewerId: string, turns: ReadonlyArray<{ id: string; question?: string | null; answer?: string | null }>) {
  const opened = turns.filter((t) => t.question || t.answer);
  if (!opened.length) return;
  await getTypedDirectus().request(
    createItems("ai_activity_views" as any, opened.map((t) => ({ viewer: viewerId, activity: t.id })) as any),
  );
}
