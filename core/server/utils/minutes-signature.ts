/**
 * Signed minutes on the server (docs/spec-meeting-papers.md, "Signing the minutes").
 *
 * hoa_minutes_signatures gets no Directus policy for anyone: every read and write is a route with the app's
 * token. One row per signature, kept for good; a standing one holds `active_key` (the paper's id, unique),
 * a withdrawn one has it cleared and `withdrawn_at` set.
 *
 * Two rules keep a stale signature from ever being shown:
 *   - Whatever changes a printed fact calls `refreshPaperPdfs` or `reconcileSignature`, which withdraws a
 *     signature whose hash no longer matches what the minutes print.
 *   - Whatever reads or draws a signature also asks `reconcileSignature`, which only ever returns one that
 *     matches the hash NOW, whether or not a writer remembered to withdraw it.
 * Withdrawing tells nobody. Nothing returned to a browser carries an IP address or a browser name.
 */
import { createHash } from "node:crypto";
import { createItem, readItems, updateItem } from "@directus/sdk";
import { canonicalJson, signatureStands, signatureView, signedRecord, type MinutesSignatureView, type SignedRecord } from "#core/shared/meetings/paper/signature";
import { formsGateMessage } from "#core/shared/billing/forms-plan";
import { orgTimeZone } from "#core/shared/org-timezone";
import { getFormsGate } from "./forms-gate";
import { paperLayoutInput, type PaperLayoutSource } from "./meeting-paper-layout-input";
import { storedBlocks } from "./meeting-papers";

export const SIGNATURES = "hoa_minutes_signatures";

/** What a read of a signature takes: never the IP, the browser or the record. */
export const SIGNATURE_FIELDS = ["id", "organization", "paper", "signed_by", "active_key", "signed_name", "signed_title", "signed_at", "content_hash", "withdrawn_at"] as const;

export type SignatureRow = Record<string, any>;

/** The one place a record is hashed: its facts, not the context beside them. */
export function hashRecord(record: SignedRecord): string {
  return createHash("sha256").update(canonicalJson(record.facts)).digest("hex");
}

/** The record of the facts the minutes print now, and its hash. `signature` is never part of it. */
export function minutesRecord(src: PaperLayoutSource): { record: SignedRecord; hash: string } {
  const record = signedRecord(paperLayoutInput({ ...src, kind: "minutes", signature: null }));
  return { record, hash: hashRecord(record) };
}

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "string" ? v : ((v as { id?: string }).id ?? null));
export const signerIdOf = (row: SignatureRow | null | undefined): string | null => idOf(row?.signed_by);

/**
 * The paper's standing signature row (not yet checked against the minutes), or null.
 * `strict` lets a failed read throw; otherwise it reads as no signature, which shows none.
 */
export async function readStandingSignature(paperId: string, strict = false): Promise<SignatureRow | null> {
  try {
    const rows = (await getTypedDirectus().request(
      (readItems as any)(SIGNATURES, { filter: { paper: { _eq: paperId }, active_key: { _nnull: true } }, fields: [...SIGNATURE_FIELDS], limit: 1 })
    )) as SignatureRow[];
    return rows?.[0] ?? null;
  } catch (e: any) {
    if (strict) throw e;
    console.warn("[minutes-signature] read failed:", e?.message ?? String(e));
    return null;
  }
}

