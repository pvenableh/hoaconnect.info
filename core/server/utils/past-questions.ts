/**
 * Questions about past finances (docs/plan-finance-open-questions.md §9).
 *
 *   - `listQuestions`: the questions the caller may see, with their rows'
 *     facts, what waits for them and whether they may ask. Someone who does not
 *     read Past Years (a helper) gets only the ones put to them.
 *   - `listAskable`: who can be asked, for askers only.
 *   - `askQuestion`, `answerQuestion`, `passQuestion`, `closeQuestion`: each
 *     checked against what the screen showed (`seen`), and written only while
 *     the question is still as it was read.
 *
 * The person asked, and the asker when the answer comes, are told by a bell
 * notice (§7): no push, no email, and nothing of the question in it.
 *
 * Nothing here runs until OQ.1's schema is there (`questionsReady`): the writes
 * answer 409 `not_ready`, the lists answer `ready: false`.
 */
import { createHash } from "node:crypto";
import type { H3Event } from "h3";
import { deleteFiles, deleteItem, readFiles, readUser, updateItems } from "@directus/sdk";
import {
  answerAs, askGroupOf, askGroups, mayAnswer, mayRead, MAX_ANSWER, MAX_CLOSED_NOTE, MAX_QUESTION, MAX_QUESTION_ROWS, questionRowText, questionVersion, rowTextDay,
  STATE_REFUSAL_TEXT, stateOf, stateRefusal, waitsForMe, waitsOn, type AskCandidate, type QuestionAction,
} from "#core/shared/bank/open-questions";
import { activeHelperGrant } from "#core/shared/bank/past-helpers";
import { isPastRow } from "#core/shared/bank/row-lines";
import { fiscalYearOf, fiscalYearRange } from "#core/shared/finance/reports";
import { RECORD_FILE_MARKS } from "#core/shared/records/files";
import { buildPastHelperWorkEntry } from "#core/shared/ledger/entries";
import { ORG_GATE_KEY } from "#core/server/utils/addons";
import { bankRefId, booksStartFrom, guardBank } from "#core/server/utils/bank";
import { createAs, createManyAs } from "#core/server/utils/create-as";
import { liveFieldsOf, readItemsBatch } from "#core/server/utils/directus-graphql";
import { startMonthOf } from "#core/server/utils/financial-reports";
import { hatsOfUser } from "#core/server/utils/money-access";
import { seatsOfMembers } from "#core/server/utils/money-approvals";
import { orgName } from "#core/server/utils/org-name";
import { inTurn } from "#core/server/utils/org-modules-queue";
import { HELPER_FIELDS, helperLevelOf, helpersReady, pastAccessFor, pastBooksGate, refusePast, type PastBooksViewer } from "#core/server/utils/past-books";
import { memberNameByUser } from "#core/server/utils/past-helpers";
import { yearSpecs } from "#core/server/utils/past-year-rules";

/** OQ.1's collections are there (the layout knows them). */
export const questionsReady = (): boolean => liveFieldsOf("past_questions", ["id"]).length > 0 && liveFieldsOf("past_question_rows", ["id"]).length > 0;

const notReady = (): never => refusePast(409, "not_ready", "Questions about past finances are not set up yet.");

const QUESTION_FIELDS = [
  "id", "organization", "question", "asked_member", "asked_user", "asked_by", "state", "year", "account", "statement", "answer", "answered_by",
  "answered_at", "helper", "closed_by", "closed_at", "closed_note", "follows", "date_created", "file", "answer_file",
] as const;

/** A question's rows, each with the facts of its bank row. */
const LINK_FIELDS = [
  "id", "question", "row_text", "date_created", "row.id", "row.organization", "row.date", "row.amount", "row.name", "row.merchant", "row.source",
  "row.removed_at",
] as const;

// ── Reads ───────────────────────────────────────────────────────────────────

/** Everything a question is shown from, beside the gate's memberships. `id` narrows the rows to one question's. */
function questionSpecs(orgId: string, id?: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    // The books' start: a row is shown only while it is past.
    ...yearSpecs(orgId),
    questions: { collection: "past_questions", fields: [...QUESTION_FIELDS], filter: org, sort: ["date_created", "id"], limit: -1 },
    questionRows: {
      collection: "past_question_rows",
      fields: [...LINK_FIELDS],
      filter: id ? { ...org, question: { _eq: id } } : org,
      sort: ["date_created", "id"],
      limit: -1,
    },
    questionAccounts: { collection: "bank_accounts", fields: ["id", "name", "mask"], filter: org, limit: -1 },
    statements: { collection: "bank_statement_imports", fields: ["id", "account", "period_start", "period_end", "state"], filter: org, limit: -1 },
    // Every grant: who can still open Past Years, and when a helper's access ended.
    ...(helpersReady() ? { grants: { collection: "past_helpers", fields: [...HELPER_FIELDS], filter: org, limit: -1 } } : {}),
  };
}

