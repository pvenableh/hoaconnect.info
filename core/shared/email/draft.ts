/**
 * A draft saves itself before it has a subject. The column needs one, so it is
 * stored under this name and opens with the subject field empty again.
 */
export const UNTITLED_SUBJECT = "Untitled email";

export const storedSubject = (subject: string | null | undefined): string => (subject?.trim() ? subject : UNTITLED_SUBJECT);
export const openedSubject = (subject: string | null | undefined): string => (!subject || subject === UNTITLED_SUBJECT ? "" : subject);
