import type { WhitelistableFeature as FrontWhitelistableFeature } from "@app/types/shared/feature_flags";
import type { WhitelistableFeature } from "@uday-tt/client";

/**
 * Type-level tripwire (enforced by tsgo, no runtime behavior).
 *
 * The SDK's WhitelistableFeaturesSchema (sdks/js/src/types.ts) is a
 * hand-maintained copy of front's WHITELISTABLE_FEATURES_CONFIG keys. The
 * two lists diverged silently until front-api's feature_flags route broke
 * its typecheck (PR #211's web_session_tools flag landed in front only, and
 * only a downstream package's CI caught it). This assertion fails front's
 * tsgo at the source the moment a front flag is missing from the SDK union.
 *
 * Lives here (not next to the flags in types/shared) because of the biome
 * boundary rule: only mcp_internal_actions/, api/actions/servers/, and the
 * public API surfaces may import from @uday-tt/client — this directory is
 * also where internal-server gating consumes WhitelistableFeature.
 *
 * Do not delete; adding a feature flag means adding it to BOTH lists.
 */
type Expect<T extends true> = T;

export type FrontFeatureFlagsAreSdkFlags = Expect<
  FrontWhitelistableFeature extends WhitelistableFeature ? true : false
>;
