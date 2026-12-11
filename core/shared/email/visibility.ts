/**
 * Who can open an email on the web, as its sender chooses it
 * (docs/email-sending.md §12). Private unless someone says public, and public
 * only for an email to the whole community: one to owners, tenants or chosen
 * people (a dues, collections or violation notice) never is.
 *
 * Pure: the composer and the save and send routes share it.
 */
export const EMAIL_VISIBILITIES = [
  { value: "private", label: "Private", blurb: "Only the people it's sent to, and your communications staff, can open the web version. They sign in first." },
  { value: "public", label: "Public", blurb: "Anyone with the link can read the web version without signing in. Every member sees it in the community feed, and it can appear on your public site." },
] as const;

export type EmailVisibility = (typeof EMAIL_VISIBILITIES)[number]["value"];
export type EmailAudience = "all" | "owners" | "tenants" | "custom";

export const PUBLIC_NEEDS_EVERYONE = "Only an email to all members can be public. This one stays private.";

/** Anything but a plain `public` is private. */
export const emailVisibilityOf = (value: unknown): EmailVisibility => (value === "public" ? "public" : "private");

export const isEmailAudience = (value: unknown): value is EmailAudience =>
  value === "all" || value === "owners" || value === "tenants" || value === "custom";

/** May an email to this audience be public? A missing or unknown audience may not. */
export const mayBePublic = (audience: unknown): boolean => audience === "all";
