-- The master-name uniqueness grain moves from lower(btrim(name)) to full
-- normalization (trim → lowercase → collapse internal whitespace runs) — the
-- same expression the matcher's exact tier uses (prag/src/masterdata/
-- normalize.ts). Before this, a row stored with a doubled internal space
-- passed tier-1 matching as "new" and the index accepted the near-duplicate.
--
-- Regrains the four name indexes; master tables are small, so the rewrite is
-- instant and CONCURRENTLY is not needed (and the runner forbids it anyway).

DROP INDEX IF EXISTS consignees_normalized_name_idx;
CREATE UNIQUE INDEX consignees_normalized_name_idx
  ON consignees (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')));

DROP INDEX IF EXISTS inspection_agencies_normalized_name_idx;
CREATE UNIQUE INDEX inspection_agencies_normalized_name_idx
  ON inspection_agencies (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')));

DROP INDEX IF EXISTS machine_categories_normalized_name_idx;
CREATE UNIQUE INDEX machine_categories_normalized_name_idx
  ON machine_categories (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')));

DROP INDEX IF EXISTS departments_normalized_name_idx;
CREATE UNIQUE INDEX departments_normalized_name_idx
  ON departments (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')));

DROP INDEX IF EXISTS document_types_normalized_name_idx;
CREATE UNIQUE INDEX document_types_normalized_name_idx
  ON document_types (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')));
