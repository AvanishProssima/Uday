# 04 — opensearch_env_vars aggregate output removed

**What to build:** Terraform outputs carry only machine-consumable values. The
`opensearch_env_vars` map places human-readable prose under the deployable key
`ELASTICSEARCH_PASSWORD` — a D2 consumer that iterates the map installs the marker string and
fails authentication. No merged sibling output does this (app_bucket_env_vars is names-only;
redis/qdrant expose real endpoints or ARNs). Remove the aggregate; D2 consumes
`opensearch_endpoint` + `opensearch_master_username` directly, and the future D7 secret gets its
own ARN/reference output when it exists.

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] `opensearch_env_vars` output and its comment block deleted from outputs.tf
- [ ] README C3's D2 wiring sentence names the two real outputs + the D7 task-secret path
- [ ] PR #68 body's outputs paragraph no longer advertises the env-vars map
- [ ] `terraform output` surface for C3 = endpoint, dashboard endpoint, master username, SG id
