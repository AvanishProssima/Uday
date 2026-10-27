import { z } from "zod";

/**
 * Typed pending-action contracts: one zod payload schema per action type, the
 * rendering shape shown at the approval gate, and the service error shape.
 *
 * Payloads carry ONLY what the agent extracted / the user supplied — never
 * resolved database state. Old values for change rendering are read from the
 * database at propose time, and re-read at apply time so the `changes` ledger
 * records the true previous state.
 */

export const ACTION_TYPES = [
  "create_project",
  "create_lot",
  "update_lot",
  "create_master_value",
  "apply_field_changes",
  "create_department",
  "add_document_type",
  "manual_entry",
] as const;

export type ActionType = (typeof ACTION_TYPES)[number];

export const ACTION_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "applied",
  "failed",
] as const;

export type ActionStatus = (typeof ACTION_STATUSES)[number];

export const MASTER_KINDS = [
  "consignee",
  "inspection_agency",
  "machine_category",
  "document_type",
  "department",
] as const;

export type MasterKind = (typeof MASTER_KINDS)[number];

export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const IsoDateSchema = z
  .string()
  .regex(ISO_DATE_REGEX, "expected an ISO date (YYYY-MM-DD)");

const PositiveIntSchema = z.number().int().positive();

/** A party field either references an existing master row or a pending
 * create_master_value action that must be applied before this action runs. */
export const PartyRefSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("existing"), masterRowId: PositiveIntSchema }),
  z.object({
    mode: z.literal("new"),
    pendingActionId: PositiveIntSchema,
  }),
]);
export type PartyRef = z.infer<typeof PartyRefSchema>;

export const LotStatuses = [
  "planned",
  "in_production",
  "ready",
  "dispatched",
  "supplied",
  "cancelled",
] as const;
export const LotStatusSchema = z.enum(LotStatuses);

/** Project fields MAs (and manual entry) may amend — the executor whitelist. */
export const PROJECT_FIELD_NAMES = [
  "name",
  "poEndDate",
  "startDate",
  "totalValuePaise",
  "description",
  "gstRate",
  "hsnCode",
] as const;
export type ProjectFieldName = (typeof PROJECT_FIELD_NAMES)[number];

export const PROJECT_FIELD_SCHEMAS = {
  name: z.string().min(1),
  poEndDate: IsoDateSchema.nullable(),
  startDate: IsoDateSchema,
  totalValuePaise: z.number().int().nonnegative().nullable(),
  description: z.string().nullable(),
  gstRate: z.number().nonnegative().nullable(),
  hsnCode: z.string().nullable(),
} as const;

export const CreateProjectPayloadSchema = z.object({
  name: z.string().min(1),
  poNumber: z.string().min(1),
  consignee: PartyRefSchema,
  inspectionAgency: PartyRefSchema,
  machineCategory: PartyRefSchema,
  rmpuType: z.union([z.literal(1), z.literal(2)]),
  startDate: IsoDateSchema,
  poEndDate: IsoDateSchema.optional(),
  totalValuePaise: z.number().int().nonnegative().optional(),
  gstRate: z.number().nonnegative().optional(),
  hsnCode: z.string().optional(),
  description: z.string().optional(),
  initialLots: z
    .array(
      z.object({
        quantityRmpu: PositiveIntSchema,
        startDate: IsoDateSchema.optional(),
        endDate: IsoDateSchema.optional(),
      })
    )
    .max(20)
    .default([]),
});
export type CreateProjectPayload = z.infer<typeof CreateProjectPayloadSchema>;

export const CreateLotPayloadSchema = z.object({
  projectId: PositiveIntSchema,
  seq: PositiveIntSchema,
  quantityRmpu: PositiveIntSchema,
  startDate: IsoDateSchema.optional(),
  endDate: IsoDateSchema.optional(),
});
export type CreateLotPayload = z.infer<typeof CreateLotPayloadSchema>;

export const UpdateLotPayloadSchema = z
  .object({
    projectId: PositiveIntSchema,
    lotId: PositiveIntSchema,
    quantityRmpu: PositiveIntSchema.optional(),
    startDate: IsoDateSchema.nullable().optional(),
    endDate: IsoDateSchema.nullable().optional(),
    status: LotStatusSchema.optional(),
  })
  .refine(
    (payload) =>
      payload.quantityRmpu !== undefined ||
      payload.startDate !== undefined ||
      payload.endDate !== undefined ||
      payload.status !== undefined,
    "at least one of quantityRmpu, startDate, endDate, status is required"
  );
export type UpdateLotPayload = z.infer<typeof UpdateLotPayloadSchema>;

export const CreateMasterValuePayloadSchema = z
  .object({
    kind: z.enum(MASTER_KINDS),
    name: z.string().min(1),
    code: z.string().optional(),
    description: z.string().optional(),
    email: z.string().email().optional(),
  })
  .refine(
    (payload) => payload.kind !== "department" || payload.email !== undefined,
    "a department requires its email"
  );
export type CreateMasterValuePayload = z.infer<
  typeof CreateMasterValuePayloadSchema
>;

export const CreateDepartmentPayloadSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
});
export type CreateDepartmentPayload = z.infer<
  typeof CreateDepartmentPayloadSchema
>;

export const ApplyFieldChangesPayloadSchema = z.object({
  projectId: PositiveIntSchema,
  maDocumentId: PositiveIntSchema.optional(),
  changes: z
    .array(
      z.object({
        field: z.enum(PROJECT_FIELD_NAMES),
        newValue: z.union([z.string(), z.number(), z.null()]),
        // Every MA-sourced change must carry its source quote (spec #341:
        // every extracted value is grounded).
        quote: z.string().min(1),
      })
    )
    .min(1)
    .max(50),
});
export type ApplyFieldChangesPayload = z.infer<
  typeof ApplyFieldChangesPayloadSchema
>;

export const AddDocumentTypePayloadSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
});
export type AddDocumentTypePayload = z.infer<
  typeof AddDocumentTypePayloadSchema
>;

export const ManualEntryPayloadSchema = z.object({
  projectId: PositiveIntSchema,
  field: z.enum(PROJECT_FIELD_NAMES),
  newValue: z.union([z.string(), z.number(), z.null()]),
});
export type ManualEntryPayload = z.infer<typeof ManualEntryPayloadSchema>;

export type AnyPayload =
  | CreateProjectPayload
  | CreateLotPayload
  | UpdateLotPayload
  | CreateMasterValuePayload
  | CreateDepartmentPayload
  | ApplyFieldChangesPayload
  | AddDocumentTypePayload
  | ManualEntryPayload;

/** The briefing structure shown at the approval gate. */
export type RenderingItem = {
  label: string;
  oldValue?: string;
  newValue: string;
  quote?: string;
};

export const RenderingSchema = z.object({
  title: z.string(),
  items: z.array(
    z.object({
      label: z.string(),
      oldValue: z.string().optional(),
      newValue: z.string(),
      quote: z.string().optional(),
    })
  ),
});

export type Rendering = z.infer<typeof RenderingSchema>;

/** A change row the executor writes to the ledger with an allocated serial. */
export type PendingChangeRow = {
  field: string;
  oldValue: unknown;
  newValue: unknown;
  lotId?: number;
  quote?: string;
};

export type ActionApplyContext = {
  tx: import("pg").PoolClient;
};

export type ActionResultPayload = {
  projectId?: number;
  lotId?: number;
  masterRowId?: number;
};

export type ActionErrorType =
  | "validation"
  | "not_found"
  | "conflict"
  | "apply_failed"
  | "storage";

export type ActionError = {
  type: ActionErrorType;
  message: string;
};
