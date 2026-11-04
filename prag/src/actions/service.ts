import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import { normalizeError } from "../shared/errors.js";
import { fromError } from "zod-validation-error";
import { Ok, Err, type Result } from "../shared/result.js";
import { actionDefinition, ActionFailedError } from "./registry.js";
import {
  type ActionError,
  ACTION_STATUSES,
  type ActionStatus,
  type ActionType,
  ACTION_TYPES,
  type AnyPayload,
  type Rendering,
  RenderingSchema,
} from "./types.js";

/**
 * The pending-action service: propose → list/get → approve/reject.
 *
 * approve() is THE governed write path: one transaction re-reads the row FOR
 * UPDATE, guards on status=pending, runs the registry's apply function, writes
 * any ledger rows with per-project serials allocated inside the transaction
 * (a FOR UPDATE lock on the project row serializes allocators; rejected
 * proposals never consume a number), and marks the row applied. Any failure
 * rolls the whole thing back and records status=failed with the error.
 */

const ACTION_ROW_SCHEMA = z.object({
  id: z.number(),
  project_id: z.number().nullable(),
  action_type: z.enum(ACTION_TYPES),
  payload: z.unknown(),
  rendering: RenderingSchema,
  status: z.enum(ACTION_STATUSES),
  idempotency_key: z.string().nullable(),
  proposed_by: z.string(),
  decided_by: z.string().nullable(),
  decided_at: z.date().nullable(),
  applied_at: z.date().nullable(),
  result: z.unknown(),
  apply_error: z.string().nullable(),
  created_at: z.date(),
});

export type ProposedActionRow = {
  id: number;
  projectId: number | null;
  actionType: ActionType;
  /** Re-validated against the registry schema before use — never trusted. */
  payload: unknown;
  rendering: Rendering;
  status: ActionStatus;
  idempotencyKey: string | null;
  proposedBy: string;
  decidedBy: string | null;
  decidedAt: Date | null;
  appliedAt: Date | null;
  result: unknown;
  applyError: string | null;
  createdAt: Date;
};

function mapRow(row: z.infer<typeof ACTION_ROW_SCHEMA>): ProposedActionRow {
  return {
    id: row.id,
    projectId: row.project_id,
    actionType: row.action_type,
    payload: row.payload,
    rendering: row.rendering,
    status: row.status,
    idempotencyKey: row.idempotency_key,
    proposedBy: row.proposed_by,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    appliedAt: row.applied_at,
    result: row.result,
    applyError: row.apply_error,
    createdAt: row.created_at,
  };
}

export function parseActionRow(value: unknown): ProposedActionRow | null {
  const parsed = ACTION_ROW_SCHEMA.safeParse(value);
  return parsed.success ? mapRow(parsed.data) : null;
}

export type ProposeInput = {
  actionType: ActionType;
  payload: unknown;
  idempotencyKey?: string;
  proposedBy?: string;
};

async function fetchRow(
  client: Pool | PoolClient,
  id: number
): Promise<ProposedActionRow | null> {
  const res = await client.query(
    "SELECT * FROM pending_actions WHERE id = $1",
    [id]
  );
  return parseActionRow(res.rows[0]);
}

