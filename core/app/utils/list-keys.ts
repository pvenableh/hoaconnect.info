function moveFocus(event: KeyboardEvent, selector: string, nextKey: string, prevKey: string) {
  const root = event.currentTarget as HTMLElement;
  const items = Array.from(root.querySelectorAll<HTMLElement>(selector));
  const at = items.indexOf(event.target as HTMLElement);
  if (at < 0) return;
  const next = {
    [nextKey]: (at + 1) % items.length,
    [prevKey]: (at - 1 + items.length) % items.length,
    Home: 0,
    End: items.length - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  items[next]?.focus();
}

/** Up, Down, Home and End move focus among a list's links (the page list). */
export const onListKeydown = (event: KeyboardEvent) => moveFocus(event, "a", "ArrowDown", "ArrowUp");

/** Left, Right, Home and End move focus along a row of links and its More button (the floor strip, the rail). */
export const onRowKeydown = (event: KeyboardEvent) => moveFocus(event, "a, button", "ArrowRight", "ArrowLeft");
