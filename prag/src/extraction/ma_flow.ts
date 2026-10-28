import type { Pool } from "pg";
import { z } from "zod";

import { proposeAction, type ProposedActionRow } from "../actions/service.js";
import type { ActionError } from "../actions/types.js";
import { assertNever } from "../shared/assert_never.js";
import { Ok, Err, type Result } from "../shared/result.js";
import { rePlan, type CurrentLot } from "../lots/planner.js";
import type { MaExtraction } from "./ma.js";

/**
 * The MA flow (ticket #349): extraction → diff/briefing → amendments + lot
 * re-plan, everything through approved pending actions.
 *
 * The route resolves the parent project from the MA document's po_number
 * routing key, then this module:
 * 1. proposes apply_field_changes for the project-level amendments (the
 *    registry's renderer computes the old→new briefing from the DB, and the
 *    executor records old values as of apply time — the true previous state);
 * 2. when the MA re-plans delivery, runs the pure planner's rePlan against
 *    the LIVE lots and maps the edit script to actions: update → update_lot,
 *    create → create_lot, cancel → update_lot(status='cancelled') — the
 *    disposition recorded on ticket #347.
 *
 * Serials allocate at apply time inside the executor; the per-project
 * counter guarantees MA1 → 1,2,3 then MA2 → 4,5,6 regardless of rejections.
 */

export const ProposeMaInputSchema = z.object({
  documentId: z.number().int().positive(),
  proposedBy: z.string().min(1).default("agent"),
});
export type ProposeMaInput = z.infer<typeof ProposeMaInputSchema>;

type MaFlowError = ActionError;

const MA_DOC_SCHEMA = z.object({
  id: z.number(),
  po_number: z.string().nullable(),
  extracted_text: z.string().nullable(),
  needs_ocr: z.boolean(),
});

export async function resolveProjectForMa(
  pool: Pool,
  documentId: number
): Promise<Result<{ projectId: number; documentText: string }, MaFlowError>> {
  const doc = await pool.query(
    "SELECT id, po_number, extracted_text, needs_ocr FROM documents WHERE id = $1",
    [documentId]
  );
  const docRow = MA_DOC_SCHEMA.safeParse(doc.rows[0]);
  if (!docRow.success) {
    return new Err({
      type: "not_found",
      message: `document ${String(documentId)} not found`,
    });
  }
  if (docRow.data.po_number === null) {
    return new Err({
      type: "validation",
      message: `MA document ${String(documentId)} carries no PO reference — re-upload with poNumber set`,
    });
  }
  if (docRow.data.needs_ocr || docRow.data.extracted_text === null) {
    return new Err({
      type: "validation",
      message:
        "document has no text layer (scanned) — OCR/vision support is not wired yet",
    });
  }
  const project = await pool.query<{ id: number }>(
    "SELECT id FROM projects WHERE po_number = $1",
    [docRow.data.po_number]
  );
  const projectRow = project.rows[0];
  if (projectRow === undefined) {
    return new Err({
      type: "not_found",
      message: `no project found for PO ${docRow.data.po_number} — upload the PO first`,
    });
  }
  return new Ok({
    projectId: projectRow.id,
    documentText: docRow.data.extracted_text,
  });
}

async function liveLots(pool: Pool, projectId: number): Promise<CurrentLot[]> {
  const res = await pool.query<{
    id: number;
    seq: number;
    quantity_rmpu: number;
    start_date: string | null;
    end_date: string | null;
  }>(
    `SELECT id, seq, quantity_rmpu, start_date, end_date
     FROM lots WHERE project_id = $1 AND status <> 'cancelled' ORDER BY seq`,
    [projectId]
  );
  return res.rows.map((row) => ({
    lotId: row.id,
    seq: row.seq,
    quantityRmpu: row.quantity_rmpu,
    startDate: row.start_date ?? undefined,
    endDate: row.end_date ?? undefined,
  }));
}

/** Same decided-replay semantics as the PO builder: pending proposals
 * replay, decided ones push the next run to a fresh suffixed keyspace. */