const personName = (m: any) => [m?.first_name, m?.last_name].filter(Boolean).join(" ") || null;

/**
 * Everyone who can open Past Years today, one per login, decided by the
 * functions the gate uses. An active membership with a login only.
 */
function askCandidates(orgId: string, read: Record<string, any[]>): AskCandidate[] {
  const members = (read.members ?? []) as any[];
  const seats = seatsOfMembers(members, orgId);
  const modules = (read[ORG_GATE_KEY]?.[0] as any)?.modules;
  const now = new Date();
  const byUser = new Map<string, any[]>();
  for (const m of members) {
    const userId = bankRefId(m.user);
    if (m.status !== "active" || !userId) continue;
    byUser.set(userId, [...(byUser.get(userId) ?? []), m]);
  }
  return [...byUser].map(([userId, own]) => {
    const hats = hatsOfUser(userId, members, seats);
    const grant = activeHelperGrant((read.grants ?? []) as any[], userId, members, now);
    const member = own.find((m) => String(m.id) === bankRefId(grant?.member)) ?? own[0];
    return {
      memberId: String(member.id),
      userId,
      name: personName(member) ?? "Member",
      access: pastAccessFor(hats, helperLevelOf(grant), modules),
      boardOrAdmin: hats.isAdmin || hats.isBoard,
      manager: hats.managerGrants !== null,
      helperUntil: (grant?.expires_at ?? null) as string | null,
    };
  });
}

/**
 * Whether someone reads Past Years today, by their login: an asker may have left
 * the board since. An app administrator's hat is on no membership, so it is read.
 */
async function readsNow(orgId: string, read: Record<string, any[]>, userId: string): Promise<boolean> {
  if (askCandidates(orgId, read).some((c) => c.userId === userId && c.access.canRead)) return true;
  return (await isAppAdminLogin(userId)) === true;
}

/** Null when the login could not be read. */
async function isAppAdminLogin(userId: string): Promise<boolean | null> {
  try {
    const user = (await getTypedDirectus().request(readUser(userId, { fields: ["id", "role"] } as never))) as { role?: unknown } | null;
    return isAppAdminSession({ user });
  } catch {
    return null;
  }
}

/**
 * The askers of answered questions who can no longer close them: off the board,
 * or gone from the community. A login that cannot be read counts as still here.
 */
async function askersGone(orgId: string, read: Record<string, any[]>): Promise<Set<string>> {
  const can = new Set(askCandidates(orgId, read).filter((c) => c.access.canAsk).map((c) => c.userId));
  const askers = ((read.questions ?? []) as any[]).filter((q) => stateOf(q.state) === "answered").map((q) => bankRefId(q.asked_by));
  const unsure = [...new Set(askers)].filter((id): id is string => !!id && !can.has(id));
  const admins = await Promise.all(unsure.map(isAppAdminLogin));
  return new Set(unsure.filter((_, i) => admins[i] === false));
}

/** The person picked, when they can open Past Years today. */
function askableOr(orgId: string, read: Record<string, any[]>, memberId: string): AskCandidate {
  const person = askCandidates(orgId, read).find((c) => c.memberId === memberId && askGroupOf(c) !== null);
  if (!person) {
    refusePast(422, "cannot_be_asked", "That person cannot open Past Years now. Give them access first, or ask someone else.");
  }
  return person!;
}

// ── What a question looks like ──────────────────────────────────────────────

