/**
 * The statement upload wizard's state (docs/plan-bank-pdf-wizard.md, "Wizard
 * design"): the files of one drop for every account, the reads, the free check
 * of each, the person's answers and the imports. Held by the wizard, not its
 * sheet, so closing and opening returns to the same place. The rules are
 * `core/shared/bank/statement-batch.ts`.
 *
 * A reading is paid for, so each is kept with its corrections in
 * `sessionStorage` under the community and the file's SHA-256 until it is
 * imported or left out.
 */
import { computed, markRaw, onScopeDispose, reactive, ref, watch, type UnwrapNestedRefs } from "vue";
import { toast } from "vue-sonner";
import {
  balanceGaps, filedAs, fileNameDate, importRun, inStatementOrder, missingSpans, monthRange, monthsMostlyIn, monthsOf, placeAccount, readRun,
  type BalanceGap, type FiledStatement, type Placement, type StatementFile, type StatementSpan,
} from "#core/shared/bank/statement-batch";
import { last4sFromFileName } from "#core/shared/bank/bank-layouts";
import { dollarsText } from "#core/shared/bank/statement-import";
import { readPdfStatement, type PdfStatement } from "#core/shared/bank/statement-pdf";
import { uploadSizeError } from "#core/app/utils/photo-upload";
import { errorOf, fdate, money } from "~/components/Bank/bank";
import type { PastAccount, PastAccountsAnswer, PdfReadAnswer, StatementPreview } from "./past-books";

export interface WizardFile extends StatementFile<File> {
  hash: string;
  reading: PdfReadAnswer | null;
  /** The account the person chose for this file. */
  chosen: string;
  preview: StatementPreview | null;
  /** What the preview was asked for; another answer is needed when it changes. */
  checkedKey: string;
  /** Why the check or the import could not be done. */
  problem: string;
  /** The person's own "keep the earlier year's days"; null to decide from the other statements. */
  stray: boolean | null;
  onlyBeforeStart: boolean;
  ticked: number[];
  /** Bumped by every correction. */
  version: number;
  leftOut: boolean;
}

export type Standing = "in" | "ready" | "fix" | "ask" | "checking" | "unread" | "could_not_read" | "too_big" | "out";

/** Why the assistant could not read it, in words the board can act on. */
export function pdfErrorOf(e: unknown): string {
  const x = e as { statusCode?: number; data?: { data?: { why?: string; error?: string } } };
  const data = x.data?.data;
  if (data?.why === "feature_off" || data?.why === "locked") return "Reading PDFs uses the assistant, which is off in this community. Upload the bank's CSV or OFX instead.";
  if (data?.why) return "Reading PDFs uses the assistant, which is not on for you here. Upload the bank's CSV or OFX instead.";
  if (data?.error === "member_cap") return "You have used this month's assistant allowance. Upload the bank's CSV or OFX instead, or try next month.";
  if (!x.statusCode) return "We didn't get an answer. Check your connection.";
  return errorOf(e);
}

const looksPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

async function hashOf(file: File): Promise<string> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    // No secure context: twins are told by name and size, and nothing is kept.
    return "";
  }
}

const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
export { monthName };

/** Missing months (YYYY-MM, in order) said once for each run of them, not once each. */
export function monthRuns(months: readonly string[]): Array<{ from: string; words: string; many: boolean }> {
  const next = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1)).toISOString().slice(0, 7);
  const runs: Array<[string, string]> = [];
  for (const m of months) {
    const last = runs.at(-1);
    if (last && next(last[1]) === m) last[1] = m;
    else runs.push([m, m]);
  }
  return runs.map(([from, to]) => {
    const start = from.slice(0, 4) === to.slice(0, 4) ? monthName(from).split(" ")[0] : monthName(from);
    return { from, words: from === to ? monthName(from) : `${start} to ${monthName(to)}`, many: from !== to };
  });
}
const signed = (v: number) => `${v < 0 ? "−" : ""}${money(Math.abs(v))}`;
export const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

