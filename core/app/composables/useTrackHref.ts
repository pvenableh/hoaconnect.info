/** The page of a track's record (core/shared/track/stage.ts): a draft decision opens in the editor. */
import type { TrackRecord } from "#core/shared/track/stage";

export const useTrackHref = () => {
  const { buildOrgPath } = useOrgNavigation();
  const decisions = useDecisionsBase();
  return (record: TrackRecord): string => {
    if (record.kind === "idea") return buildOrgPath(`/ideas/${record.id}`);
    if (record.kind === "project") return buildOrgPath(`/projects/${record.id}`);
    return buildOrgPath(record.draft ? decisions.editor(record.id) : decisions.page(record.id));
  };
};
