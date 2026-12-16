/**
 * The custom voice (docs/spec-phone-line.md §13). PH.3 made this as a stub so
 * the webhooks can call it; PH.6v fills the bodies.
 */
import type { Speech } from "#core/shared/phone/twiml";
import type { LoadedLine } from "#core/server/utils/phone-line";

/**
 * What to say for prompt `key` with this `text`: `{ play: url }` only when the
 * custom voice is on, chosen, and rendered for exactly this text; otherwise
 * `{ say: text }`. Makes no network call. The stub always says.
 */
export function speak(_loaded: Pick<LoadedLine, "line" | "addons">, _key: string, text: string): Speech {
  return { say: text };
}

/** Render the prompts that changed since the last render (after a save, when the voice turns on, "Try again"). The stub does nothing. */
export async function renderLineVoice(_orgId: string): Promise<void> {}