function rowOut(link: Record<string, any>, orgId: string, start: string | null, startMonth: number) {
  const row = link.row && typeof link.row === "object" && bankRefId(link.row.organization) === orgId ? link.row : null;
  const text = (link.row_text ?? null) as string | null;
  const none = { rowId: null as string | null, date: null as string | null, amount: null as number | null, name: null as string | null, text: null as string | null, note: null as string | null };
  // The start can move: a row on or after it is live money, so nothing of it is said. A row that is gone is judged by its saved words.
  // With no start set, only an uploaded row could be asked about.
  const past = row ? isPastRow({ date: String(row.date), source: row.source }, start) : !start || (rowTextDay(text) ?? "9999") < start;
  if (!past) {
    return { ...none, status: "not_past" as const, note: "This row is on or after the day your books start, so it is not shown here." };
  }
  if (!row || row.removed_at) return { ...none, status: "removed" as const, text, note: "This row was removed with its statement." };
  return {
    ...none,
    status: "here" as const,
    rowId: String(row.id),
    // The fiscal year it is listed under, so "See the Row" can open it. Only a row that is here says one.
    year: fiscalYearOf(String(row.date).slice(0, 10), startMonth),
    date: String(row.date).slice(0, 10),
    amount: Number(row.amount),
    name: String(row.name || row.merchant || "Bank row"),
    text,
  };
}

/** When someone's access ended, from their latest helper grant; null when they never had one. */
function accessEndedAt(memberId: string | null, grants: readonly any[]): string | null {
  const now = Date.now();
  const ends = grants.filter((g) => bankRefId(g.member) === memberId).map((g) => String(g.revoked_at ?? g.expires_at ?? ""));
  return ends.filter((e) => e && new Date(e).getTime() <= now).sort().at(-1) ?? null;
}

/** Which file it is, for `version`, without its id: a file changed since the screen was read is never removed or replaced unseen. */
const fileMark = (id: string | null) => (id ? createHash("sha256").update(id).digest("hex").slice(0, 8) : null);

function questionViews(orgId: string, viewer: PastBooksViewer, read: Record<string, any[]>, gone: ReadonlySet<string> = new Set()) {
  const members = (read.members ?? []) as any[];
  const nameOf = memberNameByUser(members);
  const start = booksStartFrom(read);
  const startMonth = startMonthOf(read.fiscalOrg?.[0]);
  const canAsk = viewer.access.canAsk;
  const seesAll = viewer.access.canRead;
  const askable = new Set(askCandidates(orgId, read).filter((c) => askGroupOf(c) !== null).map((c) => c.userId));
  const all = (read.questions ?? []) as any[];
  const visible = all.filter((q) => mayRead({ canRead: seesAll, userId: viewer.userId, askedUser: bankRefId(q.asked_user) }));
  const visibleIds = new Set(visible.map((q) => String(q.id)));
  const linksOf = new Map<string, any[]>();
  for (const l of read.questionRows ?? []) {
    const q = String(bankRefId(l.question));
    if (visibleIds.has(q)) linksOf.set(q, [...(linksOf.get(q) ?? []), l]);
  }

  const isAsked = (q: any) => {
    const member = members.find((m) => String(m.id) === bankRefId(q.asked_member));
    return mayAnswer({
      userId: viewer.userId,
      askedUser: bankRefId(q.asked_user),
      askedMember: member ? { status: member.status, user: bankRefId(member.user) } : null,
      canNote: viewer.access.canNote,
    });
  };

  /** The answer's file by name, and who added it: `theirs` is whoever wrote the answer as it now reads. */
  const answerFileOf = (q: Record<string, any>) => {
    const id = bankRefId(q.answer_file);
    if (!id) return null;
    const file = ((read.answerFiles ?? []) as any[]).find((f) => String(f.id) === id);
    // Its name could not be read: there is a file (`hasAnswerFile`), and nothing is said of who added it.
    if (!file) return null;
    const by = bankRefId(file.uploaded_by);
    return { name: String(file.filename_download || "The file"), addedBy: nameOf(by), theirs: !!by && by === bankRefId(q.answered_by) };
  };

  const view = (q: Record<string, any>) => {
    const state = stateOf(q.state);
    const askedMember = bankRefId(q.asked_member);
    const askedUser = bankRefId(q.asked_user);
    const answeredBy = bankRefId(q.answered_by);
    const member = members.find((m) => String(m.id) === askedMember);
    const asked = isAsked(q);
    const account = (read.questionAccounts ?? []).find((a) => String(a.id) === bankRefId(q.account));
    const statement = (read.statements ?? []).find((s) => String(s.id) === bankRefId(q.statement));
    const follows = bankRefId(q.follows);
    const askedName = personName(member) ?? "A former member";
    const how = answerAs({ state, isAsked: asked, canAsk, askedUser, answeredBy });
    const canOpen = !!askedUser && askable.has(askedUser) && member?.status === "active" && bankRefId(member.user) === askedUser;
    return {
      id: String(q.id),
      version: questionVersion({ state, askedMember, answeredAt: q.answered_at ?? null, answerFile: fileMark(bankRefId(q.answer_file)) }),
      question: String(q.question ?? ""),
      state,
      askedFor: { memberId: askedMember, name: askedName, isMe: askedUser === viewer.userId },
      askedBy: nameOf(bankRefId(q.asked_by)) ?? "Someone",
      askedAt: (q.date_created ?? null) as string | null,
      year: q.year == null ? null : Number(q.year),
      account: account ? { id: String(account.id), name: (account.name ?? null) as string | null, mask: (account.mask ?? null) as string | null } : null,
      // The account and dates, never the file: an original can carry full account numbers.
      statement: statement
        ? {
            id: String(statement.id),
            accountId: bankRefId(statement.account),
            periodStart: statement.period_start ? String(statement.period_start).slice(0, 10) : null,
            periodEnd: statement.period_end ? String(statement.period_end).slice(0, 10) : null,
            removed: statement.state === "removed",
          }
        : null,
      rows: (linksOf.get(String(q.id)) ?? []).map((l) => rowOut(l, orgId, start, startMonth)),
      answer: (q.answer ?? null) as string | null,
      answeredBy: q.answer ? (nameOf(answeredBy) ?? "Someone") : null,
      writtenDown: !!q.answer && answeredBy !== askedUser,
      answeredAt: (q.answered_at ?? null) as string | null,
      closedBy: state === "closed" ? (nameOf(bankRefId(q.closed_by)) ?? "Someone") : null,
      closedAt: (q.closed_at ?? null) as string | null,
      closedNote: (q.closed_note ?? null) as string | null,
      // Whether there is one, never its id: it opens only through the question's file route.
      hasFile: !!bankRefId(q.file),
      hasAnswerFile: !!bankRefId(q.answer_file),
      answerFile: answerFileOf(q),
      // Named only when the caller may read that one too.
      follows: follows && visibleIds.has(follows) ? follows : null,
      waitsOn: waitsOn(state),
      // Whether the person asked can still open Past Years: the list's readers only.
      access: seesAll ? { open: canOpen, endedAt: canOpen ? null : accessEndedAt(askedMember, read.grants ?? []) } : null,
      can: {
        answer: state !== "closed" && how === "self",
        writeDown: state !== "closed" && how === "written",
        pass: canAsk && !stateRefusal(state, "pass"),
        close: canAsk && state !== "closed",
      },
    };
  };

  return {
    visible,
    view,
    waiting: visible
      .filter((q) => {
        const asker = bankRefId(q.asked_by);
        // No asker at all: their login was deleted.
        return waitsForMe({ state: stateOf(q.state), isAsked: isAsked(q), askedByMe: asker === viewer.userId, askerGone: !asker || gone.has(asker), canAsk });
      })
      .map((q) => String(q.id)),
  };
}

