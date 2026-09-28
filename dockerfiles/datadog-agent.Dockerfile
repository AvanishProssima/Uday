# check=skip=SecretsUsedInArgOrEnv
# DBM (spec #283) — thin build: the pinned upstream Datadog agent + baked
# DBM check configs for the two prod RDS instances. Same thin-build class as
# litellm/tika: config changes ride the normal build -> ECR -> deploy
# pipeline (bind mounts don't exist on Fargate, and a runtime config fetch
# would put a moving part in front of monitoring).
#
# The check directive above suppresses one false positive. It must stay in
# the LEADING comment block — buildkit ignores it once placed after prose
# comments (verified empirically, buildx 0.37.1). SecretsUsedInArgOrEnv fires
# on DD_SECRET_BACKEND_COMMAND because the env NAME matches the secret-ish
# pattern — but the VALUE is a filesystem path to the backend script, not a
# secret (the passwords arrive at RUNTIME via the ECS task-def secrets
# block, never via ENV here).
#
# Agent pin (2026-09-27): 7.83.3 is upstream's current stable (marked
# Latest on github.com/DataDog/datadog-agent/releases); DBM needs >= 7.36.1.
# PINNED BY DIGEST (the litellm/tika thin-build precedent — public ECR tags
# are mutable): the digest is the multi-arch index resolved FROM the 7.83.3
# tag, so tag + digest cannot disagree. Digest rot is the accepted trade:
# upstream agent security fixes do NOT arrive until someone bumps it. Bump
# procedure (monthly ops cadence, mirrors litellm):
#   DOCKER_CONFIG=$(mktemp -d) docker buildx imagetools inspect \
#     public.ecr.aws/datadog/agent:7.<new>.<patch> --raw | sha256sum
# then update tag + digest here, rebuild + redeploy.
# (The running :latest sidecars elsewhere are a separate, recorded
# pin-culture debt - this image does NOT repeat it.)
FROM public.ecr.aws/datadog/agent:7.83.3@sha256:c5bf5ec9be0c51d3d2d47bdadbb82680b5c83ceb9cae8457fe44aa736a1784ad

# The DBM check config: six app-instance databases + the temporal database,
# one instance entry each, all dbm: true with the AWS correlation block.
# Endpoints are BAKED here, deliberately: they are stable for the RDS
# instance's LIFETIME and are not secrets, and the bake keeps the thin-build
# property that config changes ride build -> ECR -> deploy. Note this is NOT
# the POSTGRES_SEEDS mechanism (temporal.tf resolves aws_db_instance.address
# at task-def registration, i.e. per apply): a baked endpoint goes stale only
# on an RDS instance RECREATE (the hash part changes), which then needs an
# image rebuild — the DBM checks fail loudly until it happens, which is the
# design (monitoring must not fail silent).
COPY dockerfiles/datadog-agent/conf.d/postgres.d/conf.yaml /etc/datadog-agent/conf.d/postgres.d/conf.yaml

# Agent secret backend: resolves ENC[<ENV_VAR_NAME>] handles found in the
# check config from the container environment (the ECS task-def secrets
# block injects the two DBM passwords as env at launch). DD_SECRET_BACKEND_
# COMMAND is the env form of datadog.yaml's secret_backend_command. POSIX sh
# on purpose: the agent image ships no system python in PATH. The script's
# wire contract (versioned envelope in, {value,error} objects out) is pinned
# by infra/aws/scripts/test_datadog_agent_secret_backend.sh.
COPY dockerfiles/datadog-agent/read_secret.sh /etc/datadog-agent/read_secret.sh
# 0750, NOT 0755: the agent REFUSES to execute the secret backend unless
# 'others' have NO rights on it (live-caught 2026-09-27: with 0755 the
# backend registration failed with "invalid executable ... 'others' have
# rights on it" and the postgres check config was DROPPED entirely).
RUN chmod 0750 /etc/datadog-agent/read_secret.sh
ENV DD_SECRET_BACKEND_COMMAND=/etc/datadog-agent/read_secret.sh
