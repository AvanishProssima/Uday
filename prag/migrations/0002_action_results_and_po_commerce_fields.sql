-- Applied actions record their output ({projectId}, {lotId}, {masterRowId})
-- so later proposals can chain on them (a create_project referencing a
-- create_master_value action must find it applied).
ALTER TABLE pending_actions ADD COLUMN result JSONB;

-- PO commerce fields the MAs amend (spec #341: "GST Rate, HSN Code etc.").
-- gst_rate is percent (5, 12, 18, 28...); total_value_paise already exists.
ALTER TABLE projects ADD COLUMN gst_rate NUMERIC;
ALTER TABLE projects ADD COLUMN hsn_code TEXT;

-- Extraction provenance: the source quote travels with the ledger row, not
-- just the approval-gate rendering.
ALTER TABLE changes ADD COLUMN quote TEXT;
