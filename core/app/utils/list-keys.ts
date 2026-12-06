/** Up, Down, Home and End move focus among a list's links (the rail and page list). */
export function onListKeydown(event: KeyboardEvent) {
  const root = event.currentTarget as HTMLElement;
  const links = Array.from(root.querySelectorAll<HTMLElement>("a"));
  const at = links.indexOf(event.target as HTMLElement);
  if (at < 0) return;
  const next = {
    ArrowDown: (at + 1) % links.length,
    ArrowUp: (at - 1 + links.length) % links.length,
    Home: 0,
    End: links.length - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  links[next]?.focus();
}
