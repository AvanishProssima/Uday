import type { Pool } from "pg";
import { z } from "zod";

import { isUniqueViolation } from "../actions/registry.js";
import { normalizeError } from "../shared/errors.js";
import { Ok, Err, type Result } from "../shared/result.js";

/**
 * Per-lot document requirements (ticket #351): the checklist of documents
 * each lot must collect, with a guarded sourcing state machine
 * requested → sourced → attached (forward-only). Email-sourced requirements
 * must name the department (DB CHECK + service guard).
 */

export const REQUIREMENT_SOURCES = ["upload", "email"] as const;
export type RequirementSource = (typeof REQUIREMENT_SOURCES)[number];

export const REQUIREMENT_STATUSES = [
  "requested",
  "sourced",
  "attached",
] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];

/** Forward-only transitions; every status is reachable, nothing regresses. */
const ALLOWED_TRANSITIONS: Record<RequirementStatus, RequirementStatus[]> = {
  requested: ["sourced", "attached"],
  sourced: ["attached"],
  attached: [],
};

const REQUIREMENT_ROW_SCHEMA = z.object({
  id: z.number(),
  lot_id: z.number(),
  document_type_id: z.number(),
  source: z.enum(REQUIREMENT_SOURCES),
  department_id: z.number().nullable(),
  status: z.enum(REQUIREMENT_STATUSES),
  document_id: z.number().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});

export type RequirementRow = {
  id: number;
  lotId: number;
  documentTypeId: number;
  source: RequirementSource;
  departmentId: number | null;
  status: RequirementStatus;
  documentId: number | null;
  createdAt: Date;
  updatedAt: Date;
};

function parseRow(value: unknown): RequirementRow | null {
  const parsed = REQUIREMENT_ROW_SCHEMA.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  const row = parsed.data;
  return {
    id: row.id,
    lotId: row.lot_id,
    documentTypeId: row.document_type_id,
    source: row.source,
    departmentId: row.department_id,
    status: row.status,
    documentId: row.document_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export type RequirementErrorType =
  | "validation"
  | "not_found"
  | "conflict"
  | "storage";

export type RequirementError = {
  type: RequirementErrorType;
  message: string;
};

export const CreateRequirementInputSchema = z
  .object({
    lotId: z.number().int().positive(),
    documentTypeId: z.number().int().positive(),
    source: z.enum(REQUIREMENT_SOURCES),
    departmentId: z.number().int().positive().optional(),
  })
  .refine(
    (input) => input.source !== "email" || input.departmentId !== undefined,
    "an email-sourced requirement must name the department it comes from"
  );
export type CreateRequirementInput = z.infer<
  typeof CreateRequirementInputSchema
>;

async function fetchRow(
  pool: Pool,
  id: number
): Promise<RequirementRow | null> {
  const res = await pool.query(
    "SELECT * FROM lot_document_requirements WHERE id = $1",
    [id]
  );
  return parseRow(res.rows[0]);
}

export async function createRequirement(
  pool: Pool,
  input: CreateRequirementInput
): Promise<Result<RequirementRow, RequirementError>> {
  const lot = await pool.query("SELECT id FROM lots WHERE id = $1", [
    input.lotId,
  ]);
  if (lot.rows[0] === undefined) {
    return new Err({
      type: "not_found",
      message: `lot ${String(input.lotId)} not found`,
    });
  }
  const docType = await pool.query(
    "SELECT id FROM document_types WHERE id = $1",
    [input.documentTypeId]
  );
  if (docType.rows[0] === undefined) {
    return new Err({
      type: "not_found",
      message: `document type ${String(input.documentTypeId)} not found`,
    });
  }
  if (input.departmentId !== undefined) {
    const department = await pool.query(
      "SELECT id FROM departments WHERE id = $1",
      [input.departmentId]
    );
    if (department.rows[0] === undefined) {
      return new Err({
        type: "not_found",
        message: `department ${String(input.departmentId)} not found — propose-create it first`,
      });
    }
  }
  try {
    const res = await pool.query(
      `INSERT INTO lot_document_requirements
         (lot_id, document_type_id, source, department_id)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [
        input.lotId,
        input.documentTypeId,
        input.source,
        input.departmentId ?? null,
      ]
    );
    const row = parseRow(res.rows[0]);
    if (row === null) {
      return new Err({
        type: "storage",
        message: "requirement insert returned an unreadable row",
      });
    }
    return new Ok(row);
  } catch (err) {
    if (isUniqueViolation(err)) {
      return new Err({
        type: "conflict",
        message: "this document type is already required on this lot",
      });
    }
    return new Err({
      type: "storage",
      message: `requirement insert failed: ${normalizeError(err).message}`,
    });
  }
}

export const TransitionInputSchema = z.object({
  requirementId: z.number().int().positive(),
  toStatus: z.enum(REQUIREMENT_STATUSES),
  documentId: z.number().int().positive().optional(),
});

export type TransitionInput = z.infer<typeof TransitionInputSchema>;

export async function transitionRequirement(
  pool: Pool,
  input: TransitionInput
): Promise<Result<RequirementRow, RequirementError>> {
  const row = await fetchRow(pool, input.requirementId);
  if (row === null) {
    return new Err({
      type: "not_found",
      message: `requirement ${String(input.requirementId)} not found`,
    });
  }
  const allowed = ALLOWED_TRANSITIONS[row.status];
  if (!allowed.includes(input.toStatus)) {
    return new Err({
      type: "conflict",
      message: `requirement ${String(input.requirementId)} is ${row.status} — allowed next: ${allowed.length > 0 ? allowed.join(", ") : "none (terminal)"}`,
    });
  }
  if (input.documentId !== undefined) {
    const document = await pool.query(
      "SELECT id FROM documents WHERE id = $1",
      [input.documentId]
    );
    if (document.rows[0] === undefined) {
      return new Err({
        type: "not_found",
        message: `document ${String(input.documentId)} not found`,
      });
    }
  }
  const res = await pool.query(
    `UPDATE lot_document_requirements
     SET status = $2, document_id = COALESCE($3, document_id), updated_at = now()
     WHERE id = $1 RETURNING *`,
    [input.requirementId, input.toStatus, input.documentId ?? null]
  );
  const updated = parseRow(res.rows[0]);
  if (updated === null) {
    return new Err({
      type: "storage",
      message: "transition update returned an unreadable row",
    });
  }
  return new Ok(updated);
}

export async function listRequirementsForLot(
  pool: Pool,
  lotId: number
): Promise<RequirementRow[]> {
  return listRequirementsForLots(pool, [lotId]);
}

export async function listRequirementsForLots(
  pool: Pool,
  lotIds: number[]
): Promise<RequirementRow[]> {
  if (lotIds.length === 0) {
    return [];
  }
  const res = await pool.query(
    "SELECT * FROM lot_document_requirements WHERE lot_id = ANY($1) ORDER BY id",
    [lotIds]
  );
  return res.rows.map((row) => parseRow(row)).filter((row) => row !== null);
}

/** The seeded default checklist for a category (T10 migration). */
export async function defaultDocumentTypeIds(
  pool: Pool,
  machineCategoryId: number
): Promise<number[]> {
  const res = await pool.query<{ document_type_id: number }>(
    `SELECT document_type_id FROM category_default_documents
     WHERE machine_category_id = $1 ORDER BY document_type_id`,
    [machineCategoryId]
  );
  return res.rows.map((row) => row.document_type_id);
}