// ── The answer's file ───────────────────────────────────────────────────────

/** The name and uploader of each answer's file, read only when a question has one. A failure is logged: the questions are read without them. */
async function withAnswerFiles(read: Record<string, any[]>): Promise<Record<string, any[]>> {
  const ids = ((read.questions ?? []) as any[]).map((q) => bankRefId(q.answer_file)).filter(Boolean);
  if (!ids.length) return read;
  try {
    const answerFiles = (await getTypedDirectus().request(
      readFiles({ filter: { id: { _in: ids }, description: { _eq: RECORD_FILE_MARKS.pastQuestion } }, fields: ["id", "filename_download", "uploaded_by"], limit: -1 } as never),
    )) as any[];
    return { ...read, answerFiles };
  } catch (e: any) {
    console.error("[past-questions] answer files not read:", e?.message ?? e);
    return { ...read, answerFiles: [] };
  }
}

/** Delete a question's file that nothing names any more, and give its bytes back. A failure is logged: the file opens to no one. */
export async function dropQuestionFile(orgId: string, id: string): Promise<void> {
  try {
    const rows = (await getTypedDirectus().request(
      readFiles({ filter: { id: { _eq: id }, description: { _eq: RECORD_FILE_MARKS.pastQuestion } }, fields: ["id", "filesize"], limit: 1 } as never),
    )) as Array<{ id: string; filesize?: unknown }>;
    const file = rows[0];
    if (!file) return;
    await getTypedDirectus().request((deleteFiles as any)([file.id]));
    await addOrgStorageUsage(orgId, -(Number(file.filesize) || 0));
  } catch (e: any) {
    console.error("[past-questions] file not deleted:", e?.message ?? e);
  }
}

// ── Notices ─────────────────────────────────────────────────────────────────

