import type { Pool, PoolClient } from "pg";
import type { z } from "zod";

import { assertNever } from "../shared/assert_never.js";

import { formatInrPaise, formatIsoDate, formatRmpuQuantity } from "./format.js";
import {
  type ActionErrorType,
  type ActionResultPayload,
  AddDocumentTypePayloadSchema,
  ApplyFieldChangesPayloadSchema,
  CreateDepartmentPayloadSchema,
  CreateLotPayloadSchema,
  CreateMasterValuePayloadSchema,
  CreateProjectPayloadSchema,
  type AnyPayload,
  ManualEntryPayloadSchema,
  type MasterKind,
  type PartyRef,
  type PendingChangeRow,
  PROJECT_FIELD_SCHEMAS,
  type ProjectFieldName,
  type Rendering,
  UpdateLotPayloadSchema,
  type ActionType,
} from "./types.js";

/**
 * The action registry: one definition per action type — zod payload schema,
 * approval-gate renderer, and the executor's apply function.
 *
 * apply() runs inside the executor's transaction and returns the action's
 * result payload plus any ledger rows (the service allocates serials). It
 * throws ActionFailedError on contract violations (missing dependency,
 * duplicate master value, unknown lot) — the service records status=failed
 * with the message and rolls the transaction back.
 */

export class ActionFailedError extends Error {
  constructor(
    public readonly errorType: ActionErrorType,
    message: string
  ) {
    super(message);
    this.name = "ActionFailedError";
  }
}

export type ApplyOutcome = {
  result?: ActionResultPayload;
  changes?: PendingChangeRow[];
};

export type ActionDefinition<P extends AnyPayload> = {
  payloadSchema: z.ZodType<P>;
  render(pool: Pool, payload: P): Promise<Rendering>;
  apply(ctx: { tx: PoolClient }, payload: P): Promise<ApplyOutcome>;
};

// ---------------------------------------------------------------------------
// Master data helpers (shared by several actions)
// ---------------------------------------------------------------------------

export const MASTER_KIND_META: Record<
  MasterKind,
  { table: string; label: string; insertSql: string }
> = {
  consignee: {
    table: "consignees",
    label: "Consignee",
    insertSql: "INSERT INTO consignees (name, code)",
  },
  inspection_agency: {
    table: "inspection_agencies",
    label: "Inspection agency",
    insertSql: "INSERT INTO inspection_agencies (name, code)",
  },
  machine_category: {
    table: "machine_categories",
    label: "Machine category",
    insertSql: "INSERT INTO machine_categories (name)",
  },
  document_type: {
    table: "document_types",
    label: "Document type",
    insertSql: "INSERT INTO document_types (name, description)",
  },
  department: {
    table: "departments",
    label: "Department",
    insertSql: "INSERT INTO departments (name, email)",
  },
};

export function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    // `in` narrowing exposes the property as unknown — no cast needed.
    err.code === "23505"
  );
}

async function insertMasterValue(
  tx: PoolClient,
  kind: MasterKind,
  values: { name: string; code?: string; description?: string; email?: string }
): Promise<number> {
  const meta = MASTER_KIND_META[kind];
  try {
    const res = await tx.query<{ id: number }>(
      `${meta.insertSql} VALUES ($1, $2) RETURNING id`,
      insertParams(kind, values)
    );
    const row = res.rows[0];
    if (row === undefined) {
      throw new ActionFailedError(
        "storage",
        `${meta.label} insert returned no row`
      );
    }
    return row.id;
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ActionFailedError(
        "apply_failed",
        `${meta.label} "${values.name}" already exists in master data`
      );
    }
    throw err;
  }
}

function insertParams(
  kind: MasterKind,
  values: { name: string; code?: string; description?: string; email?: string }
): unknown[] {
  switch (kind) {
    case "consignee":
    case "inspection_agency":
      return [values.name, values.code ?? null];
    case "machine_category":
      return [values.name];
    case "document_type":
      return [values.name, values.description ?? null];
    case "department":
      if (values.email === undefined) {
        throw new ActionFailedError(
          "validation",
          `department "${values.name}" is missing its email`
        );
      }
      return [values.name, values.email];
    default:
      return assertNever(kind);
  }
}

/** A PartyRef resolves to an existing master row id; mode "new" requires the
 * referenced create_master_value action to be applied already. */