async function currentAttempt(pool: Pool, documentId: number): Promise<number> {
  const res = await pool.query<{ count: string }>(
    `SELECT count(*) AS count FROM pending_actions
     WHERE (idempotency_key LIKE $1 OR idempotency_key LIKE $2)
       AND status <> 'pending'`,
    // Delimiter-aware: `ma-doc-12` must not count `ma-doc-120`'s keys.
    [`ma-doc-${documentId}:%`, `ma-doc-${documentId}-r%`]
  );
  return Number(res.rows[0]?.count ?? "0");
}

export async function proposeMaAmendment(
  pool: Pool,
  input: ProposeMaInput,
  projectId: number,
  extraction: MaExtraction
): Promise<Result<ProposedActionRow[], MaFlowError>> {
  const attempt = await currentAttempt(pool, input.documentId);
  const prefix =
    attempt === 0
      ? `ma-doc-${input.documentId}`
      : `ma-doc-${input.documentId}-r${String(attempt)}`;
  const proposedBy = input.proposedBy;
  const actions: ProposedActionRow[] = [];

  if (extraction.amendedFields.length > 0) {
    const amended = await proposeAction(pool, {
      actionType: "apply_field_changes",
      payload: {
        projectId,
        maDocumentId: input.documentId,
        changes: extraction.amendedFields,
      },
      idempotencyKey: `${prefix}:field_changes`,
      proposedBy,
    });
    if (amended.isErr()) {
      return new Err(amended.error);
    }
    actions.push(amended.value);
  }

  if (extraction.deliverySchedule !== undefined) {
    const lots = await liveLots(pool, projectId);
    const currentTotal = lots.reduce((sum, lot) => sum + lot.quantityRmpu, 0);
    const amendedTotal = extraction.newTotalQuantityRmpu?.value ?? currentTotal;
    const plan = rePlan(lots, extraction.deliverySchedule.phases, amendedTotal);
    if (plan.isErr()) {
      return new Err({
        type: "validation",
        message: `revised delivery schedule rejected by the lot planner: ${plan.error.message}`,
      });
    }
    for (const edit of plan.value.editScript) {
      switch (edit.op) {
        case "update": {
          // Dates pass through UNCHANGED: null is the planner's explicit
          // clear-an-omitted-date signal — collapsing it to undefined would
          // silently keep the stale date.
          const proposed = await proposeAction(pool, {
            actionType: "update_lot",
            payload: {
              projectId,
              lotId: edit.lotId,
              quantityRmpu: edit.changes.quantityRmpu,
              startDate: edit.changes.startDate,
              endDate: edit.changes.endDate,
            },
            idempotencyKey: `${prefix}:update_lot:${String(edit.lotId)}`,
            proposedBy,
          });
          if (proposed.isErr()) {
            return new Err(proposed.error);
          }
          actions.push(proposed.value);
          break;
        }
        case "create": {
          const proposed = await proposeAction(pool, {
            actionType: "create_lot",
            payload: {
              projectId,
              seq: edit.spec.seq,
              quantityRmpu: edit.spec.quantityRmpu,
              startDate: edit.spec.startDate,
              endDate: edit.spec.endDate,
            },
            idempotencyKey: `${prefix}:create_lot:${String(edit.spec.seq)}`,
            proposedBy,
          });
          if (proposed.isErr()) {
            return new Err(proposed.error);
          }
          actions.push(proposed.value);
          break;
        }
        case "cancel": {
          const proposed = await proposeAction(pool, {
            actionType: "update_lot",
            payload: {
              projectId,
              lotId: edit.lotId,
              status: "cancelled",
            },
            idempotencyKey: `${prefix}:cancel_lot:${String(edit.lotId)}`,
            proposedBy,
          });
          if (proposed.isErr()) {
            return new Err(proposed.error);
          }
          actions.push(proposed.value);
          break;
        }
        default:
          assertNever(edit);
      }
    }
  }

  if (actions.length === 0) {
    return new Err({
      type: "validation",
      message: "this MA changes nothing the system tracks — nothing proposed",
    });
  }
  return new Ok(actions);
}