/**
 * The bell only (plan §7). The words say who and no more: the row stays in the
 * account after a helper's access ends. The actor is never told. A failure is
 * logged and the change stands.
 */
async function tell(orgId: string, actorId: string, userId: string | null, subject: string, questionId: string) {
  if (!userId || userId === actorId) return;
  try {
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [userId],
      category: "request",
      subject,
      message: "",
      collection: "past_questions",
      item: questionId,
      push: false,
    });
  } catch (e) {
    console.error("[past-questions] notice failed:", e);
  }
}

/** "Pat Lee asked you a question about past finances": the asker, or whoever passed it when the asker is the one told. */
function tellAsked(orgId: string, viewer: PastBooksViewer, members: any[], askedBy: string | null, userId: string, questionId: string) {
  const nameOf = memberNameByUser(members);
  const who = nameOf(askedBy === userId ? viewer.userId : askedBy) ?? "Someone";
  return tell(orgId, viewer.userId, userId, `${who} asked you a question about past finances`, questionId);
}

// ── Lists ───────────────────────────────────────────────────────────────────

export async function listQuestions(event: H3Event, orgId: string, opts: { closed: boolean }) {
  const ready = questionsReady();
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", "Questions about past finances", {
    write: false,
    helper: true,
    specs: ready ? questionSpecs(orgId) : {},
  });
  if (!ready) return { ready, canAsk: false, questions: [], waiting: [] };
  const [withFiles, gone] = await Promise.all([withAnswerFiles(read), viewer.access.canAsk ? askersGone(orgId, read) : new Set<string>()]);
  const { visible, view, waiting } = questionViews(orgId, viewer, withFiles, gone);
  return {
    ready,
    canAsk: viewer.access.canAsk,
    questions: visible.filter((q) => opts.closed || stateOf(q.state) !== "closed").map(view),
    /** Ids, oldest first. */
    waiting,
  };
}

export async function listAskable(event: H3Event, orgId: string) {
  const ready = questionsReady();
  const { read } = await pastBooksGate(event, orgId, "canAsk", "Asking a question about past finances", {
    write: false,
    specs: ready && helpersReady() ? { grants: questionSpecs(orgId).grants } : {},
  });
  return { ready, groups: ready ? askGroups(askCandidates(orgId, read)) : [] };
}

/** The question for a read, a helper's included: one the caller may not read is not there. */
export async function questionToRead(event: H3Event, orgId: string, id: string, doing: string): Promise<Record<string, any>> {
  if (!questionsReady()) notReady();
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", doing, { write: false, helper: true, specs: questionSpecs(orgId, id) });
  const q = questionViews(orgId, viewer, read).visible.find((x) => String(x.id) === id);
  if (!q) refusePast(404, "not_found", "That question was not found.");
  return q as Record<string, any>;
}

// ── Ask ─────────────────────────────────────────────────────────────────────

export interface AskBody {
  question?: unknown;
  askedMemberId?: unknown;
  rowIds?: unknown;
  year?: unknown;
  accountId?: unknown;
  statementId?: unknown;
  follows?: unknown;
}

const textOf = (raw: unknown): string => (typeof raw === "string" ? raw.trim() : "");

const tooLong = (text: string, max: number, what: string) => {
  if (text.length > max) refusePast(400, "too_long", `Keep ${what} under ${max.toLocaleString("en-US")} characters.`);
};

/** The row ids sent, once each; null when none were sent at all. */
function rowIdsOf(raw: unknown): string[] | null {
  if (raw == null) return null;
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string" || !v.trim())) refusePast(400, "bad_rows", "Choose the rows again.");
  const ids = [...new Set((raw as string[]).map((v) => v.trim()))];
  if (ids.length > MAX_QUESTION_ROWS) refusePast(400, "too_many_rows", `Choose ${MAX_QUESTION_ROWS} rows or fewer.`);
  return ids;
}

