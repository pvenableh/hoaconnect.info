/**
 * Carry out a transition plan, in the plan's order.
 *
 * Directus gives us no transaction across these writes, so a failure halfway
 * through is a real possibility and the design has to survive it. It does,
 * because of a property of the ordering that is worth stating plainly:
 *
 *   **every prefix of this sequence is a safe state.**
 *
 *   promote → final sync → revoke → deactivate → end-date → detach → grace → export → audit
 *
 * Stop after step 1 and the community has an extra administrator. Stop after
 * step 2 and the manager has lost their permissions but everything else stands.
 * At no point is there a state with nobody able to run the account — which is
 * exactly the state the old one-shot detach could produce, and could not
 * recover from. So on failure this reports what completed and stops; it does not
 * attempt to roll back, because rolling back means re-granting a manager access
 * the admin just asked to remove.
 */

import { createItem, readItems, updateItem } from "@directus/sdk";
import type { TransitionPlan, TransitionStep } from "#core/shared/transition/plan";
import { NO_GRANTS } from "#core/shared/transition/grants";
import { buildTransitionAuditEntry, type AuditActor } from "#core/shared/transition/audit";
import { EXPORT_TTL_DAYS } from "#core/shared/export/manifest";

export interface StepResult {
  readonly kind: TransitionStep["kind"];
  readonly label: string;
  readonly status: "done" | "skipped" | "failed";
  /** Why it was skipped, or what went wrong. */
  readonly note?: string;
}

export interface TransitionResult {
  readonly completed: boolean;
  readonly steps: readonly StepResult[];
  readonly auditEntryId: string | null;
  readonly exportId: string | null;
  readonly graceEndsAt: string | null;
}

/** Job states that mean an export is already being built for this org. */
const EXPORT_IN_FLIGHT = ["queued", "running"] as const;

export async function executeTransitionPlan(input: {
  readonly plan: TransitionPlan;
  readonly organizationId: string;
  readonly organizationName: string;
  readonly hoaAdminRoleId: string;
  readonly billingAccountId: string | null;
  readonly actor: AuditActor;
  readonly now: string;
}): Promise<TransitionResult> {
  const { plan, organizationId, actor, now } = input;

  if (!plan.canExecute) {
    throw createError({
      statusCode: 409,
      statusMessage:
        plan.blockers[0]?.message ?? "This transition cannot be carried out yet.",
      data: { blockers: plan.blockers },
    });
  }

  const directus = getTypedDirectus();
  const results: StepResult[] = [];
  let auditEntryId: string | null = null;
  let exportId: string | null = null;

  for (const step of plan.steps) {
    try {
      switch (step.kind) {
        case "promote_admin": {
          const successorId = plan.successor?.id;
          if (!successorId) {
            results.push({ ...base(step), status: "skipped", note: "No successor named." });
            break;
          }
          // Org admin-ness lives on `hoa_members.role` — that is what
          // checkAdminAccess reads, and what the members UI writes. The
          // platform-level directus_users role is a separate concern and is
          // deliberately not touched here.
          await directus.request(
            updateItem("hoa_members", successorId, { role: input.hoaAdminRoleId } as any)
          );
          results.push({ ...base(step), status: "done" });
          break;
        }

        case "final_sync": {
          // Never throws and never fails the transition: the manager's
          // offboarding does not wait on Intuit (spec-quickbooks Decided 7).
          results.push(await runFinalSync(step, organizationId));
          break;
        }

        case "revoke_grants": {
          for (const memberId of step.targetIds) {
            // Written as a complete all-false set rather than null: a null
            // reads as "no answer" to anything that inspects a single flag.
            await directus.request(
              updateItem("hoa_members", memberId, { manager_permissions: NO_GRANTS } as any)
            );
          }
          await endHelperGrants(directus, organizationId, step.targetIds, now, actor);
          results.push({ ...base(step), status: "done" });
          break;
        }

        case "deactivate_member": {
          for (const memberId of step.targetIds) {
            await directus.request(
              updateItem("hoa_members", memberId, { status: "inactive" } as any)
            );
          }
          results.push({ ...base(step), status: "done" });
          break;
        }

        case "end_vendor": {
          for (const vendorId of step.targetIds) {
            await directus.request(
              updateItem("hoa_vendors", vendorId, {
                active_until: now.slice(0, 10),
                status: "inactive",
              } as any)
            );
          }
          results.push({ ...base(step), status: "done" });
          break;
        }

        case "detach_billing": {
          await directus.request(
            updateItem("hoa_organizations", organizationId, {
              billing_account: null,
              subscription_status: "expired",
            } as any)
          );
          // The agency must stop paying for a property it no longer bills for.
          // The old detach route did this and dropping it would quietly
          // overcharge them — Stripe prorates the seat down.
          if (input.billingAccountId) {
            await syncBillingAccountSeats(input.billingAccountId);
          }
          results.push({ ...base(step), status: "done" });
          break;
        }

        case "open_grace": {
          await directus.request(
            updateItem("hoa_organizations", organizationId, {
              grace_ends_at: plan.graceEndsAt,
            } as any)
          );
          results.push({ ...base(step), status: "done" });
          break;
        }

        case "offer_export": {
          // Respect the one-at-a-time rule the export queue enforces, rather
          // than reaching around it: a second archive for the same org would
          // duplicate hundreds of megabytes of work for an identical result.
          const inFlight = (await directus.request(
            readItems("hoa_data_exports", {
              filter: {
                organization: { _eq: organizationId },
                status: { _in: [...EXPORT_IN_FLIGHT] },
              },
              fields: ["id"] as any,
              limit: 1,
            })
          )) as any[];

          if (inFlight?.length) {
            results.push({
              ...base(step),
              status: "skipped",
              note: "An export is already being prepared for this community.",
            });
            break;
          }

          const row = (await directus.request(
            createItem("hoa_data_exports", {
              organization: organizationId,
              requested_by: actor.userId,
              status: "queued",
              tier: "shareable",
              include_files: false,
              expires_at: new Date(
                new Date(now).getTime() + EXPORT_TTL_DAYS * 86_400_000
              ).toISOString(),
            } as any)
          )) as { id: string };
          exportId = row.id;
          await requestExportBuild(row.id);
          results.push({ ...base(step), status: "done" });
          break;
        }

        case "write_audit": {
          auditEntryId = await writeAuditEntry(
            buildTransitionAuditEntry({
              plan,
              organizationId,
              organizationName: input.organizationName,
              actor,
              occurredAt: now,
            })
          );
          results.push({ ...base(step), status: "done" });
          break;
        }
      }
    } catch (error: any) {
      // Stop here. Everything already written is a safe state (see the header);
      // continuing past a failure would write later steps on top of an unknown
      // one, and the audit entry would then describe work that did not happen.
      results.push({
        ...base(step),
        status: "failed",
        note: error?.message || "Unknown error",
      });
      return {
        completed: false,
        steps: results,
        auditEntryId,
        exportId,
        graceEndsAt: plan.graceEndsAt,
      };
    }
  }

  return {
    completed: true,
    steps: results,
    auditEntryId,
    exportId,
    graceEndsAt: plan.graceEndsAt,
  };
}

