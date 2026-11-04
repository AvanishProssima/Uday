/**
 * The ONE master-name grain: what the unique indexes index (migration 0003)
 * and what the matcher's exact tier compares. Both must stay byte-identical
 * or the matcher can call "matched" something the index treats as new (or
 * vice versa) and near-duplicates slip through.
 *
 * trim → lowercase → collapse internal whitespace runs. Exposed as SQL
 * (MASTER_GRAIN_SQL) and TS (normalizeText) from this single file.
 */

export const MASTER_GRAIN_SQL =
  "lower(regexp_replace(btrim(name), '\\s+', ' ', 'g'))";

export function normalizeText(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}