export async function askQuestion(event: H3Event, orgId: string, body: AskBody) {
  if (!questionsReady()) notReady();
  const question = textOf(body.question);
  if (!question) refusePast(400, "question_required", "Write the question.");
  tooLong(question, MAX_QUESTION, "a question");
  const askedMemberId = textOf(body.askedMemberId);
  if (!askedMemberId) refusePast(400, "person_required", "Choose who to ask.");
  const rowIds = rowIdsOf(body.rowIds);
  const year = body.year == null || body.year === "" ? null : Number(body.year);
  if (year != null && (!Number.isInteger(year) || year < 1990 || year > 2100)) refusePast(400, "bad_year", "Choose a year.");
  const accountId = textOf(body.accountId) || null;
  const statementId = textOf(body.statementId) || null;
  const followsId = textOf(body.follows) || null;

  const { viewer, read } = await pastBooksGate(event, orgId, "canAsk", "Asking a question about past finances", {
    write: true,
    specs: {
      ...questionSpecs(orgId, followsId ?? undefined),
      ...(rowIds?.length
        ? {
            askedRows: {
              collection: "bank_transactions",
              fields: ["id", "date", "amount", "name", "merchant", "source", "pending", "removed_at"],
              filter: { organization: { _eq: orgId }, id: { _in: rowIds } },
              limit: -1,
            },
          }
        : {}),
    },
  });
  const person = askableOr(orgId, read, askedMemberId);
  const start = booksStartFrom(read);

  const parent = followsId ? (read.questions ?? []).find((q) => String(q.id) === followsId) : null;
  if (followsId && !parent) refusePast(404, "not_found", "That question is not in this community.");

  if (year != null) {
    const had = (read.years ?? []).some((y) => Number(y.year) === year);
    const before = !!start && fiscalYearRange(year, startMonthOf(read.fiscalOrg?.[0])).start < start;
    if (!had && !before) refusePast(422, "bad_year", `${year} is not a past year of this community.`);
  }
  if (accountId && !(read.questionAccounts ?? []).some((a) => String(a.id) === accountId)) {
    refusePast(404, "not_found", "That account is not in this community.");
  }
  if (statementId) {
    const statement = (read.statements ?? []).find((s) => String(s.id) === statementId && s.state !== "removed");
    if (!statement) refusePast(404, "not_found", "That statement is not in this community.");
    if (accountId && bankRefId(statement!.account) !== accountId) refusePast(422, "other_account", "That statement is for another account.");
  }

  let links: Array<{ row: string | null; row_text: string | null }> = [];
  if (rowIds) {
    links = rowIds.map((id) => {
      const row = (read.askedRows ?? []).find((r) => String(r.id) === id);
      if (!row || row.removed_at || row.pending) refusePast(404, "not_found", "One of those rows is not in this community's past bank rows.");
      if (!isPastRow({ date: String(row!.date), source: row!.source }, start)) refusePast(409, "after_start", "That row is not before your books start.");
      return {
        row: String(row!.id),
        row_text: questionRowText({ date: String(row!.date), name: String(row!.name || row!.merchant || "Bank row"), amount: Number(row!.amount) }),
      };
    });
  } else if (parent) {
    // A follow-up with no rows named is about the same ones: those still past, and those removed since.
    links = (read.questionRows ?? []).flatMap((l) => {
      const out = rowOut(l, orgId, start, startMonthOf(read.fiscalOrg?.[0]));
      return out.status === "not_past" ? [] : [{ row: out.rowId, row_text: (l.row_text ?? null) as string | null }];
    });
  }

  const made = await guardBank(() =>
    createAs<Record<string, any>>(
      "past_questions",
      {
        organization: orgId,
        question,
        asked_member: person.memberId,
        asked_user: person.userId,
        asked_by: viewer.userId,
        state: "open",
        year,
        account: accountId,
        statement: statementId,
        follows: parent ? String(parent.id) : null,
      },
      viewer.userId,
      { query: { fields: [...QUESTION_FIELDS] } },
    ),
  );
  if (links.length) {
    try {
      await guardBank(() =>
        createManyAs(
          "past_question_rows",
          links.map((l) => ({ organization: orgId, question: String(made.id), ...l })),
          viewer.userId,
          { query: { fields: ["id"] } },
        ),
      );
    } catch (e) {
      // A question about rows without them would mislead: take it out again.
      await getTypedDirectus().request(deleteItem("past_questions" as never, String(made.id) as never)).catch(() => undefined);
      throw e;
    }
  }
  await tellAsked(orgId, viewer, (read.members ?? []) as any[], viewer.userId, person.userId, String(made.id));
  return { question: await oneQuestion(orgId, viewer, read, String(made.id)) };
}

// ── Answer, pass on, close ──────────────────────────────────────────────────

/** One question read again after a write, with what the gate read. */
async function oneQuestion(orgId: string, viewer: PastBooksViewer, read: Record<string, any[]>, id: string) {
  const fresh = (await guardBank(() => readItemsBatch(questionSpecs(orgId, id)))) as Record<string, any[]>;
  const { visible, view } = questionViews(orgId, viewer, await withAnswerFiles({ ...read, ...fresh }));
  const q = visible.find((x) => String(x.id) === id);
  return q ? view(q) : null;
}

