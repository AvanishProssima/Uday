# 03 — Make README bastion + migration steps executable

**What to build:** The SSM-bastion runbook has two gaps that stop it working as written. (a) It suggests reusing the Phase-D2 ECS task role as the bastion instance profile — EC2 needs a profile whose role is trusted by ec2.amazonaws.com (ECS task roles are trusted by ecs-tasks.amazonaws.com). Document a dedicated EC2 instance profile (AmazonSSMManagedInstanceCore) with creation steps. (b) The migration step says run migrations, but they read *_DATABASE_URI (the private endpoint) from .env while the tunnel only exposes localhost:5432 — so provide temporary localhost DSNs/env overrides for each migration command (or run them on the bastion).

**Blocked by:** None — can start immediately (same README section, done together).

**Status:** ready-for-agent

- [ ] README bastion documents a dedicated EC2 instance profile (not the ECS task role)
- [ ] README migration step is executable through the tunnel (localhost DSNs or on-bastion)
- [ ] replies posted on the two P1 review threads (instance profile + migration route)
