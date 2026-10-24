# Runbook — LiteLLM upstream digest bump (monthly ops cadence)

> **Owner ticket:** TICKET-B4 (Phase B) — the LiteLLM image is a *thin build*
> (`dockerfiles/litellm.Dockerfile`) whose base is pinned by digest, so
> upstream security fixes do NOT arrive automatically. This runbook is the
> "digest-rot check on the ops cadence" the ticket requires.
>
> **Cadence:** monthly (first ops review of each month), or immediately on a
> LiteLLM security advisory.

## Detection — has upstream moved?

```bash
docker buildx imagetools inspect ghcr.io/berriai/litellm:main-latest | grep Digest
grep -o "sha256:[a-f0-9]*" dockerfiles/litellm.Dockerfile | head -1
```

If the two digests match, upstream has not republished `main-latest` —
nothing to do. If they differ, bump:

## Bump procedure

1. Update the `FROM …@sha256:…` line in `dockerfiles/litellm.Dockerfile`
   (and the "Resolved <date>" comment) to the new digest.
2. Open a PR (branch `ws-1/b4-litellm-digest-bump`, refs issue #5) — the
   push-to-main pipeline rebuilds and pushes `uday/litellm` on merge.
3. Re-deploy the LiteLLM ECS service (Phase D5 mechanism) so the running
   task picks up the new image.
4. Smoke: one request per family (Claude/Mistral/DeepSeek) through the
   proxy — reuse `scripts/bedrock/run-b2-smoke.sh`.

## Rollback

Revert the bump commit; the previous image tags remain in ECR
(lifecycle keeps the 30 most recent) — redeploy the prior sha tag.

## Verification

- `aws ecr describe-images --repository-name uday/litellm` shows the new
  sha tag AND `latest` moved to it (the workflow's Verify step asserts the
  sha tag post-push).
- `docker run --rm <ecr>/uday/litellm:latest --version` reflects the new
  upstream release.
