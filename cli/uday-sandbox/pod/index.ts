/**
 * `@uday/pod` — the runtime library for code running in a Uday pod sandbox.
 *
 * Surfaces:
 * - `db(name)`: the pod's SQLite state databases, through Drizzle (./db.ts).
 */
export * from "./db.ts";
