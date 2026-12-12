/**
 * Turning autopay on and off, as the law asks it kept (Reg E 12 CFR
 * 1005.10(b), 1005.13; docs/spec-payments-owner.md §4): the record of each
 * agreement in `autopay_authorizations`, the owner's copy by email, and the
 * notice that autopay is off.
 *
 * The collection waits for `scripts/add-autopay-authorizations.ts --apply`
 * (AUTOPAY_AUTHORIZATIONS=1): until then nothing reads or writes it and the
 * only copy is the one on `payment_methods`.
 */
import { createItem, readItems, updateItem } from "@directus/sdk";
import { notifyUsers } from "#core/server/utils/notify";
import { AUTHORIZATION_TEXT_VERSION } from "#core/shared/billing/autopay-authorization";
import type { AutopayScope } from "#core/shared/billing/autopay";

type Client = { request: (cmd: any) => Promise<any> };
export type AutopayEndedBy = "owner" | "method_removed" | "staff" | "member_left";

export const autopayAuthorizationsOn = (env: Record<string, string | undefined> = process.env): boolean => env.AUTOPAY_AUTHORIZATIONS === "1";

/** Close the member's open agreements. */
export async function endAuthorizations(directus: Client, orgId: string, memberId: string, endedAt: string, endedBy: AutopayEndedBy = "owner"): Promise<void> {
  if (!autopayAuthorizationsOn()) return;
  const open = ((await directus.request(
    readItems("autopay_authorizations" as never, {
      filter: { organization: { _eq: orgId }, member: { _eq: memberId }, ended_at: { _null: true } },
      fields: ["id"],
      limit: -1,
    } as any),
  )) ?? []) as Array<{ id: string }>;
  for (const row of open) {
    await directus.request(updateItem("autopay_authorizations" as never, row.id, { ended_at: endedAt, ended_by: endedBy } as any));
  }
}

/** Keep one agreement: the one before it (if any) ends where this one begins. */
export async function recordAuthorization(
  directus: Client,
  a: {
    organization: string;
    member: string;
    /** Who agreed, as named now: kept on the record, never updated. */
    memberName: string | null;
    paymentMethod: string;
    methodLabel: string;
    scope: AutopayScope;
    ceiling: number | null;
    text: string;
    authorizedAt: string;
    livemode: boolean;
  },
): Promise<void> {
  if (!autopayAuthorizationsOn()) return;
  await endAuthorizations(directus, a.organization, a.member, a.authorizedAt);
  await directus.request(
    createItem("autopay_authorizations" as never, {
      organization: a.organization,
      member: a.member,
      member_name: a.memberName,
      payment_method: a.paymentMethod,
      method_label: a.methodLabel,
      scope: a.scope,
      ceiling: a.ceiling,
      text: a.text,
      text_version: AUTHORIZATION_TEXT_VERSION,
      authorized_at: a.authorizedAt,
      livemode: a.livemode,
    } as any),
  );
}

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The owner keeps a copy of what they agreed to (1005.10(b)). Best-effort: the authorization is already stored. */
export async function emailAuthorizationCopy(organizationId: string, userId: string, orgName: string, text: string, authorizedAt: string): Promise<void> {
  try {
    const when = authorizedAt.slice(0, 10);
    await notifyUsers({
      organizationId,
      recipientUserIds: [userId],
      category: "payment",
      subject: `Your autopay authorization — ${orgName}`,
      message: `Autopay is on. A copy of what you agreed to on ${when} is in your email.`,
      path: "/payments",
      essential: true,
      email: {
        heading: "Your autopay authorization",
        subject: `Your autopay authorization — ${orgName}`,
        emailType: "notice",
        bodyHtml: `<p>Here is a copy of what you agreed to on ${esc(when)}. Keep it for your records.</p><p>${esc(text)}</p>`,
      },
    });
  } catch (e) {
    console.warn("[autopay] authorization copy not sent:", (e as Error).message);
  }
}

/** Essential: the owner must know a debit will not happen. */
export async function emailAutopayOff(organizationId: string, userId: string, orgName: string): Promise<void> {
  try {
    const message = `Autopay is off. ${orgName} will not charge your saved account on its own. Pay new bills from your Payments page.`;
    await notifyUsers({
      organizationId,
      recipientUserIds: [userId],
      category: "payment",
      subject: `Autopay is off — ${orgName}`,
      message,
      path: "/payments",
      essential: true,
      email: { heading: "Autopay is off", subject: `Autopay is off — ${orgName}`, emailType: "notice", bodyHtml: `<p>${esc(message)}</p>` },
    });
  } catch (e) {
    console.warn("[autopay] off notice not sent:", (e as Error).message);
  }
}
