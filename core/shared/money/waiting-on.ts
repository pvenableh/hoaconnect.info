/**
 * "waiting on …" for an approval, as the viewer reads it: the viewer is "you",
 * first, so a board member sees that the next move is theirs instead of
 * finding their own name in a list ("waiting on Ava Bennett, Bea Board").
 */
export interface WaitingPerson {
  userId?: string | null;
  name: string;
  office?: string | null;
}

export function andList(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

export function waitingOnWords(
  people: readonly WaitingPerson[],
  viewerId: string | null | undefined,
  opts: { office?: boolean } = {},
): string {
  const label = (p: WaitingPerson) => (opts.office && p.office ? `${p.name} (${p.office})` : p.name);
  const mine = !!viewerId && people.some((p) => p.userId === viewerId);
  const others = people.filter((p) => !viewerId || p.userId !== viewerId).map(label);
  return andList(mine ? ["you", ...others] : others);
}
