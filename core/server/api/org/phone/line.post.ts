/**
 * POST /api/org/phone/line  { orgId|slug, number }  (docs/spec-phone-line.md §10.4 "Buy")
 *
 * Buys the number on the community's sub-account. Admin, then `phone_line`.
 *
 * 1. Claim the line row as `pending` (new, or a `released` one reused). A
 *    pending row under 5 minutes old is `setting_up`; an older one is
 *    recovered first (the number may already be ours).
 *    A reused row has no unique index to stop two requests at once, so each
 *    writes its own claim mark in `twilio_number_sid` and only the one whose
 *    mark is still there goes on to buy.
 * 2. The sub-account, then `buyNumber`. A refusal puts the row back: deleted if
 *    it was new, `released` if reused. No answer from Twilio to the purchase (a
 *    timeout, a 5xx) is not a refusal: the number may be ours and costing
 *    money, so the row stays `pending` and the sweep settles it.
 * 3. Usage triggers (a failure is logged only), then `active`.
 *    If that last write fails the row stays `pending` and the sweep finishes it.
 *
 * Twilio's 21422 ("PhoneNumber is not available") is `number_taken`. 21452 is
 * "no numbers in that area code", not a taken number, so it is `provider`
 * (spec §10.4 had it as `number_taken` from memory).
 */
import { randomBytes } from "node:crypto";
import { createItem, deleteItem, readItems, updateItem } from "@directus/sdk";
import { requireAddon } from "#core/server/utils/addons";
import { ensureUsageTriggers } from "#core/server/utils/phone-account";
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import { isStalePending, loadPhoneState, phoneError, phoneOrgId, purchaseTuning, recoverStalePurchase } from "#core/server/utils/phone-state";
import { buyNumber, getOrCreateSubAccount, isPhoneConfigured, logTwilioFailure, releaseNumber } from "#core/server/utils/twilio-master";
import { isDialableNumber, toE164 } from "#core/shared/phone/numbers";

