-- Prag RMPU initial domain schema (spec #341).
--
-- Governing invariant: the ONLY path that writes to the domain tables is the
-- Executor, and it writes only approved `pending_actions`. The `changes`
-- ledger carries the per-project amendment serials (unique(project_id, sr_no))
-- allocated at apply time.

-- ============================================================================
-- Master data
-- ============================================================================

CREATE TABLE consignees (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Case/whitespace-insensitive uniqueness: matching is exact on the normalized
-- name, so two rows that differ only by case can never coexist.
CREATE UNIQUE INDEX consignees_normalized_name_idx ON consignees (lower(btrim(name)));

CREATE TABLE inspection_agencies (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX inspection_agencies_normalized_name_idx
  ON inspection_agencies (lower(btrim(name)));

-- The three fixed RMPU categories (seeded below). A project's Type (1 = 2
-- RMPUs per set, 2 = 1 RMPU per set) is a project attribute, not a category
-- attribute — the same category can be supplied in either type.
CREATE TABLE machine_categories (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX machine_categories_normalized_name_idx
  ON machine_categories (lower(btrim(name)));

CREATE TABLE departments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX departments_normalized_name_idx
  ON departments (lower(btrim(name)));

CREATE TABLE document_types (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX document_types_normalized_name_idx
  ON document_types (lower(btrim(name)));

-- ============================================================================
-- Projects and lots
-- ============================================================================

CREATE TABLE projects (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  po_number TEXT NOT NULL,
  consignee_id BIGINT REFERENCES consignees (id),
  inspection_agency_id BIGINT REFERENCES inspection_agencies (id),
  machine_category_id BIGINT REFERENCES machine_categories (id),
  rmpu_type SMALLINT NOT NULL CHECK (rmpu_type IN (1, 2)),
  po_end_date DATE,
  -- GEN9: money in minor units (INR paise).
  total_value_paise BIGINT,
  description TEXT,
  -- The only field the user types at project creation; everything else is
  -- extracted and approved.
  start_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'on_hold', 'completed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX projects_po_number_idx ON projects (po_number);

CREATE TABLE lots (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES projects (id),
  seq INT NOT NULL CHECK (seq > 0),
  quantity_rmpu INT NOT NULL CHECK (quantity_rmpu > 0),
  start_date DATE,
  end_date DATE,
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'in_production', 'ready', 'dispatched', 'supplied', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, seq)
);

-- ============================================================================
-- Document intake
-- ============================================================================

CREATE TABLE documents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- NB: no 'template' kind — template files live in the templates table.
  doc_kind TEXT NOT NULL
    CHECK (doc_kind IN ('po', 'ma', 'collected', 'other')),
  -- PO/LoA reference this document belongs to (routing key for MAs).
  -- Written by the intake node from the classified PO number; matchers must
  -- normalize case/whitespace before comparing with projects.po_number.
  po_number TEXT,
  ma_number TEXT,
  sha256 CHAR(64) NOT NULL,
  storage_key TEXT NOT NULL,
  original_filename TEXT,
  mime_type TEXT,
  page_count INT,
  extracted_text TEXT,
  needs_ocr BOOLEAN NOT NULL DEFAULT false,
  source TEXT NOT NULL DEFAULT 'upload' CHECK (source IN ('upload', 'email')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Set by code on post-insert mutation (extraction fills text/page counts).
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (sha256)
);

CREATE INDEX documents_po_number_idx ON documents (po_number);

-- ============================================================================
-- The approval pipeline
-- ============================================================================

CREATE TABLE pending_actions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Nullable: create_project proposals exist before the project row does.
  project_id BIGINT REFERENCES projects (id),
  action_type TEXT NOT NULL
    CHECK (action_type IN (
      'create_project',
      'create_lot',
      'update_lot',
      'create_master_value',
      'apply_field_changes',
      'create_department',
      'add_document_type',
      'manual_entry',
      'fill_template'
    )),
  payload JSONB NOT NULL,
  -- Human-readable briefing structure shown at the approval gate
  -- ({ title, items: [{ label, oldValue, newValue, quote }] }).
  rendering JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'applied', 'failed')),
  idempotency_key TEXT UNIQUE,
  proposed_by TEXT NOT NULL DEFAULT 'agent',
  decided_by TEXT,
  decided_at TIMESTAMPTZ,
  applied_at TIMESTAMPTZ,
  apply_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX pending_actions_pending_idx
  ON pending_actions (project_id) WHERE status = 'pending';

-- The cumulative amendment ledger. Serials are allocated at apply time from a
-- per-project counter inside the apply transaction (FOR UPDATE on the project
-- row), so rejected proposals never consume a number.
CREATE TABLE changes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES projects (id),
  sr_no INT NOT NULL CHECK (sr_no > 0),
  pending_action_id BIGINT NOT NULL REFERENCES pending_actions (id),
  ma_document_id BIGINT REFERENCES documents (id),
  -- Set when the change targets a lot (re-plans, quantity/date edits), so
  -- per-lot amendment history is queryable alongside project-level changes.
  lot_id BIGINT REFERENCES lots (id),
  field TEXT NOT NULL,
  old_value JSONB,
  new_value JSONB NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, sr_no)
);

-- ============================================================================
-- Document requirements and sourcing
-- ============================================================================

CREATE TABLE lot_document_requirements (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lot_id BIGINT NOT NULL REFERENCES lots (id),
  document_type_id BIGINT NOT NULL REFERENCES document_types (id),
  source TEXT NOT NULL CHECK (source IN ('upload', 'email')),
  department_id BIGINT REFERENCES departments (id),
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'sourced', 'attached')),
  document_id BIGINT REFERENCES documents (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (lot_id, document_type_id),
  -- An email-sourced requirement must name the department it comes from.
  CONSTRAINT lot_document_requirements_email_needs_department
    CHECK (source <> 'email' OR department_id IS NOT NULL)
);

-- System-suggested checklist per machine category (T10 seeds/adds these).
CREATE TABLE category_default_documents (
  machine_category_id BIGINT NOT NULL REFERENCES machine_categories (id),
  document_type_id BIGINT NOT NULL REFERENCES document_types (id),
  PRIMARY KEY (machine_category_id, document_type_id)
);

-- ============================================================================
-- Templates (docx autofill)
-- ============================================================================

CREATE TABLE templates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_type_id BIGINT NOT NULL REFERENCES document_types (id),
  storage_key TEXT NOT NULL,
  sha256 CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (document_type_id, sha256)
);

CREATE TABLE template_placeholder_maps (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  template_id BIGINT NOT NULL REFERENCES templates (id),
  mapping JSONB NOT NULL,
  pending_action_id BIGINT REFERENCES pending_actions (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- Event stream (dashboard read models)
-- ============================================================================

CREATE TABLE events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id BIGINT REFERENCES projects (id),
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX events_project_created_idx ON events (project_id, created_at);

-- ============================================================================
-- Seed: the three fixed RMPU categories.
-- ============================================================================

INSERT INTO machine_categories (name)
VALUES
  ('LHB Bellow Duct'),
  ('Flat AC RMPU'),
  ('Reverse Cycle RMPU');
