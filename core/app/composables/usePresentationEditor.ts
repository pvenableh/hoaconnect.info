/**
 * One deck in the editor: its state, and the writes in
 * core/shared/presentations/editor.ts sent through $fetch.
 */
import { createPresentationEditor, type EditorState } from "#core/shared/presentations/editor";

export function usePresentationEditor(orgId: Ref<string | null>, id: Ref<string>) {
  const state = reactive<EditorState>({ deck: null, slides: [], upload: null });
  const editor = createPresentationEditor({
    state,
    orgId: () => orgId.value,
    id: () => id.value,
    request: (path, init) => $fetch(path, init as any),
  });
  return { state, ...editor };
}
