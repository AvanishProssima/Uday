# Phase B4 — LiteLLM thin build (the 7th ECR component, uday/litellm).
#
# Deliberately THIN: pin the upstream proxy image by digest and bake
# litellm/config.yaml into it, so config changes ride the normal
# build -> ECR -> deploy pipeline (no Fargate runtime file-mounting — bind
# mounts don't exist on Fargate, and an S3/Secrets boot-fetch would put a
# runtime dependency in front of the LLM path).
#
# Digest rot: the pinned digest means upstream LiteLLM security fixes do NOT
# arrive until someone bumps it. The bump procedure is on the ops cadence
# (monthly check; bump = resolve new digest, update here, rebuild + deploy):
#   docker buildx imagetools inspect ghcr.io/berriai/litellm:main-latest
# Resolved 2026-08-15: index digest (multi-arch; the amd64 manifest is
# selected automatically for linux/amd64 builds).

FROM ghcr.io/berriai/litellm:main-latest@sha256:1f16117e4a5707116729c3dea53505e5b2fabe7c63fe6ab02c046a9b42b222fe

# The Bedrock model catalog (11 aliases, all ap-southeast-2 — B2-verified).
# Master key + AWS credentials are injected at RUNTIME (D5 task def env),
# never baked: LITELLM_MASTER_KEY, AWS_ACCESS_KEY_ID/SECRET/REGION (Bedrock).
COPY litellm/config.yaml /app/config.yaml

EXPOSE 4000

# The upstream ENTRYPOINT is the litellm binary; append the proxy flags.
# CMD (not ENTRYPOINT) so D5 can override args without re-declaring the binary.
CMD ["--config", "/app/config.yaml", "--port", "4000"]
