import { LotStatuses } from "../actions/types.js";

/**
 * Editable-form plumbing for the approval queue: per-action-type field specs
 * and the form→payload merge. Numbers keep their payload type (the old
 * value's typeof drives coercion), nullable dates map empty → null, optional
 * texts map empty → removed.
 */

export type EditKind = "text" | "number" | "date" | "nullable-date" | "select";

export type EditEntry = {
  /** Dotted path into the payload, e.g. `name` or `changes.0.newValue`. */
  name: string;
  label: string;
  value: string;
  kind: EditKind;
  options?: readonly string[];
};

const PROJECT_FIELD_LABELS: Record<string, string> = {
  name: "Project name",
  poEndDate: "PO end date",
  startDate: "Start date",
  totalValuePaise: "Total value (paise)",
  description: "Description",
  gstRate: "GST rate",
  hsnCode: "HSN code",
};

function entry(
  name: string,
  label: string,
  value: unknown,
  kind: EditKind,
  options?: readonly string[]
): EditEntry {
  return {
    name,
    label,
    value: value === undefined || value === null ? "" : String(value),
    kind,
    options,
  };
}

export function editableEntries(
  actionType: string,
  payload: Record<string, unknown>
): EditEntry[] {
  switch (actionType) {
    case "create_project": {
      const entries = [
        entry(
          "name",
          PROJECT_FIELD_LABELS["name"] ?? "Name",
          payload["name"],
          "text"
        ),
        entry("poNumber", "PO/LoA No.", payload["poNumber"], "text"),
        entry("startDate", "Start date", payload["startDate"], "date"),
        entry(
          "poEndDate",
          "PO end date",
          payload["poEndDate"],
          "nullable-date"
        ),
        entry(
          "totalValuePaise",
          PROJECT_FIELD_LABELS["totalValuePaise"] ?? "Total value",
          payload["totalValuePaise"],
          "number"
        ),
        entry("gstRate", "GST rate", payload["gstRate"], "number"),
        entry("hsnCode", "HSN code", payload["hsnCode"], "text"),
        entry("description", "Description", payload["description"], "text"),
      ];
      return entries;
    }
    case "create_lot":
      return [
        entry("seq", "Lot seq", payload["seq"], "number"),
        entry(
          "quantityRmpu",
          "Quantity (RMPUs)",
          payload["quantityRmpu"],
          "number"
        ),
        entry("startDate", "Start date", payload["startDate"], "date"),
        entry("endDate", "End date", payload["endDate"], "nullable-date"),
      ];
    case "update_lot":
      return [
        entry(
          "quantityRmpu",
          "Quantity (RMPUs)",
          payload["quantityRmpu"],
          "number"
        ),
        entry("startDate", "Start date", payload["startDate"], "nullable-date"),
        entry("endDate", "End date", payload["endDate"], "nullable-date"),
        entry("status", "Status", payload["status"], "select", LotStatuses),
      ];
    case "create_master_value":
      return [
        entry("name", "Name", payload["name"], "text"),
        entry("code", "Code", payload["code"], "text"),
        entry("email", "Email", payload["email"], "text"),
        entry("description", "Description", payload["description"], "text"),
      ];
    case "create_department":
      return [
        entry("name", "Department", payload["name"], "text"),
        entry("email", "Email", payload["email"], "text"),
      ];
    case "add_document_type":
      return [
        entry("name", "Document type", payload["name"], "text"),
        entry("description", "Description", payload["description"], "text"),
      ];
    case "manual_entry":
      return [
        entry(
          "newValue",
          PROJECT_FIELD_LABELS[String(payload["field"])] ?? "Value",
          payload["newValue"],
          valueKindForField(String(payload["field"]))
        ),
      ];
    case "apply_field_changes": {
      const changes = payload["changes"];
      if (!Array.isArray(changes)) {
        return [];
      }
      return changes.flatMap((change, index) => {
        const changeRecord = isRecord(change) ? change : {};
        const field = String(changeRecord["field"] ?? "");
        return [
          entry(
            `changes.${String(index)}.newValue`,
            `${PROJECT_FIELD_LABELS[field] ?? field} (change ${String(index + 1)})`,
            changeRecord["newValue"],
            valueKindForField(field)
          ),
        ];
      });
    }
    default:
      return [];
  }
}

function valueKindForField(field: string): EditKind {
  switch (field) {
    case "totalValuePaise":
    case "gstRate":
      return "number";
    case "poEndDate":
    case "startDate":
      return "nullable-date";
    default:
      return "text";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Merges submitted form values back into the payload: numbers coerce by the
 * old value's type, empty nullable-dates become null, empty texts are
 * removed. Registry schema validation happens downstream. */
export function mergeFormUpdates(
  payload: Record<string, unknown>,
  entries: EditEntry[],
  form: Record<string, string>
): Record<string, unknown> {
  const merged: Record<string, unknown> = structuredClone(payload);
  for (const spec of entries) {
    const raw = form[spec.name];
    if (raw === undefined) {
      continue;
    }
    const value = coerceValue(raw, spec);
    const changeMatch = /^changes\.(\d+)\.newValue$/.exec(spec.name);
    if (changeMatch !== null) {
      const index = Number(changeMatch[1]);
      const changes = merged["changes"];
      if (Array.isArray(changes)) {
        const item = changes[index];
        if (isRecord(item)) {
          if (value === undefined) {
            delete item["newValue"];
          } else {
            item["newValue"] = value;
          }
        }
      }
      continue;
    }
    if (value === undefined) {
      delete merged[spec.name];
    } else {
      merged[spec.name] = value;
    }
  }
  return merged;
}

function coerceValue(raw: string, spec: EditEntry): unknown {
  if (spec.kind === "number") {
    return raw === "" ? null : Number(raw);
  }
  if (spec.kind === "nullable-date") {
    return raw === "" ? null : raw;
  }
  if (raw === "") {
    return undefined;
  }
  return raw;
}
