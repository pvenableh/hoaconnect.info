/** The community's members with a login, by name, and which of a project's steps each can open (step-people.get.ts). No project: one the caller is about to make. */
import type { StepPerson } from "#core/shared/projects/step-people";

export type { StepPerson };

export const stepPeople = async (orgId: string, project?: string | null): Promise<StepPerson[]> =>
  (await $fetch<{ people: StepPerson[] }>("/api/org/projects/step-people", { query: { orgId, ...(project ? { project } : {}) } })).people;