/** One pass's budget here: well inside the route's time, and one adapter call is capped at 25s. */
export const FINAL_SYNC_BUDGET_MS = 20_000;

/**
 * Run one bounded sync pass for the community's link. Anything but a clean,
 * finished pass is reported as skipped with a plain reason; this never throws.
 */
async function runFinalSync(step: TransitionStep, organizationId: string): Promise<StepResult> {
  const skipped = (note: string): StepResult => ({ ...base(step), status: "skipped", note });
  const linkId = step.targetIds[0];
  if (!linkId) return skipped("No QuickBooks link to sync.");
  try {
    const { runSyncPass } = await import("#core/server/quickbooks/sync");
    const run = await runSyncPass(
      { id: linkId, organization: organizationId },
      { trigger: "transition", budgetMs: FINAL_SYNC_BUDGET_MS }
    );
    if (run.state === "busy") return skipped("A QuickBooks sync was already running, so no last copy was taken.");
    if (run.state === "skipped") return skipped("QuickBooks is no longer connected, so there was nothing to copy.");
    if (run.outcome === "rate_limited") return skipped("QuickBooks asked us to slow down, so no last copy was taken.");
    if (run.outcome === "failed") return skipped(`QuickBooks could not be reached${run.error ? `: ${run.error}` : "."}`);
    if (run.outcome === "partial" || run.more) return skipped("QuickBooks was too slow to finish; the last copy is incomplete.");
    return { ...base(step), status: "done" };
  } catch (error: any) {
    return skipped(`QuickBooks could not be reached${error?.message ? `: ${String(error.message).slice(0, 200)}` : "."}`);
  }
}

function base(step: TransitionStep): { kind: TransitionStep["kind"]; label: string } {
  return { kind: step.kind, label: step.label };
}

/**
 * End every open helper row (docs/spec-delegation.md) naming one of these
 * members: `ends_at` now, `end_reason` transition, the name frozen. Ended, not
 * deleted. A community without the collection yet has no rows to end; any
 * other failure throws, so the step reports failed rather than done.
 */
async function endHelperGrants(
  directus: ReturnType<typeof getTypedDirectus>,
  organizationId: string,
  memberIds: readonly string[],
  now: string,
  actor: AuditActor
): Promise<void> {
  if (memberIds.length === 0) return;
  let open: any[];
  try {
    open = ((await directus.request(
      readItems("hoa_area_grants" as any, {
        filter: {
          organization: { _eq: organizationId },
          member: { _in: [...memberIds] },
          _or: [{ ends_at: { _null: true } }, { ends_at: { _gt: now } }],
        } as any,
        fields: ["id", "member.first_name", "member.last_name", "member.email"] as any,
        limit: -1,
      })
    )) ?? []) as any[];
  } catch (e: any) {
    if (/hoa_area_grants|collection|forbidden/i.test(String(e?.message ?? e))) return;
    throw e;
  }
  for (const row of open) {
    const m = row.member ?? {};
    const name = [m.first_name, m.last_name].filter(Boolean).join(" ").trim() || m.email || "";
    await directus.request(
      updateItem("hoa_area_grants" as any, String(row.id), {
        ends_at: now,
        ended_by: actor.userId ?? null,
        end_reason: "transition",
        holder_name: name,
      } as any)
    );
  }
}
