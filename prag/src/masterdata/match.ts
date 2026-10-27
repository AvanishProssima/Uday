import type { Pool } from "pg";

import { MASTER_GRAIN_SQL, normalizeText } from "./normalize.js";
import type { ActionError, MasterKind } from "../actions/types.js";
import { MASTER_KIND_META } from "../actions/registry.js";
import { Ok, Err, type Result } from "../shared/result.js";

/**
 * Master-data matching (ticket #345): an extracted value resolves against the
 * master table in three tiers — exact on the normalized name (the SAME grain
 * as the unique indexes, see normalize.ts), candidates (containment or close
 * edit distance — ambiguous: the operator picks), or missing (propose-create
 * via an approved create_master_value action).
 *
 * Departments are deliberately not matchable: they are created with an email
 * via create_department and never matched against existing rows.
 *
 * Master tables are small (< 1000 rows), so candidate scoring happens
 * in-process over a bounded fetch; no trigram extension needed.
 */

export type MasterMatch = {
  id: number;
  name: string;
};

export type MatchOutcome =
  | { outcome: "matched"; match: MasterMatch }
  | { outcome: "ambiguous"; matches: MasterMatch[] }
  | { outcome: "missing" };

export type MatchableKind = Exclude<MasterKind, "department">;

export function isMatchableKind(kind: string): kind is MatchableKind {
  return kind in MASTER_KIND_META && kind !== "department";
}

/** Levenshtein similarity for candidate ranking: 0..1. */
function similarity(a: string, b: string): number {
  const distance = boundedLevenshtein(a, b, 8);
  if (distance === null) {
    return 0;
  }
  return 1 - distance / Math.max(a.length, b.length);
}

/** Levenshtein with an early exit once the distance exceeds max; two-row DP,
 * O(len(a) × len(b)) worst case — GEN7-bounded: names are < 200 chars, the
 * rowMin cut bails after a few rows for dissimilar strings, and the candidate
 * fetch is capped at MASTER_SCAN_LIMIT rows. */
const MASTER_SCAN_LIMIT = 500;
const FUZZY_CANDIDATE_MIN_SIMILARITY = 0.6;

function boundedLevenshtein(a: string, b: string, max: number): number | null {
  if (Math.abs(a.length - b.length) > max) {
    return null;
  }
  let previous: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current: number[] = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const substitutionCost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + substitutionCost
      );
      current[j] = value;
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > max) {
      return null;
    }
    previous = current;
  }
  const distance = previous[b.length] ?? a.length;
  return distance <= max ? distance : null;
}

export async function matchMasterValue(
  pool: Pool,
  kind: MatchableKind,
  name: string
): Promise<Result<MatchOutcome, ActionError>> {
  if (!isMatchableKind(kind)) {
    return new Err({
      type: "validation",
      message: `unknown master kind: ${String(kind)}`,
    });
  }
  const meta = MASTER_KIND_META[kind];
  const normalized = normalizeText(name);
  if (normalized === "") {
    return new Err({
      type: "validation",
      message: "name is required",
    });
  }

  // Tier 1: exact on the normalized name — MASTER_GRAIN_SQL is the exact
  // expression backing the unique indexes, so what the matcher calls matched,
  // the database agrees is unique.
  const exact = await pool.query<{ id: number; name: string }>(
    `SELECT id, name FROM ${meta.table}
     WHERE ${MASTER_GRAIN_SQL} = $1 LIMIT 1`,
    [normalized]
  );
  const exactRow = exact.rows[0];
  if (exactRow !== undefined) {
    return new Ok({
      outcome: "matched",
      match: { id: exactRow.id, name: exactRow.name },
    });
  }

  // Tier 2: candidates — a bounded scan of the whole table, keeping rows the
  // query contains (or that contain the query) or that are edit-close (the
  // typo case, e.g. "Intgral Coach Factory"). Similarity only ranks the
  // operator's pick list; containment hits are candidates regardless of
  // score, because a long name containing a short query scores low.
  const rows = await pool.query<{ id: number; name: string }>(
    `SELECT id, name FROM ${meta.table} ORDER BY id LIMIT ${MASTER_SCAN_LIMIT}`
  );
  const ranked = rows.rows
    .map((row) => {
      const rowNormalized = normalizeText(row.name);
      const contained =
        rowNormalized.length > 0 &&
        (rowNormalized.includes(normalized) ||
          normalized.includes(rowNormalized));
      return {
        id: row.id,
        name: row.name,
        contained,
        score: similarity(normalized, rowNormalized),
      };
    })
    .filter(
      (row) => row.contained || row.score >= FUZZY_CANDIDATE_MIN_SIMILARITY
    )
    .sort(
      (a, b) => Number(b.contained) - Number(a.contained) || b.score - a.score
    )
    .map(({ id, name }) => ({ id, name }));
  if (ranked.length > 0) {
    return new Ok({ outcome: "ambiguous", matches: ranked });
  }

  return new Ok({ outcome: "missing" });
}
