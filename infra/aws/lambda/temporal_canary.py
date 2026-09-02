"""Temporal readiness canary (D7, #155/#19).

Pages the alerts SNS topic when the self-hosted Temporal frontend stops
being able to serve a REAL API round trip. The probe targets temporal
1.25.2's HTTP API DescribeNamespace (GET /api/v1/namespaces/<ns> on the
frontend httpPort, 7243 under the docker default config) - verified in the
1.25.2 server source to be a DIRECT, uncached metadata-manager (SQL) read.
That is exactly the 2026-09-01 incident class: the temporal process stayed
RUNNING and liveness-green for days while its DB auth was dead; only real
API calls failed. A liveness probe cannot see this; a DescribeNamespace
round trip cannot avoid it.

Publishing is STATE-TRANSITION only (SSM Parameter holds the last state):
one page on healthy->fail, one recovery note on fail->healthy, silence
while a failure persists - one page per outage, not twelve per hour.
Lambda-in-VPC: the probe rides the VPC resolver (Cloud Map private DNS) and
the SNS/SSM calls ride the private subnets' NAT egress. No secrets are
involved anywhere: the endpoint, topic ARN, and parameter name are config.
"""

import json
import os
import urllib.error
import urllib.request

import boto3

ENDPOINT = os.environ["TEMPORAL_HTTP_API_ENDPOINT"]
NAMESPACE = os.environ.get("TEMPORAL_NAMESPACE", "default")
TOPIC_ARN = os.environ["ALERTS_TOPIC_ARN"]
STATE_PARAM = os.environ["CANARY_STATE_PARAMETER"]
PROBE_TIMEOUT_SECONDS = float(os.environ.get("PROBE_TIMEOUT_SECONDS", "5"))

sns = boto3.client("sns")
ssm = boto3.client("ssm")

# Canary states persisted in the SSM parameter. Short fixed strings only.
HEALTHY = "healthy"
FAILING = "failing"


def probe() -> str:
    """One DescribeNamespace round trip. Returns HEALTHY or a short failure cause."""
    url = f"{ENDPOINT}/api/v1/namespaces/{NAMESPACE}"
    try:
        with urllib.request.urlopen(url, timeout=PROBE_TIMEOUT_SECONDS) as response:
            if response.status != 200:
                return f"HTTP {response.status} from {url}"
            payload = json.loads(response.read().decode("utf-8", "replace"))
            name = (payload.get("namespaceInfo") or {}).get("name")
            if name != NAMESPACE:
                return f"unexpected DescribeNamespace payload from {url}"
    except urllib.error.HTTPError as err:
        # Raised for 4xx/5xx: a 5xx here is the DB-dead signature (the
        # grpc-gateway maps persistence errors to 5xx).
        return f"HTTP {err.code} from {url}: {err.reason}"
    except Exception as err:  # ANY other probe failure must page - that is the job
        return f"{type(err).__name__}: {err}"
    return HEALTHY


def read_state() -> str:
    """Last known state; any state-store failure degrades to HEALTHY so that
    a failing probe still transitions (and pages) rather than being
    suppressed by a parameter hiccup."""
    try:
        return ssm.get_parameter(Name=STATE_PARAM)["Parameter"]["Value"]
    except ssm.exceptions.ParameterNotFound:
        return HEALTHY
    except Exception as err:  # state-store errors must not mask pages
        print(f"state read failed (treating as {HEALTHY}): {err}")
        return HEALTHY


def write_state(state: str) -> None:
    """Best-effort persistence: a failed write costs one duplicate page on
    the next transition, never a missed one."""
    try:
        ssm.put_parameter(Name=STATE_PARAM, Type="String", Value=state, Overwrite=True)
    except Exception as err:
        print(f"state write failed (page is still sent): {err}")


def handler(event, context):
    result = probe()
    new_state = HEALTHY if result == HEALTHY else FAILING

    if new_state == HEALTHY:
        message = (
            f"RECOVERY: the temporal canary is healthy again - "
            f"{ENDPOINT}/api/v1/namespaces/{NAMESPACE} answered 200."
        )
    else:
        message = (
            f"ALARM: temporal is not serving API round trips - {result}. "
            "The temporal process may be up while its DB is failing (the "
            "2026-09-01 class: password rotation, DB outage, visibility "
            "store). RECOVERY PATH: force-roll the temporal service (README "
            "C5 'Password rotation & recovery' one-liner) - a replacement "
            "task re-resolves POSTGRES_PWD at boot; if that does not heal "
            "it, suspect the temporal RDS itself."
        )

    previous = read_state()
    transitioned = new_state != previous
    if transitioned:
        sns.publish(TopicArn=TOPIC_ARN, Message=message)
        write_state(new_state)

    print(f"probe_state={new_state} previous={previous} published={transitioned}")
    return {"state": new_state, "transitioned": transitioned, "detail": result}