export async function proposeAction(
  pool: Pool,
  input: ProposeInput
): Promise<Result<ProposedActionRow, ActionError>> {
  if (!ACTION_TYPES.includes(input.actionType)) {
    return new Err({
      type: "validation",
      message: `unknown action type: ${String(input.actionType)}`,
    });
  }
  const def = actionDefinition(input.actionType);
  const parsed = def.payloadSchema.safeParse(input.payload);
  if (!parsed.success) {
    return new Err({
      type: "validation",
      message: `invalid ${input.actionType} payload: ${fromError(parsed.error).toString()}`,
    });
  }
  const payload = parsed.data;

  if (input.idempotencyKey !== undefined) {
    const res = await pool.query(
      "SELECT * FROM pending_actions WHERE idempotency_key = $1",
      [input.idempotencyKey]
    );
    const existing = parseActionRow(res.rows[0]);
    if (existing !== null) {
      return new Ok(existing);
    }
  }

  let rendering: Rendering;
  try {
    rendering = await def.render(pool, payload);
  } catch (err) {
    if (err instanceof ActionFailedError) {
      return new Err({ type: err.errorType, message: err.message });
    }
    return new Err({
      type: "storage",
      message: `rendering failed: ${normalizeError(err).message}`,
    });
  }

  try {
    const res = await pool.query<{ id: number }>(
      `INSERT INTO pending_actions
         (project_id, action_type, payload, rendering, idempotency_key, proposed_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        projectIdFor(payload),
        input.actionType,
        JSON.stringify(payload),
        JSON.stringify(rendering),
        input.idempotencyKey ?? null,
        input.proposedBy ?? "agent",
      ]
    );
    const id = res.rows[0]?.id;
    if (id === undefined) {
      return new Err({
        type: "storage",
        message: "pending_actions insert returned no row",
      });
    }
    const row = await fetchRow(pool, id);
    if (row === null) {
      return new Err({ type: "storage", message: "inserted action not found" });
    }
    return new Ok(row);
  } catch (err) {
    return new Err({
      type: "storage",
      message: `propose failed: ${normalizeError(err).message}`,
    });
  }
}

function projectIdFor(payload: AnyPayload): number | null {
  // Only the project-scoped payload types carry projectId; `in` narrowing
  // picks them out of the union without any cast.
  return "projectId" in payload ? payload.projectId : null;
}

function maDocumentIdOf(
  actionType: ActionType,
  payload: unknown
): number | null {
  if (actionType === "apply_field_changes") {
    const parsed = z
      .object({ maDocumentId: z.number().optional() })
      .safeParse(payload);
    return parsed.success ? (parsed.data.maDocumentId ?? null) : null;
  }
  return null;
}

export type ApplySummary = {
  action: ProposedActionRow;
  changeCount: number;
};

export async function approveAction(
  pool: Pool,
  id: number,
  decidedBy: string
): Promise<Result<ApplySummary, ActionError>> {
  const client = await pool.connect();
  let inTransaction = false;
  let decided = false;
  try {
    await client.query("BEGIN");
    inTransaction = true;

    const res = await client.query(
      "SELECT * FROM pending_actions WHERE id = $1 FOR UPDATE",
      [id]
    );
    const row = parseActionRow(res.rows[0]);
    if (row === null) {
      await client.query("COMMIT");
      inTransaction = false;
      return new Err({ type: "not_found", message: `action ${id} not found` });
    }
    if (row.status !== "pending") {
      await client.query("COMMIT");
      inTransaction = false;
      return new Err({
        type: "conflict",
        message: `action ${id} is ${row.status}, only pending actions can be approved`,
      });
    }

    const def = actionDefinition(row.actionType);
    const payloadParsed = def.payloadSchema.safeParse(row.payload);
    if (!payloadParsed.success) {
      throw new ActionFailedError(
        "apply_failed",
        `stored payload no longer validates: ${
          payloadParsed.error.issues[0]?.message ?? "rejected"
        }`
      );
    }

    const outcome = await def.apply({ tx: client }, payloadParsed.data);
    const changeRows = outcome.changes ?? [];

    // Per-project serial allocation happens INSIDE this transaction: lock the
    // project row so concurrent approvals serialize, then continue the
    // counter. Rejected proposals never reach this code, so they never
    // consume a number.
    if (changeRows.length > 0) {
      const projectId = row.projectId;
      if (projectId === null) {
        throw new ActionFailedError(
          "apply_failed",
          "change-emitting action has no project context"
        );
      }
      const lock = await client.query(
        "SELECT id FROM projects WHERE id = $1 FOR UPDATE",
        [projectId]
      );
      if (lock.rows[0] === undefined) {
        throw new ActionFailedError(
          "apply_failed",
          `project ${projectId} not found`
        );
      }
      const maxSr = await client.query<{ max: string | null }>(
        "SELECT MAX(sr_no) AS max FROM changes WHERE project_id = $1",
        [projectId]
      );
      const serialBase = Number(maxSr.rows[0]?.max ?? "0");
      for (const [index, change] of changeRows.entries()) {
        await client.query(
          `INSERT INTO changes
             (project_id, sr_no, pending_action_id, ma_document_id, lot_id,
              field, old_value, new_value, quote)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            projectId,
            serialBase + index + 1,
            row.id,
            maDocumentIdOf(row.actionType, row.payload),
            change.lotId ?? null,
            change.field,
            JSON.stringify(change.oldValue ?? null),
            JSON.stringify(change.newValue),
            change.quote ?? null,
          ]
        );
      }
    }

    const updated = await client.query(
      `UPDATE pending_actions
       SET status = 'applied', decided_by = $2, decided_at = now(),
           applied_at = now(), result = $3, updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id, decidedBy, JSON.stringify(outcome.result ?? null)]
    );
    const updatedRow = parseActionRow(updated.rows[0]);
    if (updatedRow === null) {
      throw new ActionFailedError(
        "storage",
        "apply update returned an unreadable row"
      );
    }
    await client.query("COMMIT");
    inTransaction = false;
    decided = true;
    return new Ok({
      action: updatedRow,
      changeCount: changeRows.length,
    });
  } catch (err) {
    if (inTransaction) {
      await client.query("ROLLBACK");
      inTransaction = false;
    }
    if (!(err instanceof ActionFailedError)) {
      return new Err({
        type: "storage",
        message: `approve failed: ${normalizeError(err).message}`,
      });
    }
    // Record the failure outside the rolled-back transaction; the row stays
    // untouched (still pending) if this write fails too.
    try {
      await pool.query(
        `UPDATE pending_actions
         SET status = 'failed', apply_error = $2, updated_at = now()
         WHERE id = $1 AND status = 'pending'`,
        [id, err.message]
      );
    } catch {
      // fall through — the returned error still carries the cause
    }
    return new Err({ type: err.errorType, message: err.message });
  } finally {
    if (inTransaction && !decided) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // transaction already closed — nothing to unwind
      }
    }
    client.release();
  }
}

export async function rejectAction(
  pool: Pool,
  id: number,
  decidedBy: string
): Promise<Result<ProposedActionRow, ActionError>> {
  const client = await pool.connect();
  let inTransaction = false;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    const res = await client.query(
      "SELECT * FROM pending_actions WHERE id = $1 FOR UPDATE",
      [id]
    );
    const row = parseActionRow(res.rows[0]);
    if (row === null) {
      await client.query("COMMIT");
      inTransaction = false;
      return new Err({ type: "not_found", message: `action ${id} not found` });
    }
    if (row.status !== "pending") {
      await client.query("COMMIT");
      inTransaction = false;
      return new Err({
        type: "conflict",
        message: `action ${id} is ${row.status}, only pending actions can be rejected`,
      });
    }
    const updated = await client.query(
      `UPDATE pending_actions
       SET status = 'rejected', decided_by = $2, decided_at = now(), updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, decidedBy]
    );
    const updatedRow = parseActionRow(updated.rows[0]);
    if (updatedRow === null) {
      throw new ActionFailedError(
        "storage",
        "reject update returned an unreadable row"
      );
    }
    await client.query("COMMIT");
    inTransaction = false;
    return new Ok(updatedRow);
  } catch (err) {
    if (inTransaction) {
      await client.query("ROLLBACK");
      inTransaction = false;
    }
    return new Err({
      type: "storage",
      message: `reject failed: ${normalizeError(err).message}`,
    });
  } finally {
    client.release();
  }
}

