# DBM (spec #283) — thin build: the pinned upstream Datadog agent + baked
# DBM check configs for the two prod RDS instances. Same thin-build class as
# litellm/tika: config changes ride the normal build -> ECR -> deploy
# pipeline (bind mounts don't exist on Fargate, and a runtime config fetch
# would put a moving part in front of monitoring).
#
# Agent pin (2026-09-27): 7.83.3 is upstream's current stable (marked
# Latest on github.com/DataDog/datadog-agent/releases); DBM needs >= 7.36.1.
# Bump procedure: check the releases page, update the tag here, rebuild +
# redeploy (the running :latest sidecars elsewhere are a separate, recorded
# pin-culture debt - this image does NOT repeat it).
FROM public.ecr.aws/datadog/agent:7.83.3

# The DBM check config: six app-instance databases + the temporal database,
# one instance entry each, all dbm: true with the AWS correlation block.
# Endpoints are stable Terraform-output identifiers (they ride plain task-def
# env elsewhere already - the POSTGRES_SEEDS precedent), not secrets.
COPY dockerfiles/datadog-agent/conf.d/postgres.d/conf.yaml /etc/datadog-agent/conf.d/postgres.d/conf.yaml

# Agent secret backend: resolves ENC[<ENV_VAR_NAME>] handles found in the
# check config from the container environment (the ECS task-def secrets
# block injects the two DBM passwords as env at launch). DD_SECRET_BACKEND_
# COMMAND is the env form of datadog.yaml's secret_backend_command. POSIX sh
# on purpose: the agent image ships no system python in PATH.
COPY dockerfiles/datadog-agent/read_secret.sh /etc/datadog-agent/read_secret.sh
RUN chmod 0755 /etc/datadog-agent/read_secret.sh
ENV DD_SECRET_BACKEND_COMMAND=/etc/datadog-agent/read_secret.sh