/** The gate, then the question: one the caller may not read is not there. */
export async function questionFor(event: H3Event, orgId: string, id: string, need: "canAsk" | "canNote", doing: string) {
  if (!questionsReady()) notReady();
  const { viewer, read } = await pastBooksGate(event, orgId, need, doing, { write: true, specs: questionSpecs(orgId, id) });
  const views = questionViews(orgId, viewer, await withAnswerFiles(read));
  const q = views.visible.find((x) => String(x.id) === id);
  if (!q) refusePast(404, "not_found", "That question was not found.");
  return { viewer, read, q: q as Record<string, any>, shown: views.view(q!) };
}

export const changed = (question: unknown): never =>
  refusePast(409, "changed", "This question changed since you opened it. Read it as it is now, then try again.", { question });

/** A state that takes no such change, or a screen that shows an older question. */
export function checkStill(shown: { state: "open" | "answered" | "closed"; version: string }, action: QuestionAction, seen: unknown, note?: string) {
  if (shown.state === "closed") refusePast(409, "closed", STATE_REFUSAL_TEXT.closed, { question: shown });
  if (seen !== shown.version) changed(shown);
  const refusal = stateRefusal(shown.state, action, note);
  if (refusal) refusePast(refusal === "note_required" ? 400 : 409, refusal, STATE_REFUSAL_TEXT[refusal], { question: shown });
}

/**
 * Writes only while the question is still in the state read, with the same
 * person and answer; otherwise 409 with what it is now. One change at a time
 * for a question: Directus selects the rows a filter matches and then updates
 * them, so two at once would both pass it.
 */
export async function writeIfStill(
  orgId: string,
  viewer: PastBooksViewer,
  read: Record<string, any[]>,
  q: Record<string, any>,
  patch: Record<string, unknown>,
  /** `also`: more the question must still read as, such as the file a new one replaces. `then`: what follows a saved change, done before the question is read again, so a failed read never skips it. */
  opts: { also?: Record<string, unknown>[]; then?: () => Promise<void> } = {},
) {
  const asked = bankRefId(q.asked_member);
  const written = (await inTurn(`past-question:${q.id}`, () => guardBank(() =>
    getTypedDirectus().request(
      updateItems(
        "past_questions" as never,
        {
          filter: {
            _and: [
              { id: { _eq: String(q.id) } },
              { organization: { _eq: orgId } },
              { state: { _eq: stateOf(q.state) } },
              { asked_member: asked ? { _eq: asked } : { _null: true } },
              { answered_at: q.answered_at ? { _eq: q.answered_at } : { _null: true } },
              ...(opts.also ?? []),
            ],
          },
          limit: 1,
        } as never,
        patch as never,
        { fields: ["id"] } as never,
      ),
    ),
  ))) as unknown[] | null;
  if (written?.length) await opts.then?.();
  const now = await oneQuestion(orgId, viewer, read, String(q.id));
  if (!written?.length) {
    if (!now) refusePast(404, "not_found", "That question was not found.");
    changed(now);
  }
  return { question: now };
}

/**
 * How the caller may write or change this question's answer, and so its file:
 * as the person asked, or writing it down. Anyone else, a closed question and
 * an old screen are refused.
 */
export function answeringAs(
  viewer: PastBooksViewer,
  read: Record<string, any[]>,
  q: Record<string, any>,
  shown: { state: "open" | "answered" | "closed"; version: string; askedFor: { name: string } },
  seen: unknown,
): "self" | "written" {
  const member = ((read.members ?? []) as any[]).find((m) => String(m.id) === bankRefId(q.asked_member));
  const askedUser = bankRefId(q.asked_user);
  const how = answerAs({
    state: shown.state,
    isAsked: mayAnswer({
      userId: viewer.userId,
      askedUser,
      askedMember: member ? { status: member.status, user: bankRefId(member.user) } : null,
      canNote: viewer.access.canNote,
    }),
    canAsk: viewer.access.canAsk,
    askedUser,
    answeredBy: bankRefId(q.answered_by),
  });
  if (how === null) refusePast(403, "not_yours", `Only ${shown.askedFor.name} can answer this. An admin, the President, the Treasurer or the Secretary can write an answer down.`);
  // Before whose answer it is: an old screen is told what the question is now.
  checkStill(shown, "answer", seen);
  if (how === "their_answer") refusePast(403, "their_answer", `${shown.askedFor.name} answered this, so only they can change the answer. Ask a follow-up instead.`);
  return how as "self" | "written";
}