const uniqueField = (e: any): string | null => {
  const list = [e, ...(Array.isArray(e?.errors) ? e.errors : [])];
  for (const x of list) if (x?.extensions?.code === "RECORD_NOT_UNIQUE" || x?.code === "RECORD_NOT_UNIQUE") return String(x?.extensions?.field ?? "organization");
  return null;
};

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await phoneOrgId(body);
  const { rows } = await requirePhoneAdmin(event, orgId, {
    line: { collection: "phone_lines", filter: { organization: { _eq: orgId } }, fields: ["id", "state", "state_changed_at", "phone_number"], limit: 1 },
  });
  await requireAddon(event, orgId, "phone_line");

  const number = toE164(typeof body.number === "string" ? body.number : null);
  if (!number || !isDialableNumber(number)) throw phoneError(400, "Pick a number from the list.", "bad_number");
  if (!isPhoneConfigured()) throw phoneError(503, "Phone service isn't set up on this server yet.", "not_configured");

  const directus = getTypedDirectus();
  const session = await getUserSession(event);
  let line = rows.line[0] as { id: string; state: string; state_changed_at?: string | null; phone_number?: string | null } | undefined;

  if (line?.state === "pending") {
    if (!isStalePending(line)) throw phoneError(409, "A number is already being set up. Give it a few minutes.", "setting_up");
    await recoverStalePurchase(orgId, line.id);
    line = (await directus.request((readItems as any)("phone_lines", { filter: { organization: { _eq: orgId } }, fields: ["id", "state", "state_changed_at", "phone_number"], limit: 1 })) as any[])?.[0];
  }
  if (line && line.state !== "released") throw phoneError(409, "Your community already has a number.", "has_line");

  // Claim.
  const now = new Date().toISOString();
  const isNew = !line;
  let lineId = "";
  let mark: string | null = null;
  /** The row still carries this request's mark. A new row has none: one line per community is a unique field. */
  const stillOurs = async (): Promise<boolean> => !mark || (await heldSid()) === mark;
  const heldSid = async (): Promise<string | null> => {
    const held = ((await directus.request((readItems as any)("phone_lines", { filter: { id: { _eq: lineId } }, fields: ["twilio_number_sid"], limit: 1 }))) as any[])?.[0];
    return held?.twilio_number_sid ?? null;
  };
  try {
    if (line) {
      lineId = line.id;
      mark = `claim-${randomBytes(12).toString("hex")}`;
      await directus.request((updateItem as any)("phone_lines", line.id, { state: "pending", state_changed_at: now, phone_number: number, twilio_number_sid: mark }));
      // Anyone who read `released` before that write has written by now; the last mark wins and buys.
      await new Promise((r) => setTimeout(r, purchaseTuning.settleMs));
      if (!(await stillOurs())) throw phoneError(409, "A number is already being set up. Give it a few minutes.", "setting_up");
    } else {
      const made = (await directus.request((createItem as any)("phone_lines", { organization: orgId, state: "pending", state_changed_at: now, phone_number: number }))) as { id: string };
      lineId = made.id;
    }
  } catch (e: any) {
    if (e?.data?.reason) throw e;
    const field = uniqueField(e);
    if (field === "phone_number") throw phoneError(409, "Someone just took that number. Pick another.", "number_taken");
    if (field) throw phoneError(409, "Your community already has a number.", "has_line");
    throw e;
  }

  const rollback = async () => {
    try {
      if (!(await stillOurs())) return; // the row is another purchase's now
      if (isNew) await directus.request((deleteItem as any)("phone_lines", lineId));
      else await directus.request((updateItem as any)("phone_lines", lineId, { state: "released", state_changed_at: new Date().toISOString(), phone_number: null, twilio_number_sid: null }));
    } catch (e: any) {
      console.error("[phone] could not undo a failed purchase:", e?.message ?? e);
    }
  };

  // On its own, so a failure here is known to have bought nothing.
  try {
    await getOrCreateSubAccount(orgId);
  } catch (e: any) {
    await rollback();
    if (e?.statusCode) throw e;
    logTwilioFailure("prepare the account", e);
    throw phoneError(502, "We couldn't reach the phone company. Try again in a minute.", "provider");
  }

  // Asked again right before money is spent.
  if (!(await stillOurs())) throw phoneError(409, "A number is already being set up. Give it a few minutes.", "setting_up");

  let bought: { sid: string; phoneNumber: string };
  try {
    bought = await buyNumber(orgId, { phoneNumber: number, lineId });
  } catch (e: any) {
    const failure = logTwilioFailure("buy number", e);
    const refused = failure.status !== null ? failure.status < 500 : failure.code !== null;
    if (!refused) throw phoneError(502, "The phone company didn't confirm your number. Give it a few minutes, then check here again.", "setup_unfinished");
    await rollback();
    if (failure.code === 21422) throw phoneError(409, "Someone just took that number. Pick another.", "number_taken");
    throw phoneError(502, "We couldn't reach the phone company. Try again in a minute.", "provider");
  }

  await ensureUsageTriggers(orgId);

  // Taken over while Twilio was answering (it took over five minutes): give back the number nobody would track.
  // Unless the sweep already wrote this very number on the row; and if the row cannot be read, nothing is given back.
  const sidNow = mark ? await heldSid().catch(() => mark) : null;
  if (mark && sidNow === bought.sid) return loadPhoneState(orgId);
  if (mark && sidNow !== mark) {
    await releaseNumber(orgId, bought.sid).catch((e) => logTwilioFailure("give back a second number", e));
    throw phoneError(409, "A number is already being set up. Give it a few minutes.", "setting_up");
  }

  try {
    await directus.request(
      (updateItem as any)("phone_lines", lineId, {
        state: "active",
        state_changed_at: new Date().toISOString(),
        phone_number: bought.phoneNumber,
        twilio_number_sid: bought.sid,
        purchased_by: session?.user?.id ?? null,
        purchased_at: new Date().toISOString(),
      })
    );
  } catch (e: any) {
    console.error("[phone] number bought but the line was not saved; the sweep will finish it:", e?.message ?? e);
    throw phoneError(500, "Your number was bought but we couldn't finish setting it up. It will finish on its own in a few minutes.", "setup_unfinished");
  }
  return loadPhoneState(orgId);
});