/** Corrects a PENDING action's payload before approval (the operator edits
 * an extracted value): re-validates through the registry schema, re-renders
 * the briefing, and rewrites payload + rendering. Decided rows are
 * untouchable. */
export async function revisePendingAction(
  pool: Pool,
  id: number,
  payload: unknown
): Promise<Result<ProposedActionRow, ActionError>> {
  const client = await pool.connect();
  let inTransaction = false;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    const res = await client.query(
      "SELECT * FROM pending_actions WHERE id = $1 FOR UPDATE",
      [id]
    );
    const row = parseActionRow(res.rows[0]);
    if (row === null) {
      await client.query("COMMIT");
      inTransaction = false;
      return new Err({ type: "not_found", message: `action ${id} not found` });
    }
    if (row.status !== "pending") {
      await client.query("COMMIT");
      inTransaction = false;
      return new Err({
        type: "conflict",
        message: `action ${id} is ${row.status}, only pending actions can be edited`,
      });
    }
    const def = actionDefinition(row.actionType);
    const parsed = def.payloadSchema.safeParse(payload);
    if (!parsed.success) {
      await client.query("COMMIT");
      inTransaction = false;
      return new Err({
        type: "validation",
        message: `edited payload invalid: ${fromError(parsed.error).toString()}`,
      });
    }
    const rendering = await def.render(pool, parsed.data);
    const updated = await client.query(
      `UPDATE pending_actions
       SET payload = $2, rendering = $3, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, JSON.stringify(parsed.data), JSON.stringify(rendering)]
    );
    const updatedRow = parseActionRow(updated.rows[0]);
    if (updatedRow === null) {
      throw new ActionFailedError(
        "storage",
        "payload update returned an unreadable row"
      );
    }
    await client.query("COMMIT");
    inTransaction = false;
    return new Ok(updatedRow);
  } catch (err) {
    if (inTransaction) {
      await client.query("ROLLBACK");
      inTransaction = false;
    }
    if (err instanceof ActionFailedError) {
      return new Err({ type: err.errorType, message: err.message });
    }
    return new Err({
      type: "storage",
      message: `edit failed: ${normalizeError(err).message}`,
    });
  } finally {
    client.release();
  }
}

export type ListActionsFilter = {
  status?: ActionStatus;
  projectId?: number;
};

export async function listActions(
  pool: Pool,
  filter: ListActionsFilter = {}
): Promise<ProposedActionRow[]> {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filter.status !== undefined) {
    params.push(filter.status);
    clauses.push(`status = $${params.length}`);
  }
  if (filter.projectId !== undefined) {
    params.push(filter.projectId);
    clauses.push(`project_id = $${params.length}`);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const res = await pool.query(
    `SELECT * FROM pending_actions ${where} ORDER BY id DESC LIMIT 200`,
    params
  );
  return res.rows
    .map((row) => parseActionRow(row))
    .filter((row) => row !== null);
}

export async function getAction(
  pool: Pool,
  id: number
): Promise<ProposedActionRow | null> {
  return fetchRow(pool, id);
}
