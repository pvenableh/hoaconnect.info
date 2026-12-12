/** Is a sent email limited to the people it went to? Shared by the web view and search. */
export const isRestrictedEmail = (email: { visibility?: string | null; recipient_filter?: string | null }): boolean =>
  email.visibility !== "public" || (!!email.recipient_filter && email.recipient_filter !== "all");
