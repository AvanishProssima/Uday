#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Phase D2 - populate the 8 runtime Secrets Manager secrets (ecs_app.tf).
# (temporal.tf's temporal_datadog family was removed by the Datadog
# removal #388; #389 destroys that secret itself.)
#
# Reads ONLY gitignored operator files + terraform outputs; NEVER prints a
# value (dry-run prints key NAMES + sources only); writes each payload to a
# 0600 tempfile and feeds `put-secret-value --secret-string file://...` so
# values never appear in argv either.
#
# Source files (repo root unless noted):
#   .env.aws-prod-rds.local        complete DSNs (created at C1)
#   .env.aws-prod-redis.local      raw 48-hex auth token (created at C2)
#   .env.aws-prod-opensearch.local ELASTICSEARCH_PASSWORD (created at C3)
#   .env.aws-prod-qdrant.local     QDRANT_CLUSTER_0_API_KEY (created at C4)
#   .env                           shared app secrets (fallback)
#   .env.aws-prod-d2.local         D2 runtime overrides (see .example) -
#                                  wins per-key over .env; REQUIRED for the
#                                  prod URLs / WorkOS identifiers that .env
#                                  does not carry (it is dev-shaped).
#   .env.aws-prod-github.local     GitHub App (2026-09-07, first OAuth
#                                  provider): OAUTH_GITHUB_APP_SLUG (front
#                                  env reference - plain task-def env, not a
#                                  secret), OAUTH_GITHUB_APP_CLIENT_ID, and
#                                  OAUTH_GITHUB_APP_PRIVATE_KEY_B64 (the app
#                                  .pem, base64 -w0 wrapped to keep the file
#                                  KEY=VALUE-parsable; decoded + PEM-checked
#                                  here before it enters the payload).
#   .env.aws-prod-github-actions.local
#                                  Second GitHub App (platform_actions use
#                                  case - the assistant's write tools):
#                                  OAUTH_GITHUB_APP_PLATFORM_ACTIONS_SLUG
#                                  (reference only, lives as front env),
#                                  OAUTH_GITHUB_APP_PLATFORM_ACTIONS_CLIENT_ID,
#                                  OAUTH_GITHUB_APP_PLATFORM_ACTIONS_PRIVATE_KEY_B64
#                                  (same wrap/check contract as above).
#   .env.aws-prod-gdrive.local     Google Drive OAuth (2026-09-08, third
#                                  provider): OAUTH_GOOGLE_DRIVE_CLIENT_ID
#                                  (feeds BOTH family payloads - the front
#                                  family's authorize-URL getter and the
#                                  oauth family's token exchange, so the
#                                  pair can never diverge) and
#                                  OAUTH_GOOGLE_DRIVE_CLIENT_SECRET (oauth
#                                  family only). Plain values - no PEM wrap
#                                  for this provider.
#
# Redis URIs are COMPOSED here (no app composes URIs from parts):
#   rediss://default:<token>@<terraform output endpoint>
#
# D5 (#17): the LiteLLM proxy master key has ONE source value, written as
# LITELLM_MASTER_KEY=<64-hex> in .env.aws-prod-d2.local (openssl rand -hex
# 32). It feeds TWO payload keys so rotation stays single-point:
#   litellm family: LITELLM_MASTER_KEY (the proxy's general_settings key)
#   front family:   UDAY_MANAGED_LITELLM_API_KEY (the Uday-side bearer key)
#
# Usage:
#   ./scripts/populate_d2_secrets.sh --dry-run   # inventory + source check
#   ./scripts/populate_d2_secrets.sh             # put-secret-value x9
#
# Re-running is safe: put-secret-value creates a NEW version (AWSCURRENT
# moves); ECS tasks pick it up at next container start (force-new-deployment
# to redeploy immediately).
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TF_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"       # infra/aws
REPO_ROOT="$(cd "$TF_DIR/../.." && pwd)"     # repo root
DRY_RUN="${1:-}"
case "$DRY_RUN" in
  ""|--dry-run) ;;
  *) echo "Usage: $0 [--dry-run] (got: '$DRY_RUN' - a typo here would be a REAL run, so unknown flags are fatal)"; exit 2 ;;
