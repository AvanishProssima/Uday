/**
 * Compile-time exhaustiveness checking that throws at runtime.
 * Use this when missing a case is a bug (internal logic, client-created data).
 *
 * Local mirror of the monorepo idiom per CODING_RULES [GEN6]. This app is
 * server-only, so the client-side `assertNeverAndIgnore` variant is not
 * mirrored; if a client ever needs it, copy it from
 * front/types/shared/utils/assert_never.ts.
 */
export function assertNever(x: never): never {
  throw new Error(
    `${
      typeof x === "object" ? JSON.stringify(x) : x
    } is not of type never. This should never happen.`
  );
}