async function resolveParty(
  tx: PoolClient,
  kind: MasterKind,
  ref: PartyRef,
  fieldLabel: string
): Promise<number> {
  if (ref.mode === "existing") {
    const meta = MASTER_KIND_META[kind];
    const res = await tx.query<{ id: number }>(
      `SELECT id FROM ${meta.table} WHERE id = $1`,
      [ref.masterRowId]
    );
    if (res.rows[0] === undefined) {
      throw new ActionFailedError(
        "apply_failed",
        `${fieldLabel}: master row ${ref.masterRowId} not found`
      );
    }
    return res.rows[0].id;
  }
  const res = await tx.query<{
    action_type: string;
    payload: { kind?: string } | null;
    status: string;
    result: { masterRowId?: number } | null;
  }>(
    "SELECT action_type, payload, status, result FROM pending_actions WHERE id = $1",
    [ref.pendingActionId]
  );
  const dep = res.rows[0];
  if (dep === undefined || dep.status !== "applied" || !dep.result) {
    throw new ActionFailedError(
      "apply_failed",
      `${fieldLabel}: master-value action ${ref.pendingActionId} is not applied yet — approve it first, one value at a time`
    );
  }
  if (dep.action_type !== "create_master_value" || dep.payload?.kind !== kind) {
    throw new ActionFailedError(
      "apply_failed",
      `${fieldLabel}: action ${ref.pendingActionId} is not an applied ${kind} master value`
    );
  }
  const masterRowId = dep.result.masterRowId;
  if (typeof masterRowId !== "number") {
    throw new ActionFailedError(
      "apply_failed",
      `${fieldLabel}: master-value action ${ref.pendingActionId} recorded no master row`
    );
  }
  return masterRowId;
}

// ---------------------------------------------------------------------------
// Project field plumbing (apply_field_changes + manual_entry)
// ---------------------------------------------------------------------------

type ProjectFieldMeta = {
  column: string;
  read: (row: Record<string, unknown>) => unknown;
  format: (value: unknown) => string;
};

// Reads take values straight from pg rows (dates are YYYY-MM-DD strings via
// the DATE type parser; NUMERIC stays a string and is converted explicitly).
const PROJECT_FIELD_META: Record<ProjectFieldName, ProjectFieldMeta> = {
  name: {
    column: "name",
    read: (row) => row["name"],
    format: (value) => String(value ?? "—"),
  },
  poEndDate: {
    column: "po_end_date",
    read: (row) => row["po_end_date"],
    format: (value) => formatIsoDate(typeof value === "string" ? value : null),
  },
  startDate: {
    column: "start_date",
    read: (row) => row["start_date"],
    format: (value) => formatIsoDate(typeof value === "string" ? value : null),
  },
  totalValuePaise: {
    column: "total_value_paise",
    read: (row) => row["total_value_paise"],
    format: (value) =>
      typeof value === "number" ? formatInrPaise(value) : "—",
  },
  description: {
    column: "description",
    read: (row) => row["description"],
    format: (value) => String(value ?? "—"),
  },
  gstRate: {
    column: "gst_rate",
    read: (row) =>
      row["gst_rate"] === null || row["gst_rate"] === undefined
        ? null
        : Number(row["gst_rate"]),
    format: (value) => (value === null ? "—" : `${String(value)}%`),
  },
  hsnCode: {
    column: "hsn_code",
    read: (row) => row["hsn_code"],
    format: (value) => String(value ?? "—"),
  },
};

function parseProjectFieldValue(
  field: ProjectFieldName,
  newValue: unknown
): unknown {
  const parsed = PROJECT_FIELD_SCHEMAS[field].safeParse(newValue);
  if (!parsed.success) {
    throw new ActionFailedError(
      "apply_failed",
      `invalid value for ${field}: ${parsed.error.issues[0]?.message ?? "rejected"}`
    );
  }
  return parsed.data;
}

function projectLabelFor(field: ProjectFieldName): string {
  switch (field) {
    case "name":
      return "Project name";
    case "poEndDate":
      return "PO end date";
    case "startDate":
      return "Start date";
    case "totalValuePaise":
      return "Total value";
    case "description":
      return "Description";
    case "gstRate":
      return "GST rate";
    case "hsnCode":
      return "HSN code";
    default:
      return assertNever(field);
  }
}

