/**
 * Call · Text · Email for a person on a record (docs/plan-ux-rollout.md W5.4,
 * 2.9 "Records"). Pure, so the links are tested without a DOM: a phone number
 * becomes digits and a leading +, and a verb with nothing to reach is left out.
 */
export interface ContactLink {
  verb: "call" | "text" | "email";
  label: "Call" | "Text" | "Email";
  icon: string;
  href: string;
  /** "Call Dana Whitfield" — the button's accessible name. */
  aria: string;
}

/** Digits and a leading +, for tel: and sms: links. "" when there are none. */
export function dialable(phone?: string | null): string {
  if (!phone) return "";
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";
  return trimmed.startsWith("+") ? `+${digits}` : digits;
}

export function contactLinks(c: { name?: string | null; phone?: string | null; email?: string | null }): ContactLink[] {
  const who = c.name?.trim() ? ` ${c.name.trim()}` : "";
  const out: ContactLink[] = [];
  const tel = dialable(c.phone);
  if (tel) {
    out.push({ verb: "call", label: "Call", icon: "lucide:phone", href: `tel:${tel}`, aria: `Call${who}` });
    out.push({ verb: "text", label: "Text", icon: "lucide:message-square", href: `sms:${tel}`, aria: `Text${who}` });
  }
  const email = c.email?.trim();
  if (email && email.includes("@")) {
    out.push({ verb: "email", label: "Email", icon: "lucide:mail", href: `mailto:${email}`, aria: `Email${who}` });
  }
  return out;
}
