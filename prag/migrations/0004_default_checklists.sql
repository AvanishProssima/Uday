-- Default per-category document checklists (ticket #351).
--
-- The problem statement names the operator-made documents (Packing List,
-- Offer Letter, Internal Test Report, Warranty Certificate) — seed those as
-- document types and attach all four as the default checklist for EACH of
-- the three machine categories. Operators add more through approved
-- add_document_type actions; nothing here is a constraint on what a
-- requirement may reference.

INSERT INTO document_types (name, description)
VALUES
  ('Packing List', 'Operator-made; autofilled from a template'),
  ('Offer Letter', 'Operator-made; autofilled from a template'),
  ('Internal Test Report', 'Operator-made; autofilled from a template'),
  ('Warranty Certificate', 'Operator-made; autofilled from a template');

INSERT INTO category_default_documents (machine_category_id, document_type_id)
SELECT mc.id, dt.id
FROM machine_categories mc
CROSS JOIN document_types dt
WHERE dt.name IN (
  'Packing List',
  'Offer Letter',
  'Internal Test Report',
  'Warranty Certificate'
);
