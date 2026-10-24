## Plan: finish ADC verification + provide the "switch to key later" path

### What's already done (no further action)
- Buckets created + IAM granted (`user:avanishupadhyay633@gmail.com` has `roles/storage.objectAdmin` on all 7 buckets).
- ADC login succeeded on Windows; `GOOGLE_APPLICATION_CREDENTIALS` points at the file; smoke test (`node -e` write to the bucket) passed ✅.
- Code changes for ADC mode, all typecheck-clean and prod-safe:
  - `front/lib/api/config.ts` — new `getGcpUseAdc()` getter (follows the existing `getOptionalEnvVariable` pattern, GEN11-compliant).
  - `front/lib/file_storage/index.ts` — `keyFilename: useServiceAccount && !useAdc ? config.getServiceAccount() : undefined`.
  - `front-api/lib/env-check.ts` — new optional `skipIfEnvVar` field; `SERVICE_ACCOUNT` declares `skipIfEnvVar: "GCP_USE_ADC"`; skip logic goes through `EnvironmentConfig`, not `process.env`.
- `.env` updated: `GCP_USE_ADC=true`, real bucket names, `GOOGLE_APPLICATION_CREDENTIALS` with a clear "delete in prod" comment.
- `MANUAL_STEPS.md` + `AGENTS.md` document the two modes (ADC for prod, ADC+credential-file for dev, JSON-key as legacy fallback).

### Step 1 — Restart front-api and read the `[env-check]` report
```bash
process-compose process restart front-api
sleep 10
process-compose process logs front-api 2>&1 | grep -A 40 "\[env-check\]"
curl -s http://localhost:3000/api/healthz
```
Confirm:
- `SERVICE_ACCOUNT` → `skipped (GCP_USE_ADC=true; not required in this mode)`
- `GOOGLE_CLOUD_PROJECT_ID` → ok
- `UDAY_PRIVATE_UPLOADS_BUCKET` → ok
- The 6 new bucket vars no longer appear in the optional-missing list
- `/api/healthz` → `ok`

### Step 2 — End-to-end chat test (the actual goal)
Open `http://localhost:3011`, log in via WorkOS, start a new conversation, select `deepseek-chat`, send a message. Confirm:
- No 500 on `GET .../plan_mode` (the original blocker)
- The message streams back

If chat works → the GCP conversation flow is complete and verified.

### Step 3 — (Future, separate) Give you the org-admin command for the simpler key path
The org policy `constraints/iam.disableServiceAccountKeyCreation` is enforced at org `9400244676` and can only be relaxed by someone with `roles/orgpolicy.policyAdmin` **at the org level** (not project). When you locate that person, the one command is:
```bash
gcloud org-policies set-policy - <<'EOF'
name: organizations/9400244676/policies/iam.disableServiceAccountKeyCreation
spec:
  rules:
    - enforce: false
EOF
```
(or scope it to just your project by changing the `name:` to `projects/project-1b1de9d0-a069-488e-840/...`). After that runs, you can:
```bash
gcloud iam service-accounts keys create /dev/stdout \
  --iam-account=uday-front-dev@project-1b1de9d0-a069-488e-840.iam.gserviceaccount.com \
  --project=project-1b1de9d0-a069-488e-840
```
paste the JSON into `SERVICE_ACCOUNT` (identical in dev and prod), unset `GCP_USE_ADC`, and delete `GOOGLE_APPLICATION_CREDENTIALS`. The code already supports both modes — no code change needed for the switch.

### What I will NOT do
- No DB changes (your `.env` RDS URIs are real and working; the test-runner error is by design).
- No changes to the existing ADC code — it stays as-is, prod-safe and documented.
- No new env vars introduced beyond what's already in `.env`.