export function useStatementWizard(opts: {
  orgId: () => string;
  past: () => PastAccountsAnswer;
  /** After an import that wrote something. */
  imported: () => void;
}) {
  const items = ref<WizardFile[]>([]);
  /** CSV, OFX, QFX and QBO files: the upload sheet takes them one at a time. */
  const downloads = ref<Array<{ id: number; file: File }>>([]);
  const answers = reactive<Record<string, string>>({});
  /** Files the person was shown when they answered about their digits. */
  const told = reactive(new Set<number>());
  const added = ref<PastAccount[]>([]);
  const step = ref<"files" | "check">("files");
  const running = ref<"" | "reading" | "importing">("");
  const stopping = ref(false);
  /** Why a run stopped early. */
  const stopped = ref("");
  const progress = reactive({ at: 0, of: 0 });
  const spent = ref(0);
  /** How many statements have been imported in this sitting; null before the first import. */
  const done = ref<number | null>(null);
  /** The file open on the fix screen. */
  const fixingId = ref<number | null>(null);
  let nextId = 0;
  let generation = 0;

  /** The accounts here, with any just added that the list has not reloaded. */
  const accounts = computed<PastAccount[]>(() => [
    ...opts.past().accounts,
    ...added.value.filter((a) => !opts.past().accounts.some((x) => x.id === a.id)),
  ]);
  
  /** The month the fiscal year begins: what "Download 2023" means. */
  const startMonth = computed(() => opts.past().fiscalStartMonth ?? 1);

  const filedOf = (accountId?: string): FiledStatement[] =>
    accounts.value.filter((a) => !accountId || a.id === accountId).flatMap((a) => (a.imports ?? []).map((i) => ({ ...i, account: a.id })));

  // ── Which account ─────────────────────────────────────────────────────────

  function placementOf(item: WizardFile): Placement {
    const { named, tail } = last4sFromFileName(item.name);
    return placeAccount({ accounts: accounts.value, chosen: item.chosen, named, tail, printed: item.reading ? item.reading.last4 : undefined, answers });
  }
  function accountOf(item: WizardFile): string {
    const p = placementOf(item);
    return "accountId" in p ? p.accountId : "";
  }

  /** A file placed by an answer given about other files, so the person is told. */
  function remembered(item: WizardFile): boolean {
    const printed = item.reading?.last4;
    if (!printed || item.chosen || told.has(item.id)) return false;
    const accountId = accountOf(item);
    if (accounts.value.find((a) => a.id === accountId)?.mask?.slice(-4) === printed) return false;
    return Object.entries(answers).some(([key, id]) => id === accountId && (key === printed || key.endsWith(`>${printed}`)));
  }

  // ── Keeping what was paid for ─────────────────────────────────────────────

  const keyOf = (item: WizardFile, org = opts.orgId()) => (item.hash ? `past-statement:${org}:${item.hash}` : "");
  function save(item: WizardFile, org = opts.orgId()) {
    const key = keyOf(item, org);
    if (!key || !item.reading) return;
    const { reading, clientKey, chosen, stray, onlyBeforeStart, ticked } = item;
    try {
      sessionStorage.setItem(key, JSON.stringify({ reading, clientKey, chosen, stray, onlyBeforeStart, ticked }));
    } catch {
      /* A full or blocked store only means a reload reads again. */
    }
  }
  function forget(item: WizardFile) {
    try {
      sessionStorage.removeItem(keyOf(item));
    } catch {
      /* nothing kept */
    }
  }
  function restore(item: WizardFile) {
    try {
      const kept = JSON.parse(sessionStorage.getItem(keyOf(item)) ?? "null");
      if (!kept?.reading?.pdf) return;
      Object.assign(item, kept, { status: "read", span: spanOf(kept.reading.pdf) });
    } catch {
      /* read it again */
    }
  }

  function spanOf(pdf: PdfStatement): StatementSpan {
    // The server's own rule for the period, so the months shown are the ones imported.
    const { periodStart, periodEnd } = readPdfStatement(pdf);
    return { periodStart, periodEnd, opening: pdf.opening, closing: pdf.closing };
  }

  // ── Files ─────────────────────────────────────────────────────────────────

  /** Adds a drop or a choice. Answers the one bank download that was all there was, to open at once. */
  async function add(files: File[]): Promise<File | null> {
    const mine = generation;
    const empty = !items.value.length && !downloads.value.length;
    for (const file of files.filter((f) => !looksPdf(f))) downloads.value.push({ id: nextId++, file: markRaw(file) });
    const pdfs = files.filter(looksPdf);
    for (const file of pdfs) {
      const item: WizardFile = {
        id: nextId++, file: markRaw(file), name: file.name, size: file.size, named: fileNameDate(file.name), status: "new", note: "",
        span: null, clientKey: crypto.randomUUID(), hash: await hashOf(file), reading: null, chosen: "", preview: null, checkedKey: "", problem: "",
        stray: null, onlyBeforeStart: false, ticked: [], version: 0, leftOut: false,
      };
      if (mine !== generation) return null;
      const tooBig = uploadSizeError(file);
      const account = accountOf(item);
      const filed = filedAs(item, filedOf(account || undefined));
      const twin = items.value.find((o) => (item.hash ? o.hash === item.hash : o.name === item.name && o.size === item.size));
      // Left out, then dropped again: it comes back as it was, with its reading.
      if (twin?.leftOut) {
        twin.leftOut = false;
        save(twin);
        continue;
      }
      if (tooBig) Object.assign(item, { status: "too_big", note: tooBig });
      else if (filed) Object.assign(item, { status: "already", note: "Already in Past Years.", span: filed, chosen: filed.account ?? "" });
      else if (twin) Object.assign(item, { status: "twin", note: `The same file as ${twin.name}.` });
      else restore(item);
      items.value.push(item);
    }
    void check();
    return empty && !pdfs.length && files.length === 1 ? files[0]! : null;
  }

  function remove(item: WizardFile) {
    items.value = items.value.filter((i) => i.id !== item.id);
    void check();
  }
  const removeDownload = (id: number) => (downloads.value = downloads.value.filter((d) => d.id !== id));

  function leaveOut(item: WizardFile) {
    item.leftOut = true;
    forget(item);
    void check();
  }

  /** The files with these digits are of this account. */
  function answer(last4: string, accountId: string) {
    const before = new Map(items.value.map((i) => [i.id, accountOf(i)]));
    for (const item of items.value) {
      const p = placementOf(item);
      if ("ask" in p && p.ask === "no_account" && p.last4 === last4) told.add(item.id);
    }
    answers[last4] = accountId;
    // A new key only where the account changed: the others may be retrying an import whose answer was lost.
    for (const item of items.value) if (item.status === "read" && accountOf(item) !== before.get(item.id)) item.clientKey = crypto.randomUUID();
    items.value.forEach((i) => save(i));
    void check();
  }
  /** The file name and the statement disagree: one answer for every file with the same pair. */
  function confirmPair(named: string, printed: string, files: WizardFile[], accountId: string) {
    answers[`${named}>${printed}`] = accountId;
    for (const item of files) choose(item, accountId);
  }
  function choose(item: WizardFile, accountId: string) {
    if (accountId !== accountOf(item)) recheck(item);
    item.chosen = accountId;
    // The old key answers `key_used` for another account.
    item.clientKey = crypto.randomUUID();
    save(item);
    void check();
  }
  /** The last answer no longer holds: not ready until the check answers again. */
  const recheck = (item: WizardFile) => Object.assign(item, { preview: null, checkedKey: "", problem: "" });
  function accountAdded(account: PastAccount) {
    added.value.push({ ...account, imports: account.imports ?? [] });
  }

  // ── The free check ────────────────────────────────────────────────────────

  /** An older statement of the account is here or filed, so a statement that starts in December keeps those rows. */
  function olderExists(item: WizardFile, accountId: string): boolean {
    const start = item.span?.periodStart ?? item.named;
    if (!start) return false;
    return (
      filedOf(accountId).some((f) => f.state === "imported" && !!f.periodStart && f.periodStart < start) ||
      items.value.some((o) => o !== item && !o.leftOut && accountOf(o) === accountId && !!(o.span?.periodStart ?? o.named) && (o.span?.periodStart ?? o.named)! < start)
    );
  }
  const keepsEarlier = (item: WizardFile, accountId = accountOf(item)) => item.stray ?? olderExists(item, accountId);

  function form(item: WizardFile, accountId: string): FormData {
    const f = new FormData();
    f.append("orgId", opts.orgId());
    f.append("accountId", accountId);
    f.append("file", item.file);
    f.append("pdfStatement", JSON.stringify(item.reading!.pdf));
    if (item.ticked.length) f.append("includeNotInFeed", JSON.stringify(item.ticked));
    if (keepsEarlier(item, accountId)) f.append("keepEarlier", "1");
    if (item.onlyBeforeStart) f.append("onlyBeforeStart", "1");
    return f;
  }

  let checking: Promise<void> | null = null;
  let again = false;
  /** Previews every read file whose account or settings changed. Costs nothing. */
  function check(): Promise<void> {
    if (checking) {
      again = true;
      return checking;
    }
    checking = (async () => {
      do {
        again = false;
        const mine = generation;
        for (const item of inStatementOrder(items.value as WizardFile[])) {
          // Another community was chosen: these are not its statements.
          if (mine !== generation) break;
          if (item.status !== "read" || item.leftOut) continue;
          const accountId = accountOf(item);
          if (!accountId) {
            Object.assign(item, { preview: null, checkedKey: "" });
            continue;
          }
          const wanted = JSON.stringify([accountId, keepsEarlier(item, accountId), item.onlyBeforeStart, item.ticked, item.version]);
          if (wanted === item.checkedKey) continue;
          item.checkedKey = wanted;
          item.problem = "";
          try {
            const preview = await $fetch<StatementPreview>("/api/org/past-books/imports/preview", { method: "POST", body: form(item, accountId) });
            if (item.checkedKey === wanted) item.preview = preview;
          } catch (e) {
            if (item.checkedKey === wanted) Object.assign(item, { preview: null, problem: pdfErrorOf(e) });
          }
        }
      } while (again);
    })().finally(() => (checking = null));
    return checking;
  }

  function correct(item: WizardFile, pdf: PdfStatement) {
    item.reading = { ...item.reading!, pdf };
    item.span = spanOf(pdf);
    item.ticked = [];
    item.version += 1;
    recheck(item);
    save(item);
    void check();
  }
  function change(item: WizardFile, patch: Partial<Pick<WizardFile, "stray" | "onlyBeforeStart" | "ticked">>) {
    Object.assign(item, patch);
    save(item);
    void check();
  }

  // ── The runs ──────────────────────────────────────────────────────────────

  const unread = computed(() => items.value.filter((i) => i.status === "new" && !i.leftOut));

  async function run(list: WizardFile[]) {
    if (running.value || !list.length) return;
    const mine = generation;
    const org = opts.orgId();
    running.value = "reading";
    stopping.value = false;
    stopped.value = "";
    Object.assign(progress, { at: 0, of: list.length });
    try {
      const why = await readRun(inStatementOrder(list), {
        // Another community's run ends here: the rest would be read, and paid for, by the wrong one.
        stopped: () => stopping.value || mine !== generation,
        explain: pdfErrorOf,
        step: async (item) => {
          progress.at += 1;
          const f = new FormData();
          f.append("orgId", org);
          f.append("file", item.file);
          const reading = await $fetch<PdfReadAnswer>("/api/org/past-books/imports/read-pdf", { method: "POST", body: f });
          if (mine !== generation) {
            // Paid for by the community that was open: kept for it.
            item.reading = reading;
            save(item, org);
            return;
          }
          item.reading = reading;
          item.span = spanOf(reading.pdf);
          item.status = "read";
          spent.value += reading.credits ?? 0;
          save(item);
          await check();
        },
      });
      if (mine === generation) stopped.value = why;
    } finally {
      if (mine === generation) running.value = "";
    }
  }
  const readAll = () => {
    step.value = "check";
    void check();
    return run(unread.value);
  };
  function readAgain(item: WizardFile) {
    item.status = "new";
    return run([item]);
  }

  // ── Standing, and what needs a person ─────────────────────────────────────

  function standing(item: WizardFile): Standing {
    if (item.leftOut || item.status === "twin") return "out";
    if (item.status === "too_big") return "too_big";
    if (item.status === "imported" || item.status === "already") return "in";
    if (item.status === "could_not_read") return "could_not_read";
    if (item.status !== "read") return "unread";
    if (!accountOf(item)) return "ask";
    if (item.preview) return item.preview.state === "ready" ? "ready" : "fix";
    return item.problem ? "fix" : "checking";
  }

  /** What is wrong with a statement that cannot import, in words. */
  function words(item: WizardFile): string {
    const p = item.preview;
    const month = item.span?.periodEnd ? monthName(item.span.periodEnd.slice(0, 7)) : item.name;
    if (item.problem) return item.problem;
    if (!p) return "";
    if (p.state === "does_not_add_up") return `${month} doesn't add up: ${dollarsText(Math.round((p.proof?.gap ?? 0) * 100))} is unaccounted for.`;
    if (p.state === "needs_balances") return "The starting or ending balance couldn't be read.";
    if (p.state === "unreadable") return p.problems?.length ? "Some rows couldn't be read." : "No rows could be read.";
    if (p.state === "year_refused") return (p.years ?? []).map((y) => y.message).join(" ");
    if (p.state === "after_start") {
      return p.afterStart.length >= p.rowCount
        ? `Every row in ${month} is dated on or after ${fdate(p.startDate)}, when your books start, so there is nothing to upload here.`
        : `${plural(p.afterStart.length, "row")} ${p.afterStart.length === 1 ? "is" : "are"} from after your books start.`;
    }
    if (p.state === "no_start") return "Choose your books' start date first.";
    return "It could not be checked.";
  }

  const spansOf = (accountId: string) => items.value.filter((i) => !i.leftOut && i.span && i.status !== "already" && i.status !== "twin" && accountOf(i) === accountId).map((i) => i.span!);

  interface Break extends BalanceGap {
    words: string;
    before: WizardFile | null;
    after: WizardFile | null;
  }
  /** One account's section: its files, what is missing and where the balances do not meet. */
  function sectionOf(accountId: string) {
    const mine = inStatementOrder(items.value as WizardFile[]).filter((i) => !i.leftOut && i.status !== "twin" && accountOf(i) === accountId);
    const dropped = spansOf(accountId);
    const filed = filedOf(accountId).filter((f) => f.state === "imported");
    const covered = [...dropped, ...filed];
    const have = new Set([...covered.flatMap(monthsOf), ...mine.filter((i) => !i.span && i.named).map((i) => i.named!.slice(0, 7))]);
    const holes = missingSpans(covered);
    const missing = [...new Set(holes.flatMap((h) => monthsMostlyIn(h.from, h.to)))].filter((m) => !have.has(m));
    const month = (d: string) => monthName(d.slice(0, 7)).split(" ")[0];
    const itemEnding = (end: string) => mine.find((i) => i.span?.periodEnd === end) ?? null;
    // A missing month already explains the break around it. A shorter hole names no month, so its break is said.
    const explained = holes.filter((h) => monthsMostlyIn(h.from, h.to).some((m) => missing.includes(m)));
    const breaks: Break[] = balanceGaps(dropped, filed)
      .filter((g) => !explained.some((h) => h.from > g.previousEnd && h.to < g.periodStart))
      .map((g) => ({
        ...g,
        words: `${monthName(g.periodEnd.slice(0, 7))} starts at ${signed(g.opening)} but ${month(g.previousEnd)} ended at ${signed(g.previousClosing)}.`,
        before: itemEnding(g.previousEnd),
        after: itemEnding(g.periodEnd),
      }));
    const of = (s: Standing) => mine.filter((i) => standing(i) === s);
    const cells = new Map<string, "in" | "ready" | "fix" | "missing">();
    for (const m of missing) cells.set(m, "missing");
    for (const i of mine) {
      const s = standing(i);
      // Nothing is wrong with a month still being read or checked.
      if (s === "unread" || s === "checking") continue;
      const state = s === "in" ? "in" : s === "ready" ? "ready" : "fix";
      for (const m of i.span ? monthsOf(i.span) : i.named ? [i.named.slice(0, 7)] : []) if (cells.get(m) !== "fix") cells.set(m, state);
    }
    for (const f of filed) for (const m of monthsOf(f)) cells.set(m, "in");
    // The first statement of an account may begin in the year before: those rows stay out unless kept, and that is said.
    const early = of("ready").filter((i) => !!i.preview?.stray && !!i.preview.earlierFrom && !keepsEarlier(i, accountId));
    // Refused at import for a reason the check does not show: it can be tried again.
    const refused = of("ready").filter((i) => !!i.note);
    const assumed = of("ready").filter(remembered);
    const waiting = [...of("unread"), ...of("checking")];
    return { mine, ready: of("ready"), inAlready: of("in"), early, refused, assumed, waiting, attention: [...of("fix"), ...of("could_not_read"), ...of("too_big")], missing, breaks, cells };
  }

  const sections = computed(() =>
    accounts.value
      .filter((a) => items.value.some((i) => !i.leftOut && accountOf(i) === a.id))
      .map((account) => ({ account, ...sectionOf(account.id) })),
  );
  /** Files whose account is not settled, one question per set of digits or per file. */
  const questions = computed(() => {
    const out: Array<{ key: string; placement: Extract<Placement, { ask: "no_account" | "which" }>; files: WizardFile[] }> = [];
    for (const item of inStatementOrder(items.value as WizardFile[])) {
      if (item.leftOut || (item.status !== "new" && item.status !== "read" && item.status !== "could_not_read")) continue;
      const p = placementOf(item);
      if (!("ask" in p) || p.ask === "later") continue;
      const key = p.ask === "no_account" ? `digits-${p.last4}` : p.named && p.printed ? `pair-${p.named}-${p.printed}` : `file-${item.id}`;
      const found = out.find((q) => q.key === key);
      if (found) found.files.push(item);
      else out.push({ key, placement: p, files: [item] });
    }
    return out;
  });
  const notRead = computed(() => items.value.filter((i) => !i.leftOut && (i.status === "already" || i.status === "twin" || i.status === "too_big") && !accountOf(i)));

  /** Not read yet, and named for a month that cannot take a statement. A name can mislead, so this only suggests. */
  const unusable = computed(() => {
    const { startDate, closedMonths } = opts.past();
    return unread.value.filter((i) => {
      const month = i.named?.slice(0, 7);
      return !!month && ((!!startDate && `${month}-01` >= startDate) || (closedMonths ?? []).includes(month));
    });
  });
  const removeUnusable = () => {
    const gone = new Set(unusable.value.map((i) => i.id));
    items.value = items.value.filter((i) => !gone.has(i.id));
  };
  /** Months between an account's first and last named files with none, from the names alone. */
  function namedMissing(accountId: string): string[] {
    const named = items.value.filter((i) => !i.leftOut && i.named && accountOf(i) === accountId).map((i) => i.named!.slice(0, 7)).sort();
    if (named.length < 2) return [];
    const have = new Set([...named, ...filedOf(accountId).filter((f) => f.state === "imported").flatMap(monthsOf)]);
    return monthRange(named[0]!, named[named.length - 1]!).filter((m) => !have.has(m));
  }

  // ── Import ────────────────────────────────────────────────────────────────

  const ready = computed(() => sections.value.flatMap((s) => s.ready));
  const stayOut = computed(() => items.value.filter((i) => i.status !== "twin" && ["fix", "ask", "unread", "could_not_read", "too_big", "out"].includes(standing(i))).length);

  async function importReady() {
    if (running.value) return;
    // Nothing is sent on an answer that is being checked again.
    await check();
    if (running.value || !ready.value.length) return;
    const mine = generation;
    const list = ready.value.map((item) => ({ item, accountId: accountOf(item) }));
    running.value = "importing";
    stopping.value = false;
    stopped.value = "";
    Object.assign(progress, { at: 0, of: list.length });
    let wrote = 0;
    try {
      const why = await importRun(list, {
        stopped: () => stopping.value || mine !== generation,
        explain: (e) => ((e as { statusCode?: number }).statusCode ? errorOf(e) : "We didn't get an answer. Import again: nothing is counted twice."),
        step: async ({ item, accountId }) => {
          progress.at += 1;
          // Left out or moved since the run began: not what was agreed to.
          if (item.leftOut || accountOf(item) !== accountId) return;
          item.note = "";
          const body = form(item, accountId);
          body.append("clientKey", item.clientKey);
          const r = await $fetch<{ written: number; already: boolean }>("/api/org/past-books/imports", { method: "POST", body });
          wrote += 1;
          forget(item);
          Object.assign(item, {
            status: "imported", chosen: accountId,
            note: r.already ? "Already uploaded." : r.written ? `${plural(r.written, "row")} imported.` : "No new rows.",
          });
        },
        refused: ({ item }, e) => {
          const data = (e as { data?: { data?: { reason?: string; preview?: StatementPreview } } }).data?.data;
          // The old key was used: the next try gets a new one.
          if (data?.reason === "key_used") item.clientKey = crypto.randomUUID();
          // What the route found sends it back to the list.
          if (data?.preview) item.preview = data.preview;
          item.note = (e as { statusCode?: number }).statusCode ? errorOf(e) : "";
        },
      });
      if (mine === generation) stopped.value = why;
    } finally {
      if (mine === generation) {
        running.value = "";
        if (wrote) {
          done.value = (done.value ?? 0) + wrote;
          toast.success(`${plural(wrote, "statement")} imported`);
          opts.imported();
        }
      }
    }
  }

  const stop = () => {
    if (running.value) stopping.value = true;
  };
  /** Keeps what is still to do, for another drop. */
  function addMore() {
    items.value = items.value.filter((i) => ["fix", "ask", "unread", "could_not_read", "checking", "ready"].includes(standing(i)));
    done.value = null;
    step.value = "files";
  }
  function clear() {
    generation += 1;
    items.value = [];
    downloads.value = [];
    added.value = [];
    Object.keys(answers).forEach((k) => delete answers[k]);
    told.clear();
    Object.assign(progress, { at: 0, of: 0 });
    running.value = "";
    stopped.value = "";
    spent.value = 0;
    done.value = null;
    step.value = "files";
    fixingId.value = null;
  }
  const fixing = computed(() => (items.value as WizardFile[]).find((i) => i.id === fixingId.value) ?? null);
  const openFix = (item: WizardFile | null) => (fixingId.value = item?.id ?? null);
  /** Runs the free check again after it could not be done. */
  function retry(item: WizardFile) {
    Object.assign(item, { checkedKey: "", problem: "" });
    void check();
  }
  /** Files whose account is not named and that no question asks about. */
  const loose = computed(() => inStatementOrder(items.value as WizardFile[]).filter((i) => {
    const p = placementOf(i);
    return !i.leftOut && (i.status === "new" || i.status === "could_not_read") && "ask" in p && p.ask === "later";
  }));

  watch(opts.orgId, clear);
  // Leaving the page: the file being sent is finished, nothing after it.
  onScopeDispose(() => (stopping.value = true));
  // The list reloaded (an import, a new account): check again against it.
  watch(() => opts.past(), () => {
    // What refused a statement may have changed (a year reopened): ask again about those.
    for (const item of items.value) if (item.status === "read" && standing(item) === "fix") item.checkedKey = "";
    void check();
  });

  return {
    items, downloads, accounts, startMonth, step, running, stopping, stopped, progress, spent, done, unread, ready, stayOut, sections, questions, loose, notRead, unusable, fixing, openFix,
    accountOf, standing, words, namedMissing, keepsEarlier,
    add, remove, removeDownload, leaveOut, answer, choose, confirmPair, accountAdded, correct, change, check, retry, readAll, readAgain, importReady, removeUnusable, stop, addMore, clear,
  };
}

/** The wizard as its components hold it (refs unwrapped). */
export type StatementWizard = UnwrapNestedRefs<ReturnType<typeof useStatementWizard>>;
