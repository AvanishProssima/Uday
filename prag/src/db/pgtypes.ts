import pg from "pg";

/**
 * node-postgres returns int8 (BIGINT) as a string by default to avoid silent
 * precision loss. This app stores row ids and money-minor-units (paise) in
 * BIGINT columns; every value in practice is far below Number.MAX_SAFE_INTEGER
 * (2^53), so parse them as numbers — zod schemas and comparisons throughout
 * the app assume numeric ids. NUMERIC (gst_rate) intentionally stays a string;
 * readers convert explicitly.
 */
pg.types.setTypeParser(20, (value) => Number(value)); // int8
// DATE (oid 1082) as YYYY-MM-DD strings, matching the ISO-date payload
// schemas; the default parser returns Date objects, which would leak midnight
// timestamps into renderings and JSONB ledger values.
pg.types.setTypeParser(1082, (value) => value); // date