async function applyProjectFieldChanges(
  tx: PoolClient,
  projectId: number,
  changes: { field: ProjectFieldName; newValue: unknown; quote?: string }[]
): Promise<PendingChangeRow[]> {
  const current = await tx.query<Record<string, unknown>>(
    "SELECT * FROM projects WHERE id = $1",
    [projectId]
  );
  const row = current.rows[0];
  if (row === undefined) {
    throw new ActionFailedError(
      "apply_failed",
      `project ${projectId} not found`
    );
  }

  const changeRows: PendingChangeRow[] = [];
  const assignments: string[] = [];
  const params: unknown[] = [];
  for (const change of changes) {
    const meta = PROJECT_FIELD_META[change.field];
    const oldValue = meta.read(row);
    const newValue = parseProjectFieldValue(change.field, change.newValue);
    params.push(newValue);
    assignments.push(`${meta.column} = $${params.length}`);
    changeRows.push({
      field: change.field,
      oldValue,
      newValue,
      quote: change.quote,
    });
  }
  params.push(projectId);
  await tx.query(
    `UPDATE projects SET ${assignments.join(", ")}, updated_at = now()
     WHERE id = $${params.length}`,
    params
  );
  return changeRows;
}

async function projectFieldChangeRowsToRendering(
  pool: Pool,
  projectId: number,
  changes: { field: ProjectFieldName; newValue: unknown; quote?: string }[]
): Promise<Rendering> {
  const current = await pool.query<Record<string, unknown>>(
    "SELECT name, * FROM projects WHERE id = $1",
    [projectId]
  );
  const row = current.rows[0];
  if (row === undefined) {
    throw new ActionFailedError("not_found", `project ${projectId} not found`);
  }
  return {
    title: `Amend project ${String(row["name"])}`,
    items: changes.map((change) => {
      const meta = PROJECT_FIELD_META[change.field];
      return {
        label: projectLabelFor(change.field),
        oldValue: meta.format(meta.read(row)),
        newValue: meta.format(change.newValue),
        quote: change.quote,
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

const RMPUS_PER_SET: Record<1 | 2, number> = { 1: 2, 2: 1 };

function lotLine(lot: {
  quantityRmpu: number;
  startDate?: string;
  endDate?: string;
}): string {
  const dates =
    lot.startDate || lot.endDate
      ? ` (${formatIsoDate(lot.startDate ?? null)} → ${formatIsoDate(lot.endDate ?? null)})`
      : "";
  return `${formatRmpuQuantity(lot.quantityRmpu)}${dates}`;
}

const CREATE_PROJECT_DEF: ActionDefinition<
  z.infer<typeof CreateProjectPayloadSchema>
> = {
  payloadSchema: CreateProjectPayloadSchema,
  async render(pool, payload) {
    const masterName = async (
      kind: MasterKind,
      ref: PartyRef
    ): Promise<string> => {
      const meta = MASTER_KIND_META[kind];
      if (ref.mode === "existing") {
        const res = await pool.query<{ name: string }>(
          `SELECT name FROM ${meta.table} WHERE id = $1`,
          [ref.masterRowId]
        );
        return res.rows[0]?.name ?? `#${ref.masterRowId}`;
      }
      const res = await pool.query<{ name: string }>(
        "SELECT payload->>'name' AS name FROM pending_actions WHERE id = $1",
        [ref.pendingActionId]
      );
      return res.rows[0]?.name ?? "NEW";
    };

    const [consignee, agency, category] = await Promise.all([
      masterName("consignee", payload.consignee),
      masterName("inspection_agency", payload.inspectionAgency),
      masterName("machine_category", payload.machineCategory),
    ]);

    const items = [
      { label: "Project name", newValue: payload.name },
      { label: "PO/LoA No.", newValue: payload.poNumber },
      {
        label: "Consignee",
        newValue:
          payload.consignee.mode === "new"
            ? `NEW — create in master data: ${consignee}`
            : consignee,
      },
      {
        label: "Inspection agency",
        newValue:
          payload.inspectionAgency.mode === "new"
            ? `NEW — create in master data: ${agency}`
            : agency,
      },
      {
        label: "RMPU category",
        newValue: `${category} — Type ${payload.rmpuType} (${RMPUS_PER_SET[payload.rmpuType]} RMPUs per set)`,
      },
      {
        label: "Start date (entered by operator)",
        newValue: formatIsoDate(payload.startDate),
      },
      { label: "PO end date", newValue: formatIsoDate(payload.poEndDate) },
      {
        label: "Total value",
        newValue:
          payload.totalValuePaise === undefined
            ? "—"
            : formatInrPaise(payload.totalValuePaise),
      },
      {
        label: "GST rate",
        newValue: payload.gstRate === undefined ? "—" : `${payload.gstRate}%`,
      },
      { label: "HSN code", newValue: payload.hsnCode ?? "—" },
      { label: "Description", newValue: payload.description ?? "—" },
      ...payload.initialLots.map((lot, index) => ({
        label: `Lot ${index + 1}`,
        newValue: lotLine(lot),
      })),
    ];
    return { title: `Create project ${payload.name}`, items };
  },
  async apply({ tx }, payload) {
    const consigneeId = await resolveParty(
      tx,
      "consignee",
      payload.consignee,
      "Consignee"
    );
    const agencyId = await resolveParty(
      tx,
      "inspection_agency",
      payload.inspectionAgency,
      "Inspection agency"
    );
    const categoryId = await resolveParty(
      tx,
      "machine_category",
      payload.machineCategory,
      "Machine category"
    );

    let project;
    try {
      project = await tx.query<{ id: number }>(
        `INSERT INTO projects
           (name, po_number, consignee_id, inspection_agency_id,
            machine_category_id, rmpu_type, start_date, po_end_date,
            total_value_paise, gst_rate, hsn_code, description)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id`,
        [
          payload.name,
          payload.poNumber,
          consigneeId,
          agencyId,
          categoryId,
          payload.rmpuType,
          payload.startDate,
          payload.poEndDate ?? null,
          payload.totalValuePaise ?? null,
          payload.gstRate ?? null,
          payload.hsnCode ?? null,
          payload.description ?? null,
        ]
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ActionFailedError(
          "apply_failed",
          `a project with PO/LoA No. ${payload.poNumber} already exists`
        );
      }
      throw err;
    }
    const projectId = project.rows[0]?.id;
    if (projectId === undefined) {
      throw new ActionFailedError("storage", "project insert returned no row");
    }

    const lotIds: number[] = [];
    let seq = 1;
    for (const lot of payload.initialLots) {
      const inserted = await tx.query<{ id: number }>(
        `INSERT INTO lots (project_id, seq, quantity_rmpu, start_date, end_date)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [
          projectId,
          seq,
          lot.quantityRmpu,
          lot.startDate ?? null,
          lot.endDate ?? null,
        ]
      );
      const lotId = inserted.rows[0]?.id;
      if (lotId === undefined) {
        throw new ActionFailedError("storage", "lot insert returned no row");
      }
      lotIds.push(lotId);
      seq += 1;
    }
    // Initial PO state is not an amendment: no ledger rows, no serials.
    return { result: { projectId, lotIds }, changes: [] };
  },
};

const CREATE_LOT_DEF: ActionDefinition<z.infer<typeof CreateLotPayloadSchema>> =
  {
    payloadSchema: CreateLotPayloadSchema,
    async render(pool, payload) {
      const project = await pool.query<{ name: string }>(
        "SELECT name FROM projects WHERE id = $1",
        [payload.projectId]
      );
      const projectName = project.rows[0]?.name ?? `#${payload.projectId}`;
      return {
        title: `Create lot ${payload.seq} — ${projectName}`,
        items: [
          {
            label: "Quantity",
            newValue: formatRmpuQuantity(payload.quantityRmpu),
          },
          { label: "Start date", newValue: formatIsoDate(payload.startDate) },
          { label: "End date", newValue: formatIsoDate(payload.endDate) },
        ],
      };
    },
    async apply({ tx }, payload) {
      try {
        const inserted = await tx.query<{ id: number }>(
          `INSERT INTO lots (project_id, seq, quantity_rmpu, start_date, end_date)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [
            payload.projectId,
            payload.seq,
            payload.quantityRmpu,
            payload.startDate ?? null,
            payload.endDate ?? null,
          ]
        );
        const lotId = inserted.rows[0]?.id;
        if (lotId === undefined) {
          throw new ActionFailedError("storage", "lot insert returned no row");
        }
        return {
          result: { lotId },
          changes: [
            {
              field: "lotCreated",
              oldValue: null,
              newValue: {
                seq: payload.seq,
                quantityRmpu: payload.quantityRmpu,
                startDate: payload.startDate ?? null,
                endDate: payload.endDate ?? null,
              },
              lotId,
            },
          ],
        };
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ActionFailedError(
            "apply_failed",
            `lot ${payload.seq} already exists on project ${payload.projectId}`
          );
        }
        throw err;
      }
    },
  };

const UPDATE_LOT_DEF: ActionDefinition<z.infer<typeof UpdateLotPayloadSchema>> =
  {
    payloadSchema: UpdateLotPayloadSchema,
    async render(pool, payload) {
      const res = await pool.query<Record<string, unknown>>(
        `SELECT l.*, p.name AS project_name
       FROM lots l JOIN projects p ON p.id = l.project_id
       WHERE l.id = $1 AND l.project_id = $2`,
        [payload.lotId, payload.projectId]
      );
      const lot = res.rows[0];
      if (lot === undefined) {
        throw new ActionFailedError(
          "not_found",
          `lot ${payload.lotId} not found on project ${payload.projectId}`
        );
      }
      const items = [];
      if (payload.quantityRmpu !== undefined) {
        items.push({
          label: "Quantity",
          oldValue: formatRmpuQuantity(Number(lot["quantity_rmpu"])),
          newValue: formatRmpuQuantity(payload.quantityRmpu),
        });
      }
      if (payload.startDate !== undefined) {
        items.push({
          label: "Start date",
          oldValue: formatIsoDate(lot["start_date"] as string | null),
          newValue: formatIsoDate(payload.startDate),
        });
      }
      if (payload.endDate !== undefined) {
        items.push({
          label: "End date",
          oldValue: formatIsoDate(lot["end_date"] as string | null),
          newValue: formatIsoDate(payload.endDate),
        });
      }
      if (payload.status !== undefined) {
        items.push({
          label: "Status",
          oldValue: String(lot["status"]),
          newValue: payload.status,
        });
      }
      return {
        title: `Edit lot #${String(lot["seq"])} — ${String(lot["project_name"])}`,
        items,
      };
    },
    async apply({ tx }, payload) {
      const current = await tx.query<Record<string, unknown>>(
        "SELECT * FROM lots WHERE id = $1 AND project_id = $2",
        [payload.lotId, payload.projectId]
      );
      const lot = current.rows[0];
      if (lot === undefined) {
        throw new ActionFailedError(
          "apply_failed",
          `lot ${payload.lotId} not found on project ${payload.projectId}`
        );
      }

      const fieldEdits: {
        column: string;
        field: string;
        label: string;
        newValue: unknown;
        oldValue: unknown;
      }[] = [];
      if (payload.quantityRmpu !== undefined) {
        fieldEdits.push({
          column: "quantity_rmpu",
          field: "quantityRmpu",
          label: "Quantity",
          newValue: payload.quantityRmpu,
          oldValue: lot["quantity_rmpu"],
        });
      }
      if (payload.startDate !== undefined) {
        fieldEdits.push({
          column: "start_date",
          field: "startDate",
          label: "Start date",
          newValue: payload.startDate,
          oldValue: lot["start_date"],
        });
      }
      if (payload.endDate !== undefined) {
        fieldEdits.push({
          column: "end_date",
          field: "endDate",
          label: "End date",
          newValue: payload.endDate,
          oldValue: lot["end_date"],
        });
      }
      if (payload.status !== undefined) {
        fieldEdits.push({
          column: "status",
          field: "status",
          label: "Status",
          newValue: payload.status,
          oldValue: lot["status"],
        });
      }

      const params: unknown[] = [];
      const assignments = fieldEdits.map((edit) => {
        params.push(edit.newValue);
        return `${edit.column} = $${params.length}`;
      });
      params.push(payload.lotId);
      await tx.query(
        `UPDATE lots SET ${assignments.join(", ")}, updated_at = now()
       WHERE id = $${params.length}`,
        params
      );

      return {
        result: { lotId: payload.lotId },
        changes: fieldEdits.map((edit) => ({
          field: edit.field,
          oldValue: edit.oldValue,
          newValue: edit.newValue,
          lotId: payload.lotId,
        })),
      };
    },
  };

const CREATE_MASTER_VALUE_DEF: ActionDefinition<
  z.infer<typeof CreateMasterValuePayloadSchema>
> = {
  payloadSchema: CreateMasterValuePayloadSchema,
  async render(_pool, payload) {
    const meta = MASTER_KIND_META[payload.kind];
    const items = [{ label: meta.label, newValue: payload.name }];
    if (payload.code !== undefined) {
      items.push({ label: "Code", newValue: payload.code });
    }
    if (payload.description !== undefined) {
      items.push({ label: "Description", newValue: payload.description });
    }
    if (payload.kind === "department" && payload.email !== undefined) {
      items.push({
        label: "Email (for document fetching)",
        newValue: payload.email,
      });
    }
    return {
      title: `NEW in master data — ${meta.label} "${payload.name}"`,
      items,
    };
  },
  async apply({ tx }, payload) {
    const masterRowId = await insertMasterValue(tx, payload.kind, payload);
    return { result: { masterRowId }, changes: [] };
  },
};

const CREATE_DEPARTMENT_DEF: ActionDefinition<
  z.infer<typeof CreateDepartmentPayloadSchema>
> = {
  payloadSchema: CreateDepartmentPayloadSchema,
  async render(_pool, payload) {
    return {
      title: `NEW in master data — Department "${payload.name}"`,
      items: [
        { label: "Department", newValue: payload.name },
        { label: "Email (for document fetching)", newValue: payload.email },
      ],
    };
  },
  async apply({ tx }, payload) {
    const masterRowId = await insertMasterValue(tx, "department", payload);
    return { result: { masterRowId }, changes: [] };
  },
};

const APPLY_FIELD_CHANGES_DEF: ActionDefinition<
  z.infer<typeof ApplyFieldChangesPayloadSchema>
> = {
  payloadSchema: ApplyFieldChangesPayloadSchema,
  async render(pool, payload) {
    return projectFieldChangeRowsToRendering(
      pool,
      payload.projectId,
      payload.changes
    );
  },
  async apply({ tx }, payload) {
    const changeRows = await applyProjectFieldChanges(
      tx,
      payload.projectId,
      payload.changes
    );
    return { result: { projectId: payload.projectId }, changes: changeRows };
  },
};

const ADD_DOCUMENT_TYPE_DEF: ActionDefinition<
  z.infer<typeof AddDocumentTypePayloadSchema>
> = {
  payloadSchema: AddDocumentTypePayloadSchema,
  async render(_pool, payload) {
    return {
      title: `NEW in master data — Document type "${payload.name}"`,
      items: [
        { label: "Document type", newValue: payload.name },
        ...(payload.description !== undefined
          ? [{ label: "Description", newValue: payload.description }]
          : []),
      ],
    };
  },
  async apply({ tx }, payload) {
    const masterRowId = await insertMasterValue(tx, "document_type", {
      name: payload.name,
      description: payload.description,
    });
    return { result: { masterRowId }, changes: [] };
  },
};

const MANUAL_ENTRY_DEF: ActionDefinition<
  z.infer<typeof ManualEntryPayloadSchema>
> = {
  payloadSchema: ManualEntryPayloadSchema,
  async render(pool, payload) {
    return projectFieldChangeRowsToRendering(pool, payload.projectId, [
      {
        field: payload.field,
        newValue: payload.newValue,
        quote: "entered by operator",
      },
    ]);
  },
  async apply({ tx }, payload) {
    const changeRows = await applyProjectFieldChanges(tx, payload.projectId, [
      {
        field: payload.field,
        newValue: payload.newValue,
        quote: "entered by operator",
      },
    ]);
    return { result: { projectId: payload.projectId }, changes: changeRows };
  },
};

export type PayloadFor = {
  create_project: z.infer<typeof CreateProjectPayloadSchema>;
  create_lot: z.infer<typeof CreateLotPayloadSchema>;
  update_lot: z.infer<typeof UpdateLotPayloadSchema>;
  create_master_value: z.infer<typeof CreateMasterValuePayloadSchema>;
  create_department: z.infer<typeof CreateDepartmentPayloadSchema>;
  apply_field_changes: z.infer<typeof ApplyFieldChangesPayloadSchema>;
  add_document_type: z.infer<typeof AddDocumentTypePayloadSchema>;
  manual_entry: z.infer<typeof ManualEntryPayloadSchema>;
};

export const ACTION_REGISTRY: {
  [K in ActionType]: ActionDefinition<PayloadFor[K]>;
} = {
  create_project: CREATE_PROJECT_DEF,
  create_lot: CREATE_LOT_DEF,
  update_lot: UPDATE_LOT_DEF,
  create_master_value: CREATE_MASTER_VALUE_DEF,
  apply_field_changes: APPLY_FIELD_CHANGES_DEF,
  create_department: CREATE_DEPARTMENT_DEF,
  add_document_type: ADD_DOCUMENT_TYPE_DEF,
  manual_entry: MANUAL_ENTRY_DEF,
};

export function actionDefinition<K extends ActionType>(
  actionType: K
): ActionDefinition<PayloadFor[K]> {
  const def = ACTION_REGISTRY[actionType];
  if (def === undefined) {
    throw new ActionFailedError(
      "validation",
      `unknown action type: ${actionType}`
    );
  }
  return def;
}
