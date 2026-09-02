#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# D7 (#155/#19) - offline failure-mode tests for the temporal canary Lambda.
#
# Runs the handler against a FAKE boto3 module (call-recording SNS + SSM
# doubles) and a monkeypatched urllib urlopen - no AWS, no network, stdlib
# only. The HEADLINE property: a failing probe PAGES (publishes to SNS) on
# the healthy->fail transition, stays quiet while the failure persists,
# sends one recovery note, and state-store (SSM) errors never mask a page.
#
# Run: bash infra/aws/scripts/test_temporal_canary.sh
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CANARY="$SCRIPT_DIR/../lambda/temporal_canary.py"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# --- the fake boto3 (harness-only test double; never deployed) -------------
cat >"$TMP/boto3.py" <<'FAKE'
"""Offline test double for boto3 - harness only, never deployed."""

PARAM_NOT_FOUND = "ParameterNotFound"


class _ParameterNotFound(Exception):
    pass


class _Exceptions:
    ParameterNotFound = _ParameterNotFound


class _Recorder:
    def __init__(self):
        self.published = []        # list of publish kwargs
        self.parameters = {}       # name -> value (the fake parameter store)
        self.put_parameter_fails = False
        self.get_parameter_fails = False


recorder = _Recorder()


class _SSM:
    exceptions = _Exceptions

    def get_parameter(self, Name):
        if recorder.get_parameter_fails:
            raise RuntimeError("ssm is down (harness)")
        if Name not in recorder.parameters:
            raise _ParameterNotFound(Name)
        return {"Parameter": {"Value": recorder.parameters[Name]}}

    def put_parameter(self, Name, Value, **_kwargs):
        if recorder.put_parameter_fails:
            raise RuntimeError("ssm is down (harness)")
        recorder.parameters[Name] = Value


class _SNS:
    def publish(self, **kwargs):
        recorder.published.append(kwargs)


def client(service):
    if service == "sns":
        return _SNS()
    if service == "ssm":
        return _SSM()
    raise AssertionError(f"harness fake: unexpected service {service}")
FAKE

# --- the driver --------------------------------------------------------------
cat >"$TMP/driver.py" <<'DRIVER'
import importlib.util
import os
import sys
import urllib.error

FAKE_DIR, CANARY_PATH = sys.argv[1], sys.argv[2]
sys.path.insert(0, FAKE_DIR)  # the fake boto3 must win

import boto3  # noqa: E402  (the fake)

os.environ["TEMPORAL_HTTP_API_ENDPOINT"] = "http://temporal.prossima.internal:7243"
os.environ["TEMPORAL_NAMESPACE"] = "default"
os.environ["ALERTS_TOPIC_ARN"] = "arn:aws:sns:ap-southeast-2:123:prossima-prod-alerts"
os.environ["CANARY_STATE_PARAMETER"] = "/prossima-prod/alarms/temporal-canary-state"
os.environ["PROBE_TIMEOUT_SECONDS"] = "5"

spec = importlib.util.spec_from_file_location("temporal_canary", CANARY_PATH)
canary = importlib.util.module_from_spec(spec)
spec.loader.exec_module(canary)

REC = boto3.recorder
PARAM = os.environ["CANARY_STATE_PARAMETER"]
URL = "http://temporal.prossima.internal:7243/api/v1/namespaces/default"
GOOD_BODY = b'{"namespaceInfo": {"name": "default"}}'

failures = []


def check(name, condition, detail=""):
    status = "PASS" if condition else "FAIL"
    print(f"{status}: {name}" + (f" ({detail})" if detail and not condition else ""))
    if not condition:
        failures.append(name)


class FakeResponse:
    def __init__(self, status, body):
        self.status = status
        self._body = body

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


def probe_returns(status=None, body=GOOD_BODY, raises=None):
    """Point the canary's urlopen at a canned outcome."""

    def fake_urlopen(url, timeout=None):
        if raises is not None:
            raise raises
        return FakeResponse(status, body)

    canary.urllib.request.urlopen = fake_urlopen


def run():
    return canary.handler({}, None)


def reset(parameters):
    REC.published = []
    REC.parameters = dict(parameters)
    REC.put_parameter_fails = False
    REC.get_parameter_fails = False


def published_messages():
    return [p["Message"] for p in REC.published]


def first_message():
    """Empty-string sentinel: a scenario with no publishes must print a
    clean FAIL on its message assertions, not crash the harness."""
    return published_messages()[0] if published_messages() else ""


# 1. Healthy first run (no stored state): NO page, NO state write.
reset({})
probe_returns(status=200)
result = run()
check("healthy first run publishes nothing", REC.published == [])
check("healthy first run leaves state absent", PARAM not in REC.parameters)
check("handler reports healthy", result["state"] == "healthy")

# 2. Failing first run: one ALARM page, state written failing.
reset({})
probe_returns(status=500)
result = run()
check("failing first run publishes one page", len(REC.published) == 1)
check(
    "failing page is the ALARM text",
    first_message().startswith("ALARM:"),
)
check("recovery path is named in the page", "force-roll" in first_message())
check("state written failing", REC.parameters.get(PARAM) == "failing")

# 3. Failure persists: NO repeat page.
reset({PARAM: "failing"})
probe_returns(status=500)
result = run()
check("sustained failure stays quiet", REC.published == [])
check("state stays failing", REC.parameters.get(PARAM) == "failing")

# 4. Recovery: one RECOVERY note, state back to healthy.
reset({PARAM: "failing"})
probe_returns(status=200)
result = run()
check("recovery publishes one note", len(REC.published) == 1)
check(
    "recovery note is the RECOVERY text",
    first_message().startswith("RECOVERY:"),
)
check("state written healthy", REC.parameters.get(PARAM) == "healthy")

# 5. Connection-level failure (DNS/refused/timeout class): pages.
reset({})
probe_returns(raises=urllib.error.URLError("name resolution failed"))
run()
check("connection error pages", len(REC.published) == 1)

# 6. HTTPError 503 from the gateway: pages with the status in the text.
reset({})
probe_returns(raises=urllib.error.HTTPError(URL, 503, "Service Unavailable", None, None))
run()
check("HTTP 503 pages", len(REC.published) == 1)
check("503 detail in page", "503" in first_message())

# 7. 200 with a wrong-namespace payload: pages (payload sanity check works).
reset({})
probe_returns(status=200, body=b'{"namespaceInfo": {"name": "other"}}')
run()
check("unexpected payload pages", len(REC.published) == 1)

# 8. SSM put_parameter FAILS during a failing transition: the page still goes out.
reset({})
REC.put_parameter_fails = True
probe_returns(status=500)
run()
check("page sent despite ssm write failure", len(REC.published) == 1)

# 9. SSM get_parameter FAILS (non-NotFound) + failing probe: treated as
# previous=healthy -> the page still goes out.
reset({})
REC.get_parameter_fails = True
probe_returns(status=500)
run()
check("page sent despite ssm read failure", len(REC.published) == 1)

print(f"--- {9 - len(failures)}/9 scenarios passed ---")
sys.exit(1 if failures else 0)
DRIVER

python3 "$TMP/driver.py" "$TMP" "$CANARY"