/** Withdraw a signature: keep the row, clear its key, say when. Best-effort; a failure is logged. */
export async function withdrawSignature(id: string): Promise<boolean> {
  try {
    await getTypedDirectus().request((updateItem as any)(SIGNATURES, id, { withdrawn_at: new Date().toISOString(), active_key: null }));
    return true;
  } catch (e: any) {
    console.error("[minutes-signature] not withdrawn:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    return false;
  }
}

export interface Reconciled {
  /** What the minutes print now. */
  hash: string;
  /** The signature that stands for exactly this, or null. */
  row: SignatureRow | null;
  view: MinutesSignatureView | null;
  /** A signature that no longer matched was withdrawn by this call. */
  withdrew: boolean;
}

/**
 * The signature that stands for these minutes as they are now. A standing signature whose hash differs is
 * stale: it is never returned, and with `withdraw` it is withdrawn on the spot. `skipRead` is for a caller
 * that knows there is no row to find (a paper that is not minutes).
 */
export async function reconcileSignature(src: PaperLayoutSource & { paperId: string; orgId?: string }, opts: { withdraw: boolean; row?: SignatureRow | null }): Promise<Reconciled> {
  const { hash } = minutesRecord(src);
  const row = opts.row !== undefined ? opts.row : await readStandingSignature(src.paperId);
  const stands = signatureStands(row, hash);
  let withdrew = false;
  if (row && !stands && opts.withdraw && row.id) withdrew = await withdrawSignature(String(row.id));
  const tz = orgTimeZone(src.org);
  return { hash, row: stands ? row : null, view: stands && row ? signatureView(row as never, tz) : null, withdrew };
}

/** Write a signature row. Throws what Directus throws (RECORD_NOT_UNIQUE when someone else holds the key). */
export async function createSignature(data: {
  organization: string;
  paper: string;
  signedBy: string;
  signedName: string;
  signedTitle: string | null;
  hash: string;
  record: SignedRecord;
  ip: string | null;
  userAgent: string | null;
}): Promise<SignatureRow> {
  return (await getTypedDirectus().request(
    (createItem as any)(
      SIGNATURES,
      {
        organization: data.organization,
        paper: data.paper,
        signed_by: data.signedBy,
        active_key: data.paper,
        signed_name: data.signedName,
        signed_title: data.signedTitle,
        signed_at: new Date().toISOString(),
        content_hash: data.hash,
        signed_record: data.record,
        ip: data.ip,
        user_agent: data.userAgent,
      },
      { fields: [...SIGNATURE_FIELDS] }
    )
  )) as SignatureRow;
}

/** Is this the unique index refusing a second standing signature? */
export const isNotUnique = (e: any): boolean => e?.errors?.[0]?.extensions?.code === "RECORD_NOT_UNIQUE";

/**
 * A member's name changed (a profile edit, an approved change request, an admin's edit): minutes that
 * print it must be checked. Every standing signature in the community is read (usually none), and the
 * meetings behind them are redrawn, which withdraws any whose hash moved. Best-effort, never throws.
 */
export async function recheckSignedMinutes(orgId: string, userId: string): Promise<void> {
  try {
    const rows = (await getTypedDirectus().request(
      (readItems as any)(SIGNATURES, { filter: { organization: { _eq: orgId }, active_key: { _nnull: true } }, fields: ["paper.meeting"], limit: -1 })
    )) as Array<{ paper?: { meeting?: unknown } | string | null }>;
    const meetings = new Set<string>();
    for (const r of rows ?? []) {
      const m = idOf(typeof r.paper === "object" ? r.paper?.meeting : null);
      if (m) meetings.add(m);
    }
    const { refreshPaperPdfs } = await import("./meeting-paper-file");
    for (const m of meetings) await refreshPaperPdfs(orgId, m, userId);
  } catch (e: any) {
    console.warn("[minutes-signature] signed minutes not rechecked:", e?.message ?? String(e));
  }
}

/**
 * What the papers read says about signing, for minutes: the standing signature (checked against the hash,
 * never withdrawn by a read), and for an approver of approved unsigned minutes whether signing is open.
 * Empty for minutes that are not posted. The signer's token is the hash of what they are shown.
 */
export async function signingOf(
  orgId: string,
  row: Record<string, any> | null,
  meeting: Record<string, any>,
  org: Record<string, any> | null | undefined,
  mayApprove: boolean
): Promise<{ signature?: MinutesSignatureView; may_sign?: true; sign_seen?: string; sign_plan_message?: string }> {
  if (!row || row.posted_blocks == null || (row.status !== "posted" && row.status !== "approved")) return {};
  const approved = row.status === "approved";
  const signed = await reconcileSignature(
    { paperId: String(row.id), meeting, org, kind: "minutes", status: row.status, blocks: storedBlocks(row.posted_blocks), postedAt: row.posted_at, revisedAt: row.revised_at, approvedAt: approved ? row.approved_at : null },
    { withdraw: false }
  );
  if (signed.view) return { signature: signed.view };
  if (!approved || !mayApprove) return {};
  const gate = await getFormsGate(orgId);
  return gate.allowed ? { may_sign: true, sign_seen: signed.hash } : { sign_plan_message: formsGateMessage(gate.reason) };
}
