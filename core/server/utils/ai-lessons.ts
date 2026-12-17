/**
 * A person's lessons, stored on `ai_person_profiles` (docs/plan-ai-companion.md
 * §3.3, §4) so a chat turn adds one read and never recomputes.
 *
 * One row per person per community. `lessons` holds the current list (at most 8,
 * already without forgotten ones); `sources.forgotten` holds the ids the person
 * forgot, filtered out at rebuild and again at read, so a lesson stays forgotten
 * until the decisions behind it change its id.
 *
 * `rebuildLessons` runs after a person decides a card. It never throws: a failed
 * rebuild is logged and the decision stands.
 */
import { createItem, readItems, updateItem } from "@directus/sdk";
import { isAutoExpired } from "#core/shared/ai/actions";
import { computeLessons, renderLessonsBlock, MAX_LESSONS, type Lesson, type LessonRow } from "#core/shared/ai/lessons";

/** Decided cards read per rebuild: enough for every type's window, bounded. */
export const LESSON_ROWS = 100;
const MAX_FORGOTTEN = 200;

interface ProfileRow {
  id: string;
  lessons?: unknown;
  sources?: unknown;
}

// `memory_enabled` rides along: the turn reads the person's memory switch from this same row.
const PROFILE_FIELDS = ["id", "lessons", "sources", "memory_enabled"];

function forgottenOf(sources: unknown): string[] {
  const list = (sources as { forgotten?: unknown } | null)?.forgotten;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
}

function lessonsOf(raw: unknown): Lesson[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((l): l is Lesson => !!l && typeof l === "object" && typeof (l as Lesson).id === "string" && typeof (l as Lesson).text === "string");
}

/** The stored lessons with forgotten ones taken out, at most 8. */
export function visibleLessons(row: ProfileRow | null | undefined): Lesson[] {
  if (!row) return [];
  const gone = new Set(forgottenOf(row.sources));
  return lessonsOf(row.lessons)
    .filter((l) => !gone.has(l.id))
    .slice(0, MAX_LESSONS);
}

async function readProfile(userId: string, orgId: string): Promise<ProfileRow | null> {
  const rows = (await getTypedDirectus().request(
    readItems("ai_person_profiles" as any, {
      filter: { user: { _eq: userId }, organization: { _eq: orgId } },
      fields: PROFILE_FIELDS,
      limit: 1,
    } as any)
  )) as ProfileRow[];
  return rows?.[0] ?? null;
}

/** The person's lessons for display: one read. Failure reads as none. */
export async function readLessons(userId: string | null | undefined, orgId: string): Promise<Lesson[]> {
  if (!userId) return [];
  try {
    return visibleLessons(await readProfile(userId, orgId));
  } catch {
    return [];
  }
}

/** The read a turn folds into its guided-search request (one added read, no round trip). */
export function lessonsReadSpec(userId: string, orgId: string) {
  return {
    collection: "ai_person_profiles",
    filter: { user: { _eq: userId }, organization: { _eq: orgId } },
    fields: PROFILE_FIELDS,
    limit: 1,
  };
}

/** The turn's block from the profile rows that read brought back; forgotten lessons are left out. */
export function lessonsBlockFromRows(rows: unknown): string | null {
  const row = Array.isArray(rows) ? (rows[0] as ProfileRow | undefined) : undefined;
  return renderLessonsBlock(visibleLessons(row));
}

/** The turn's block: one read, null when there is nothing or the read fails. */
export async function readLessonsBlock(userId: string | null | undefined, orgId: string): Promise<string | null> {
  return renderLessonsBlock(await readLessons(userId, orgId));
}

async function writeProfile(userId: string, orgId: string, existing: ProfileRow | null, lessons: Lesson[], forgotten: string[], rebuilt: boolean) {
  const data: Record<string, unknown> = {
    lessons,
    sources: { ...((existing?.sources as object | null) ?? {}), forgotten: forgotten.slice(-MAX_FORGOTTEN) },
    ...(rebuilt ? { date_built: new Date().toISOString() } : {}),
  };
  if (existing) {
    await getTypedDirectus().request(updateItem("ai_person_profiles" as any, existing.id, data as any));
  } else {
    await getTypedDirectus().request(createItem("ai_person_profiles" as any, { user: userId, organization: orgId, ...data } as any));
  }
}

/**
 * Recompute from this person's recent decided cards in this community and store.
 * Returns the lessons, or null when it failed (already logged).
 */
export async function rebuildLessons(userId: string | null | undefined, orgId: string): Promise<Lesson[] | null> {
  if (!userId || !orgId) return null;
  try {
    const directus = getTypedDirectus();
    const [actions, profile] = await Promise.all([
      directus.request(
        readItems("ai_actions", {
          filter: {
            organization: { _eq: orgId },
            approved_by: { _eq: userId },
            status: { _in: ["rejected", "executed", "approved", "failed"] },
          },
          fields: ["id", "action_type", "status", "feedback", "error_message", "date_updated", "date_created"],
          sort: ["-date_updated"],
          limit: LESSON_ROWS,
        } as any)
      ),
      readProfile(userId, orgId),
    ]);
    const rows: LessonRow[] = ((actions as any[]) ?? []).map((a) => ({
      action_type: String(a.action_type),
      status: String(a.status),
      feedback: a.feedback,
      decided_at: a.date_updated ?? a.date_created ?? null,
      auto_expired: isAutoExpired(a),
    }));
    const forgotten = forgottenOf(profile?.sources);
    const gone = new Set(forgotten);
    const lessons = computeLessons(rows).filter((l) => !gone.has(l.id));
    // Nothing to keep and nothing kept: no row is made for it. An unchanged list is not rewritten.
    if (!profile && !lessons.length) return lessons;
    if (profile && JSON.stringify(lessonsOf(profile.lessons)) === JSON.stringify(lessons)) return lessons;
    await writeProfile(userId, orgId, profile, lessons, forgotten, true);
    return lessons;
  } catch (err: any) {
    console.warn("Lessons rebuild failed (the decision stands):", err?.message || err);
    return null;
  }
}

/** Forget one lesson of this person's. False when it isn't one they have. */
export async function forgetLesson(userId: string, orgId: string, lessonId: string): Promise<boolean> {
  const profile = await readProfile(userId, orgId);
  if (!profile || !visibleLessons(profile).some((l) => l.id === lessonId)) return false;
  const forgotten = [...new Set([...forgottenOf(profile.sources), lessonId])];
  const lessons = visibleLessons({ ...profile, sources: { forgotten } });
  await writeProfile(userId, orgId, profile, lessons, forgotten, false);
  return true;
}
