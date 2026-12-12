/**
 * What an owner reads for a balance brought forward (D-76, spec-payments-desk
 * §21.7): the charge's own name, which says which part it is ("Balance brought
 * forward", or "…, fees and interest"), then the reason the board gave.
 */
export function broughtForwardLabel(title: string | null | undefined, reason: string | null | undefined): string {
  const name = title?.trim() || "Balance brought forward";
  const why = reason?.trim();
  return why ? `${name} · ${why}` : name;
}