esac

# --- Assume the deploy role (same as tf.sh) to read terraform outputs ------
ROLE_ARN="arn:aws:iam::372303522230:role/ProssimaWorkspacesAdminRole"
echo "-> Assuming deploy role to read terraform outputs ..."
CRED_JSON=$(aws sts assume-role \
  --role-arn "$ROLE_ARN" \
  --role-session-name prossima-d2-populate \
  --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' \
  --output text)
export AWS_ACCESS_KEY_ID=$(echo "$CRED_JSON" | cut -f1)
export AWS_SECRET_ACCESS_KEY=$(echo "$CRED_JSON" | cut -f2)
export AWS_SESSION_TOKEN=$(echo "$CRED_JSON" | cut -f3)
export AWS_REGION="ap-southeast-2"

TMPDIR_D2=$(mktemp -d)
trap 'rm -rf "$TMPDIR_D2"' EXIT
chmod 700 "$TMPDIR_D2"

# Outputs needed: the two ElastiCache endpoints (URI composition). Requires a
# prior ./tf.sh plan/init so the backend is initialized.
( cd "$TF_DIR" && terraform output -json ) > "$TMPDIR_D2/outputs.json" 2>"$TMPDIR_D2/tf.err" \
  || { echo "FATAL: terraform output failed (run ./tf.sh plan once first):"; cat "$TMPDIR_D2/tf.err" >&2; exit 1; }

# --- Build payloads (python3, no jq; values via env/tmpfiles only) ---------
# Source files live at the REPO ROOT of the checkout you run this from; set
# D2_REPO_ROOT to point at another checkout's root if the files live there.
export D2_REPO_ROOT="${D2_REPO_ROOT:-$REPO_ROOT}"
export D2_TMPDIR="$TMPDIR_D2"
PY=$(cat <<'PYEOF'
import base64, json, os, re, stat, sys

root = os.environ["D2_REPO_ROOT"]
tmp = os.environ["D2_TMPDIR"]

PLACEHOLDER_WORDS = (
    "local-placeholder", "placeholder", "changeme", "your-", "xxx",
    "todo", "replace-me", "dummy", "example", "test-key",
    # prod population must never silently ride a staging WorkOS domain
    # (caught live 2026-08-21: .env still carried ...-staging.authkit.app).
    # D2_ALLOW_STAGING=1 relaxes ONLY this word - explicit, loud, test-only
    # (a deliberate short-lived run against the WorkOS staging environment).
    "staging",
)
ALLOW_STAGING = os.environ.get("D2_ALLOW_STAGING") == "1"
if ALLOW_STAGING:
    print("WARNING: D2_ALLOW_STAGING=1 - staging-shaped values are allowed "
          "for THIS run only (temporary test). Never use this for a real "
          "populate; tomorrow's production swap must run WITHOUT it.")

def parse_env_file(path):
    """KEY=VALUE lines only; no shell execution; strips quotes/comments."""
    out = {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k, v = k.strip(), v.strip().strip('"').strip("'")
                if k and not k.startswith("export "):
                    out[k] = v
    except FileNotFoundError:
        pass
    return out

def load(name, required_file):
    path = os.path.join(root, name)
    vals = parse_env_file(path)
    if required_file and not vals:
        sys.exit(f"FATAL: {name} missing or empty at {path}")
    return vals

# Fail closed on loose permissions BEFORE building anything: every
# secret-bearing source must be owner-only (mode & 0o077 == 0). The .example
# template is tracked 0644 in git, so the runbook copies it with
# `install -m 600`; this check catches a plain `cp` (and a loose .env)
# before values are read.
for name in (
    ".env", ".env.aws-prod-d2.local", ".env.aws-prod-rds.local",
    ".env.aws-prod-opensearch.local", ".env.aws-prod-qdrant.local",
    ".env.aws-prod-redis.local", ".env.aws-prod-github.local",
    ".env.aws-prod-github-actions.local", ".env.aws-prod-gdrive.local",
):
    path = os.path.join(root, name)
    if os.path.exists(path) and (stat.S_IMODE(os.stat(path).st_mode) & 0o077):
        sys.exit(f"FATAL: {name} is group/world-readable - fix with: chmod 600 {path}")

env_dev   = load(".env", True)
env_d2    = load(".env.aws-prod-d2.local", False)   # per-key overrides
env_github= load(".env.aws-prod-github.local", False)  # GitHub App (oauth family)
env_github_actions = load(".env.aws-prod-github-actions.local", False)  # platform-actions GitHub App
env_gdrive = load(".env.aws-prod-gdrive.local", False)  # Google Drive OAuth (oauth family)
rds       = load(".env.aws-prod-rds.local", True)
opensearch= load(".env.aws-prod-opensearch.local", True)
qdrant    = load(".env.aws-prod-qdrant.local", True)
redis_raw = os.path.join(root, ".env.aws-prod-redis.local")
if not os.path.isfile(redis_raw):
    sys.exit("FATAL: .env.aws-prod-redis.local missing")
redis_txt = open(redis_raw, encoding="utf-8").read()

def val(key):
    """d2.local wins over .env."""
    if key in env_d2 and env_d2[key]:
        return env_d2[key], ".env.aws-prod-d2.local"
    if key in env_dev and env_dev[key]:
        return env_dev[key], ".env"
    return None, ".env/.env.aws-prod-d2.local"

outputs = json.load(open(os.path.join(tmp, "outputs.json"), encoding="utf-8"))
def out(name):
    v = outputs.get(name, {}).get("value")
    if not v:
        sys.exit(f"FATAL: terraform output '{name}' empty/absent (backend initialized? phase applied?)")
    return v

# Redis token: raw 48-hex in the file (tf.sh extracts it the same way).
m = re.search(r"[0-9a-f]{48}", redis_txt)
if not m:
    sys.exit("FATAL: no 48-hex token found in .env.aws-prod-redis.local")
REDIS_URI = f"rediss://default:{m.group(0)}@{out('redis_main_endpoint')}"
REDIS_CACHE_URI = f"rediss://default:{m.group(0)}@{out('redis_cache_endpoint')}"

def check(key, v):
    if v is None or v == "":
        sys.exit(f"FATAL: required value missing: {key}")
    low = v.lower()
    for w in PLACEHOLDER_WORDS:
        if w == "staging" and ALLOW_STAGING:
            continue
        if w in low:
            sys.exit(f"FATAL: {key} looks like a placeholder (contains '{w}') - set the real value in .env.aws-prod-d2.local")
    if key.startswith("NEXT_PUBLIC_") or key == "UDAY_APP_URL":
        if "localhost" in low or "127.0.0.1" in low:
            sys.exit(f"FATAL: {key} is localhost-shaped - set the prod value in .env.aws-prod-d2.local")
    if key.endswith("_DATABASE_URI") and not v.startswith("postgresql://"):
        sys.exit(f"FATAL: {key} is not a postgresql:// DSN")
    return v

# (key, resolver) per secret. resolver returns (value|None, source).
def from_rds(k):   return rds.get(k), ".env.aws-prod-rds.local"
def from_os(k):    return opensearch.get(k), ".env.aws-prod-opensearch.local"
def from_qd(k):    return qdrant.get(k), ".env.aws-prod-qdrant.local"
def composed(k):   return {"REDIS_URI": REDIS_URI, "REDIS_CACHE_URI": REDIS_CACHE_URI}[k], "composed (token + terraform output)"
# D5 (#17): ONE source value feeds two payload keys - the Uday bearer key IS
# the proxy master key, so resolving it from the LITELLM_MASTER_KEY source
# keeps rotation single-point.
def from_litellm_master(k): return val("LITELLM_MASTER_KEY")

# Web-session sidecar (#203/#205 as amended): ONE source value feeds two
# payload keys again - the sidecar's BROWSERLESS_API_KEY IS the front
# family's managed Browserless token, so rotation stays single-point (same
# shape as from_litellm_master).
def from_browserless(k): return val("UDAY_MANAGED_BROWSERLESS_API_KEY")

# GitHub App (oauth family): the PEM rides the operator file base64-wrapped
# (multi-line values cannot live in a KEY=VALUE file); decode + sanity-check
# HERE so a truncated/corrupted paste fails the run, not the oauth task at
# first github flow (github.rs unwraps with no diagnostic). Shared by both
# GitHub Apps - one helper, per-app env/key/filename.
def decode_pem_source(env, b64_key, source):
    b64 = env.get(b64_key)
    if not b64:
        return None, source
    try:
        pem = base64.b64decode(b64, validate=True).decode("ascii")
    except Exception as e:
        sys.exit(f"FATAL: {b64_key} is not valid base64/ascii: {e}")
    if not pem.startswith("-----BEGIN") or "PRIVATE KEY-----" not in pem:
        sys.exit(f"FATAL: {b64_key} does not decode to a PEM private key")
    return pem, f"{source} (B64-decoded)"

def from_github(k): return env_github.get(k), ".env.aws-prod-github.local"
def from_github_pem(k):
    return decode_pem_source(env_github, "OAUTH_GITHUB_APP_PRIVATE_KEY_B64", ".env.aws-prod-github.local")

# platform_actions GitHub App - same wrap/check contract, separate file/keys.
def from_github_actions(k):
    return env_github_actions.get(k), ".env.aws-prod-github-actions.local"
def from_github_actions_pem(k):
    return decode_pem_source(env_github_actions, "OAUTH_GITHUB_APP_PLATFORM_ACTIONS_PRIVATE_KEY_B64", ".env.aws-prod-github-actions.local")

# Google Drive OAuth - plain id/secret pair, no PEM wrap.
def from_gdrive(k):
    return env_gdrive.get(k), ".env.aws-prod-gdrive.local"

REQUIRED_FRONT = [
    "FRONT_DATABASE_URI", "CONNECTORS_DATABASE_URI", "CORE_DATABASE_URI",
    "FRONT_DATABASE_READ_REPLICA_URI", "CONNECTORS_DATABASE_READ_REPLICA_URI",
    "CORE_DATABASE_READ_REPLICA_URI",
    "REDIS_URI", "REDIS_CACHE_URI", "ELASTICSEARCH_PASSWORD",
    "WORKOS_API_KEY", "WORKOS_CLIENT_ID", "WORKOS_ISSUER_URL", "WORKOS_AUTHKIT_DOMAIN",
    "WORKOS_ENVIRONMENT_ID", "WORKOS_COOKIE_PASSWORD",
    # Zoho login (2026-11-14): WorkOS custom OIDC connection id for the
    # sign-in screen's Zoho button. Referenced by the front task-def secrets
    # blocks - stage an empty string until the operator creates the
    # connection (the login route refuses provider=Zoho honestly while
    # empty; NOVU/stand-in precedent).
    "WORKOS_ZOHO_CONNECTION_ID",
    "WORKOS_WEBHOOK_SECRET", "WORKOS_WEBHOOK_SIGNING_SECRET",
    "WORKOS_ACTION_SECRET", "WORKOS_ACTION_SIGNING_SECRET",
    "UDAY_CONNECTORS_SECRET", "UDAY_CONNECTORS_WEBHOOKS_SECRET",
    "E2B_API_KEY", "UDAY_MANAGED_DEEPSEEK_API_KEY", "NOVU_SECRET_KEY",
    # Platform-managed Z.ai key (2026-11-12): present => z_ai is a
    # Uday-managed provider (GLM models for every workspace, BYOK rows
    # untouched and still take precedence for BYOK workspaces).
    "UDAY_MANAGED_ZAI_API_KEY",
    # Platform-managed Fireworks key (2026-12-03): serves the
    # Fireworks-hosted catalog (Kimi K3, DeepSeek V4.1 Flash snapshots,
    # GLM-5.3 + Flash, Qwen3.8/Qwen4, MiniMax M3, Nemotron, Inkling, Ember,
    # Muse Spark, Hy4 Flash) for every workspace. REQUIRED: the front task-def
    # secrets block references it, so populate refuses to run until the
    # operator stages UDAY_MANAGED_FIREWORKS_API_KEY in
    # .env.aws-prod-d2.local (stage -> populate -> apply -> roll; the
    # #278 boot-block class).
    "UDAY_MANAGED_FIREWORKS_API_KEY",
    # KEEP-elected 2026-08-26 (#108): self-generatable pure secrets now
    # referenced by the front task-def secrets blocks (audit F7 fix).
    "UDAY_DEVELOPERS_SECRETS_SECRET", "UDAY_MCP_SERVER_CREDENTIALS_SECRET",
    "UDAY_INVITE_TOKEN_SECRET",
    # D5 (#17): the Uday-side LiteLLM proxy bearer key (referenced by the
    # front task-def secrets blocks) - resolved from the SAME source value
    # as the litellm family's LITELLM_MASTER_KEY (see dispatch below).
    "UDAY_MANAGED_LITELLM_API_KEY",
    # Google Drive OAuth (2026-09-08): the client ID builds the authorize
    # URL - public value, but PAIRED with the oauth family's Drive secret
    # (one operator file feeds both families via the gdrive dispatch below,
    # so the pair cannot diverge; WORKOS_CLIENT_ID precedent).
    "OAUTH_GOOGLE_DRIVE_CLIENT_ID",
    # GitHub platform-actions App client ID (2026-11-05): personal/user OAuth
    # start on front-api (GithubOAuthProvider.start) - without it the connect
    # flow throws. Public value, PAIRED with the oauth family's
    # platform-actions private key (ONE operator file:
    # .env.aws-prod-github-actions.local feeds both payloads via the
    # github_actions dispatch - OAUTH_GOOGLE_DRIVE_CLIENT_ID precedent). The
    # workspace install flow needs only the slug (plain task-def env).
    "OAUTH_GITHUB_APP_PLATFORM_ACTIONS_CLIENT_ID",
    # Browserless (2026-09-09, #182): the webbrowser tool's browser-based
    # browse provider (smart-scrape) - present => DEFAULT browse provider.
    # REQUIRED because the front task-def secrets blocks reference it
    # (check_d2_secret_contract.sh); populate the REAL token BEFORE the
    # task-def apply - a stand-in 401s every browse (README #182).
    "UDAY_MANAGED_BROWSERLESS_API_KEY",
    # SendGrid transactional email (2026-09-15): the Web API key (Mail Send
    # scope). REQUIRED because the front task-def secrets blocks reference it
    # (check_d2_secret_contract.sh) - populate the REAL key (SG.…) from
    # .env.aws-prod-d2.local BEFORE the task-def apply: an absent key fails
    # the front tasks at secret resolution (loud, by design). The three
    # SENDGRID_*_TEMPLATE_ID values are plain task-def env, not payload.
    "SENDGRID_API_KEY",
    # Razorpay (spec #333): key id + key secret + webhook signing secret -
    # referenced by d2_front_common_secrets (REQUIRED; populate before the
    # task-def apply). Source: .env.aws-prod-d2.local. Sequence (#339): the
    # drill window stages TEST keys (rzp_test_... - env_check flags them
    # warn-only, the expected drill signal); LIVE keys replace them at
    # go-live. The webhook drill runs against prod (the webhook URL is the
    # ALB path), so test keys must be staged HERE, not run from a local env.
    "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET",
    # Egress (E6, #26): the sandbox egress JWT secret - ONE source value in
    # .env.aws-prod-d2.local feeds BOTH this key and the egress-proxy
    # family's payload key (same name), so front-minted tokens and the
    # proxy's validation can never diverge (the Browserless/LiteLLM
    # precedents). Referenced by d2_front_common_secrets; populate before
    # the task-def apply.
    "EGRESS_PROXY_JWT_SECRET",
    # Firecrawl (2026-11-02): the websearch tool's DEFAULT search provider
    # (workspace metadata webSearchProvider unset -> firecrawl in
    # web_search_browse/tools/index.ts). Referenced by
    # d2_front_common_secrets (REQUIRED; populate before the task-def
    # apply). Source: .env.aws-prod-d2.local. Renamed DUST_->UDAY_ to match
    # the task-def reference (the rebrand renamed only the TF side, leaving
    # the contract check red and the key unstaged through this path);
    # add_legacy_aliases keeps emitting the DUST_-prefixed alias of the same
    # value for any pre-rebrand artifact.
    "UDAY_MANAGED_FIRECRAWL_API_KEY",
]
# NOTE: WORKOS_API_HOSTNAME and WORKOS_SESSION_COOKIE_DOMAIN are plain
# task-def env in ecs_app.tf (public config, not secrets) - do NOT add them
# here; keys in the payload but absent from a task-def secrets block are
# inert. scripts/check_d2_secret_contract.sh enforces this file against
# ecs_app.tf.
OPTIONAL_FRONT = [
    "E2B_DOMAIN",
    "VIZ_JWT_SECRET", "UDAY_SANDBOX_JWT_SECRET",
    "UDAY_AUTH_REDIRECT_BASE_URL",
    # TRANSITIONAL (spec #333 / #338, remove in #340 post-apply cleanup):
    # the LIVE pre-apply front task-def revisions still reference the Stripe
    # pair, and put-secret-value replaces the payload wholesale - dropping
    # them here would kill any NEW front launch between key staging and the
    # task-def apply (the #278 class). Inert once the apply removes the
    # references (payload key with no task-def secrets entry); keep the
    # documented stand-ins in .env.aws-prod-d2.local until then.
    "STRIPE_SECRET_KEY", "STRIPE_SECRET_WEBHOOK_KEY",
]
def build(secret, required, optional):
    payload, manifest, errors = {}, [], []
    def add(key, resolver):
        v, src = resolver(key)
        if v:
            payload[key] = v
            manifest.append((key, src))
        elif key in required:
            errors.append(key)
    for k in required + optional:
        # DSN keys come ONLY from .env.aws-prod-rds.local: a .env fallback
        # would silently deliver the OLD GCP-instance DSNs.
        if k.endswith("_DATABASE_URI") or k.endswith("_DATABASE_READ_REPLICA_URI"):
            add(k, from_rds)
        elif k in ("REDIS_URI", "REDIS_CACHE_URI"):
            add(k, composed)
        elif k == "ELASTICSEARCH_PASSWORD":
            add(k, from_os)
        elif k == "QDRANT_CLUSTER_0_API_KEY":
            add(k, from_qd)
        elif k == "UDAY_MANAGED_LITELLM_API_KEY":
            add(k, from_litellm_master)
        elif k == "BROWSERLESS_API_KEY":
            add(k, from_browserless)
        elif k == "OAUTH_GITHUB_APP_CLIENT_ID":
            add(k, from_github)
        elif k == "OAUTH_GITHUB_APP_PRIVATE_KEY":
            add(k, from_github_pem)
        elif k == "OAUTH_GITHUB_APP_PLATFORM_ACTIONS_CLIENT_ID":
            add(k, from_github_actions)
        elif k == "OAUTH_GITHUB_APP_PLATFORM_ACTIONS_PRIVATE_KEY":
            add(k, from_github_actions_pem)
        elif k in ("OAUTH_GOOGLE_DRIVE_CLIENT_ID", "OAUTH_GOOGLE_DRIVE_CLIENT_SECRET"):
            add(k, from_gdrive)
        else:
            add(k, val)
    if errors:
        sys.exit(f"FATAL [{secret}]: required values missing: {', '.join(errors)}")
    # validate requireds now that they are resolved
    for k in required:
        check(k, payload.get(k))
    return payload, manifest

def add_legacy_aliases(payload):
    """Rebrand compat window (REMOVE after the cutover completes).

    Emits, next to every UDAY_* key, the pre-rebrand DUST_-prefixed alias of
    the same value, and rewrites the legacy DSN aliases back to /dust_* dbnames.
    This is what makes BOTH task-def generations resolvable during the
    migration: pre-rebrand task defs (DUST_* names, dust_* databases) keep
    launching cleanly from populate-time until every service has rolled,
    closing the crash-loop window where a task recycle meets a half-migrated
    secret. Keys absent from a task-def secrets block are inert (see NOTE
    above), so the extra aliases cost nothing.

    UDAY_REBRAND_CUTOVER.md step 8 removes this function (and the audit's
    exception for it) once no pre-rebrand task def can launch again.
    """
    out = dict(payload)
    for k, v in payload.items():
        if not k.startswith("UDAY_"):
            continue
        legacy = "DUST_" + k[len("UDAY_"):]
        if k.endswith("_DATABASE_URI") or k.endswith("_DATABASE_READ_REPLICA_URI"):
            out[legacy] = v.replace("/uday_", "/dust_")
        else:
            out[legacy] = v
    return out

secrets = {}
p, m = build("front", REQUIRED_FRONT, OPTIONAL_FRONT)
p = add_legacy_aliases(p)
secrets["front"] = (p, m)

p, m = build("core",
    ["CORE_DATABASE_URI", "ELASTICSEARCH_PASSWORD", "QDRANT_CLUSTER_0_API_KEY", "REDIS_URI"], [])
p = add_legacy_aliases(p)
secrets["core"] = (p, m)

p, m = build("oauth",
    ["OAUTH_DATABASE_URI", "OAUTH_ENCRYPTION_KEY", "REDIS_URI",
     # GitHub App (2026-09-07, first wired OAuth provider): JWT iss + signing
     # key for the installation-token exchange (github.rs). The slug is NOT
     # here - it is plain front task-def env (public value).
     "OAUTH_GITHUB_APP_CLIENT_ID", "OAUTH_GITHUB_APP_PRIVATE_KEY",
     # platform_actions GitHub App (same day): the assistant's WRITE tools
     # (issues / PR reviews). Separate app so the read-only data-source
     # connector stays read-only. Slug likewise plain front env.
     "OAUTH_GITHUB_APP_PLATFORM_ACTIONS_CLIENT_ID",
     "OAUTH_GITHUB_APP_PLATFORM_ACTIONS_PRIVATE_KEY",
     # Google Drive OAuth (2026-09-08): plain client-id/secret pair (no PEM,
     # no webhook - delta-poll sync). The picker API key is PUBLIC browser
     # material and rides plain front env, not this secret.
     "OAUTH_GOOGLE_DRIVE_CLIENT_ID", "OAUTH_GOOGLE_DRIVE_CLIENT_SECRET"], [])
# Other providers follow the same one-at-a-time pattern: add the key here
# AND a task-def secrets entry (ECS secrets blocks are static - never a
# dynamic per-provider set).
p = add_legacy_aliases(p)
secrets["oauth"] = (p, m)

# D8 remnant: the SHARED datadog secret (ecs_app.tf d2_secrets["datadog"]).
# Post-#387/#388 only the datadog-agent stack reads it (the temporal-datadog
# populate family is GONE with the temporal revert; that secret is inert
# until #389 destroys it). Rotation = ONE DD_API_KEY edit + one script run
# + a re-roll of the datadog-agent service.
p, m = build("datadog", ["DD_API_KEY"], [])
p = add_legacy_aliases(p)
secrets["datadog"] = (p, m)

# D5 (#17): the LiteLLM proxy's own family (ecs_app.tf d2_secrets["litellm"])
# - exactly one key, same source value as the front family's bearer key.
p, m = build("litellm", ["LITELLM_MASTER_KEY"], [])
p = add_legacy_aliases(p)
secrets["litellm"] = (p, m)

# Web-session sidecar (#203/#205 as amended) - exactly one key, same
# Browserless source value as the front family's UDAY_MANAGED_BROWSERLESS_API_KEY.
p, m = build("web-session", ["BROWSERLESS_API_KEY"], [])
p = add_legacy_aliases(p)
secrets["web-session"] = (p, m)

# E6 (#26): the egress proxy's own family (ecs_app.tf d2_secrets["egress-proxy"])
# - exactly one key, the SAME source value as the front family's
# EGRESS_PROXY_JWT_SECRET (identical key names, one operator-held value).
p, m = build("egress-proxy", ["EGRESS_PROXY_JWT_SECRET"], [])
p = add_legacy_aliases(p)
secrets["egress-proxy"] = (p, m)

p, m = build("connectors",
    ["CONNECTORS_DATABASE_URI", "CONNECTORS_DATABASE_READ_REPLICA_URI",
     "REDIS_URI", "REDIS_CACHE_URI",
     "UDAY_CONNECTORS_SECRET", "UDAY_CONNECTORS_WEBHOOKS_SECRET",
     "GITHUB_WEBHOOK_SECRET"],
    ["FIRECRAWL_API_KEY", "INTERCOM_CLIENT_SECRET"])
p = add_legacy_aliases(p)
secrets["connectors"] = (p, m)

# DBM (spec #283): the datadog DB monitoring user's passwords, one per RDS
# instance. REQUIRED since T6: the datadog-agent task-def secrets block
# references both keys (check_d2_secret_contract.sh enforces the pairing) -
# a populate missing them would fail the monitoring task at start, by
# design. Values are operator-minted (openssl rand -hex 32) into
# .env.aws-prod-d2.local and MUST match what T3's CREATE ROLE set (the
# bootstrap re-syncs the role to this file's values on every run).
p, m = build("datadog-db",
    ["DATADOG_DB_APP_PASSWORD", "DATADOG_DB_TEMPORAL_PASSWORD"], [])
secrets["datadog-db"] = (p, m)

for name, (payload, manifest) in secrets.items():
    path = os.path.join(tmp, f"payload-{name}.json")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(payload, f, indent=2)
    man_path = os.path.join(tmp, f"manifest-{name}.txt")
    with open(man_path, "w") as f:
        for k, src in sorted(manifest):
            f.write(f"{k}\t{src}\n")
print("payloads built OK")
PYEOF
)
python3 -c "$PY" || exit 1

# --- Publish ----------------------------------------------------------------
# Matches ${local.name_prefix}-secret-* in ecs_app.tf; overridable via env
# so a renamed prefix never silently diverges the script from state.
PREFIX="${D2_SECRET_PREFIX:-prossima-prod-secret}"
for name in front core oauth connectors litellm web-session datadog datadog-db; do
  COUNT=$(wc -l < "$TMPDIR_D2/manifest-$name.txt")
  echo ""
  echo "== $PREFIX-$name : $COUNT keys =="
  cat "$TMPDIR_D2/manifest-$name.txt"
  if [ "$DRY_RUN" = "--dry-run" ]; then
    echo "(dry-run: $PREFIX-$name NOT written)"
    continue
  fi
  aws secretsmanager put-secret-value \
    --secret-id "$PREFIX-$name" \
    --secret-string "file://$TMPDIR_D2/payload-$name.json" \
    --query 'VersionId' --output text | sed "s/^/wrote version /"
done

echo ""
if [ "$DRY_RUN" = "--dry-run" ]; then
  echo "DRY RUN complete - no secrets were modified."
else
  echo "DONE. Redeploy tasks to pick up new values (aws ecs update-service --force-new-deployment)."
fi
