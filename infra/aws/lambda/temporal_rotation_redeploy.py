"""Rotation-triggered redeploy for the self-hosted Temporal ECS service (C5).

The Temporal RDS master password is RDS-MANAGED (manage_master_user_password)
and rotates every 7 days by default. ECS resolves a task's `secrets` only at
CONTAINER START, so the running server would keep a stale password after
rotation. This function is the EventBridge target for the secret's native
"Secret Label Updated" (AWSCURRENT) event: it forces a new ECS deployment so
the replacement container re-resolves the rotated password.

The EventBridge rule is resource-scoped to the temporal secret ARN; the ARN
guard below is belt-and-braces against a future rule/pattern edit.
"""

import os

import boto3

CLUSTER = os.environ["TEMPORAL_ECS_CLUSTER"]
SERVICE = os.environ["TEMPORAL_ECS_SERVICE"]
EXPECTED_SECRET_ARN = os.environ["TEMPORAL_DB_SECRET_ARN"]

ecs = boto3.client("ecs")


def handler(event, context):
    resources = event.get("resources") or []
    if EXPECTED_SECRET_ARN not in resources:
        # Not our secret (e.g. the C1 app-DB RDS-managed secret, which also
        # rotates weekly) - do nothing. ARNs are identifiers, not secret
        # values, so logging them is safe.
        print(f"ignoring event for unrelated secret: {resources}")
        return {"status": "ignored"}

    # ECS is one of the boto3 clients that does NOT translate snake_case
    # kwargs to the API's camelCase parameter names — the parameter is
    # literally `forceNewDeployment` (snake_case raises ParamValidationError
    # client-side; this exact bug silently killed every rotation since
    # 2026-08-26 and caused the 2026-09-01 chat outage).
    response = ecs.update_service(
        cluster=CLUSTER,
        service=SERVICE,
        forceNewDeployment=True,
    )
    service = response["service"]
    print(
        "rotation-triggered redeploy issued: "
        f"cluster={service['clusterArn']} service={service['serviceName']} "
        f"status={service['status']}"
    )
    return {"status": "redeploy-triggered"}
