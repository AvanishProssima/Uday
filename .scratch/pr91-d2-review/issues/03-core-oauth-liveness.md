# T3 — core/oauth container liveness

Review finding closed: P2-1 (no liveness for core and oauth; ECS/Cloud Map
treat an unresponsive process as healthy indefinitely).

Constraint found while verifying: the runtime image is
`debian:bookworm-slim` + `libstdc++6 ca-certificates` ONLY — no curl, no
wget, no bash (dash has no /dev/tcp). A curl-based healthCheck requires a
Dockerfile change.

## Changes

1. `dockerfiles/core.Dockerfile` runtime stage: `apt-get install -y
   libstdc++6 ca-certificates curl`.
2. `dockerfiles/oauth.Dockerfile` runtime stage: same (+curl).
3. `ecs_app.tf` core task def: container `healthCheck`
   `["CMD-SHELL", "curl -fsS http://localhost:3001/ || exit 1"]`
   (GET / = unauth 200 "uday_api server ready", core_api.rs:44-46/329;
   port default CORE_PORT=3001).
4. oauth task def: same against :3006 ("oauth server ready",
   oauth/app.rs:34-36/652).
   interval 30 / timeout 5 / retries 3 / startPeriod 60 (front-workers
   precedent in this file).

## DoD

- Dockerfile edits syntax-reviewed (CI builds on merge; a local Rust build
  is not reproducible in this session)
- healthCheck blocks present on both task defs; Cloud Map ECS-health feed
  now drops unhealthy task IPs (namespace design already relies on it)
