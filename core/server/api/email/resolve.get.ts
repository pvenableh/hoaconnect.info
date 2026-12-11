import { readItems } from "@directus/sdk";
import type { HoaEmail } from "#core/types/directus";
import { WEB_AUDIENCE_FIELDS, isSignedIn, mayViewSentEmail } from "../../utils/email-web-access";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolve a friendly web-view reference to a concrete email id.
 *
 * Used by the public page /{org-slug}/announcements/email/{ref}, where `ref` is
 * either the email's web_slug (pretty) or its id (always-unique fallback). The
 * org slug scopes the lookup so web_slugs only need to be unique per-org.
 *
 * Public for SENT emails that someone made public and sent to everyone. Any
 * other sent email resolves only for the people it was sent to and for senders
 * (utils/email-web-access.ts); a draft only for senders.
 *
 * Signed out, everything that isn't public answers the same 401, an address
 * with no email included: the page then offers a sign-in, and neither the
 * subject nor whether the email exists is given away (`web_slug` comes from the
 * subject, so it is guessable). Signed in without access is "not found".
 */
export default defineEventHandler(async (event) => {
  const { org, ref } = getQuery(event) as { org?: string; ref?: string };

  if (!org || !ref) {
    throw createError({ statusCode: 400, message: "org and ref are required" });
  }

  const directus = getTypedDirectus();

  // Match either web_slug or (when it looks like one) the id, scoped to the org.
  const idOr = UUID_RE.test(ref) ? [{ id: { _eq: ref } }] : [];

  const emails = (await directus.request(
    readItems("hoa_emails", {
      filter: {
        organization: { slug: { _eq: org } },
        status: { _in: ["sent", "draft"] },
        _or: [{ web_slug: { _eq: ref } }, ...idOr],
      },
      fields: ["id", "subject", "web_slug", "status", "organization", ...WEB_AUDIENCE_FIELDS] as any,
      limit: 1,
    })
  )) as unknown as Array<Pick<HoaEmail, "id" | "subject" | "web_slug" | "status" | "organization">>;

  // The one refusal, whatever the reason.
  const refuse = async () =>
    (await isSignedIn(event))
      ? createError({ statusCode: 404, message: "Email not found" })
      : createError({ statusCode: 401, message: "Sign in to open this email" });

  const email = emails[0];
  if (!email) throw await refuse();
  const orgId = typeof email.organization === "string" ? email.organization : (email.organization as { id?: string } | null)?.id;
  if (email.status === "sent" && !(orgId && (await mayViewSentEmail(event, email as any, orgId)))) {
    throw await refuse();
  }
  if (email.status === "draft") {
    const allowed = orgId
      ? await requireAreaWork(event, orgId, "communications").then(() => true, () => false)
      : false;
    if (!allowed) throw await refuse();
  }

  setHeader(event, "Cache-Control", "private, no-store");
  return { id: email.id, subject: email.subject };
});
