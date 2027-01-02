/**
 * Who a project's date may be told to ("Tell", docs/reminders.md): only people
 * who can open the step. Pure; the server says who each person is
 * (core/server/utils/step-people.ts), and checks the choice again.
 */
export interface StepPerson {
  id: string;
  name: string;
  /** Can open this project while residents cannot see it. */
  hidden: boolean;
  /** Can see its payment and notice steps while residents can see it. */
  staff: boolean;
}

/** Any member may be told of an ordinary step on a project residents see. */
export const canOpenStep = (p: Pick<StepPerson, "hidden" | "staff">, on: { shown: boolean; staffStep: boolean }): boolean =>
  on.shown ? !on.staffStep || p.staff : p.hidden;