export async function answerQuestion(event: H3Event, orgId: string, id: string, body: { answer?: unknown; seen?: unknown; removeFile?: unknown }) {
  if (!questionsReady()) notReady();
  const answer = textOf(body.answer);
  if (!answer) refusePast(400, "answer_required", "Write the answer.");
  tooLong(answer, MAX_ANSWER, "an answer");
  const { viewer, read, q, shown } = await questionFor(event, orgId, id, "canNote", "Answering a question about past finances");
  const members = (read.members ?? []) as any[];
  const askedUser = bankRefId(q.asked_user);
  const how = answeringAs(viewer, read, q, shown, body.seen);
  // Under the grant only when that is why they are here.
  const asHelper = how === "self" && viewer.helper && !viewer.access.canRead ? viewer.helper : null;
  const now = new Date().toISOString();
  // A file stays under the answer, whoever added it, until whoever saves chooses to remove it.
  const removed = body.removeFile === true ? bankRefId(q.answer_file) : null;
  return writeIfStill(orgId, viewer, read, q, {
    ...(removed ? { answer_file: null } : {}),
    state: "answered",
    // Named again, so an answer never ends up under someone the question was passed to at the same moment.
    asked_member: bankRefId(q.asked_member),
    asked_user: askedUser,
    answer,
    answered_by: viewer.userId,
    answered_at: now,
    helper: asHelper?.id ?? null,
  }, { also: removed ? [{ answer_file: { _eq: removed } }] : [], then: async () => {
    // Only once the answer is saved: a refused save leaves the file as it was.
    if (removed) await dropQuestionFile(orgId, removed);
    // The first answer only: a changed one tells no one.
    const askedBy = bankRefId(q.asked_by);
    if (shown.state === "open" && askedBy && askedBy !== viewer.userId && (await readsNow(orgId, read, askedBy))) {
      await tell(orgId, viewer.userId, askedBy, `${shown.askedFor.name} answered your question about past finances`, id);
    }
    if (asHelper) {
      const own = members.find((m) => bankRefId(m.user) === viewer.userId);
      try {
        await writeAuditEntry(
          buildPastHelperWorkEntry({
            organizationId: orgId,
            organizationName: await orgName(orgId),
            work: "answered",
            grantId: asHelper.id,
            rows: [],
            questionId: id,
            answer,
            actor: { userId: viewer.userId, name: personName(own) ?? "Someone", email: (own?.email ?? null) as string | null },
            occurredAt: now,
          }),
        );
      } catch (e) {
        console.error("[past-questions] ledger write failed:", e);
      }
    }
  } });
}

export async function passQuestion(event: H3Event, orgId: string, id: string, body: { askedMemberId?: unknown; seen?: unknown }) {
  if (!questionsReady()) notReady();
  const askedMemberId = textOf(body.askedMemberId);
  if (!askedMemberId) refusePast(400, "person_required", "Choose who to ask.");
  const { viewer, read, q, shown } = await questionFor(event, orgId, id, "canAsk", "Asking someone else");
  checkStill(shown, "pass", body.seen);
  const person = askableOr(orgId, read, askedMemberId);
  // Theirs already, unless the membership it was put to has gone and they hold another: only naming that one lets them answer.
  const now = ((read.members ?? []) as any[]).find((m) => String(m.id) === bankRefId(q.asked_member));
  if (person.userId === bankRefId(q.asked_user) && now?.status === "active" && bankRefId(now.user) === person.userId) refusePast(409, "already_theirs", "That question is already with them.");
  return writeIfStill(orgId, viewer, read, q, { asked_member: person.memberId, asked_user: person.userId }, {
    then: () => tellAsked(orgId, viewer, (read.members ?? []) as any[], bankRefId(q.asked_by), person.userId, id),
  });
}

export async function closeQuestion(event: H3Event, orgId: string, id: string, body: { note?: unknown; seen?: unknown }) {
  if (!questionsReady()) notReady();
  const note = textOf(body.note);
  tooLong(note, MAX_CLOSED_NOTE, "a note");
  const { viewer, read, q, shown } = await questionFor(event, orgId, id, "canAsk", "Closing a question");
  checkStill(shown, "close", body.seen, note);
  return writeIfStill(orgId, viewer, read, q, { state: "closed", closed_by: viewer.userId, closed_at: new Date().toISOString(), closed_note: note || null });
}
