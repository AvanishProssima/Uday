import type { Pool } from "pg";
import { z } from "zod";

import { proposeAction, type ProposedActionRow } from "../actions/service.js";
import type { ActionError, PartyRef } from "../actions/types.js";
import { planFromPhases } from "../lots/planner.js";
import { matchMasterValue } from "../masterdata/match.js";
import { Ok, Err, type Result } from "../shared/result.js";
import type { PoExtraction } from "./po.js";

/**
 * Proposal builder (ticket #348): turns a PO extraction into the ordered
 * pending-action set — master-value creations FIRST (one approval per value,
 * per the business rule), then the create_project action referencing them.
 *
 * Party policy: a matched master value is referenced as existing; ambiguous
 * and missing values become create_master_value proposals the operator can
 * reject (the match candidates surface in the operator's own search).
 *
 * Idempotency keys derive from the source document, so re-running the
 * extraction replays the same PENDING proposals instead of duplicating them.
 * Once any proposal from an attempt is decided (approved/rejected/failed),
 * the next run starts a fresh attempt (suffixed keys) — decided rows are
 * never replayed, and fresh party references always point at live actions.
 */

export const ProposeFromPoInputSchema = z.object({
  documentId: z.number().int().positive(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "expected an ISO date (YYYY-MM-DD)"),
  proposedBy: z.string().min(1).default("agent"),
});
export type ProposeFromPoInput = z.infer<typeof ProposeFromPoInputSchema>;

type MasterPartyKind = "consignee" | "inspection_agency" | "machine_category";

type PartyPlan = {
  kind: MasterPartyKind;
  name: string;
  ref: PartyRef;
  /** The proposed create_master_value row, when this call created/replayed one. */
  action?: ProposedActionRow;
};

async function planParty(
  pool: Pool,
  kind: MasterPartyKind,
  name: string,
  idempotencyPrefix: string,
  proposedBy: string
): Promise<Result<PartyPlan, ActionError>> {
  const match = await matchMasterValue(pool, kind, name);
  if (match.isErr()) {
    return new Err(match.error);
  }
  if (match.value.outcome === "matched") {
    return new Ok({
      kind,
      name,
      ref: { mode: "existing", masterRowId: match.value.match.id },
    });
  }
  const created = await proposeAction(pool, {
    actionType: "create_master_value",
    payload: { kind, name },
    idempotencyKey: `${idempotencyPrefix}:master:${kind}:${name}`,
    proposedBy,
  });
  if (created.isErr()) {
    return new Err(created.error);
  }
  return new Ok({
    kind,
    name,
    ref: { mode: "new", pendingActionId: created.value.id },
    action: created.value,
  });
}

/** Attempt number for this document: how many of its prior proposals are
 * already decided. Zero → first attempt (unsuffixed keys); each decided run
 * pushes the next run to a fresh suffixed keyspace. */
async function currentAttempt(pool: Pool, documentId: number): Promise<number> {
  const res = await pool.query<{ count: string }>(
    `SELECT count(*) AS count FROM pending_actions
     WHERE (idempotency_key LIKE $1 OR idempotency_key LIKE $2)
       AND status <> 'pending'`,
    // Delimiter-aware: `po-doc-12` must not count `po-doc-120`'s keys.
    [`po-doc-${documentId}:%`, `po-doc-${documentId}-r%`]
  );
  return Number(res.rows[0]?.count ?? "0");
}

export async function proposeProjectFromPo(
  pool: Pool,
  input: ProposeFromPoInput,
  extraction: PoExtraction
): Promise<Result<ProposedActionRow[], ActionError>> {
  const attempt = await currentAttempt(pool, input.documentId);
  const prefix =
    attempt === 0
      ? `po-doc-${input.documentId}`
      : `po-doc-${input.documentId}-r${String(attempt)}`;
  const proposedBy = input.proposedBy;

  const categoryName =
    extraction.machineCategory.value === "OTHER"
      ? (extraction.otherCategoryName ?? "Unnamed category")
      : extraction.machineCategory.value;

  const parties: [MasterPartyKind, string][] = [
    ["consignee", extraction.consignee.value],
    ["inspection_agency", extraction.inspectionAgency.value],
    ["machine_category", categoryName],
  ];

  const masterRows: ProposedActionRow[] = [];
  const refsByKind = new Map<MasterPartyKind, PartyRef>();
  for (const [kind, name] of parties) {
    const plan = await planParty(pool, kind, name, prefix, proposedBy);
    if (plan.isErr()) {
      return new Err(plan.error);
    }
    refsByKind.set(plan.value.kind, plan.value.ref);
    if (plan.value.action !== undefined) {
      masterRows.push(plan.value.action);
    }
  }

  const initialLotsPlan = planFromPhases(
    extraction.totalQuantityRmpu.value,
    extraction.deliveryPhases.map((phase) => ({
      quantityRmpu: phase.quantityRmpu,
      startDate: phase.startDate,
      endDate: phase.endDate,
    }))
  );
  if (initialLotsPlan.isErr()) {
    return new Err({
      type: "validation",
      message: `delivery schedule rejected by the lot planner: ${initialLotsPlan.error.message}`,
    });
  }

  const project = await proposeAction(pool, {
    actionType: "create_project",
    payload: {
      name: extraction.name.value,
      poNumber: extraction.poNumber.value,
      consignee: refsByKind.get("consignee"),
      inspectionAgency: refsByKind.get("inspection_agency"),
      machineCategory: refsByKind.get("machine_category"),
      rmpuType: extraction.rmpuType.value,
      startDate: input.startDate,
      poEndDate: extraction.poEndDate?.value,
      totalValuePaise: extraction.totalValuePaise?.value,
      gstRate: extraction.gstRate?.value,
      hsnCode: extraction.hsnCode?.value,
      description: extraction.description?.value,
      initialLots: initialLotsPlan.value.lots.map((lot) => ({
        quantityRmpu: lot.quantityRmpu,
        startDate: lot.startDate,
        endDate: lot.endDate,
      })),
    },
    idempotencyKey: `${prefix}:create_project`,
    proposedBy,
  });
  if (project.isErr()) {
    return new Err(project.error);
  }

  // Ordered response: master-value creations first, project last — the
  // approval queue works dependencies-first.
  return new Ok([...masterRows, project.value]);
}
