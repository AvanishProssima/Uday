#!/usr/bin/env python3
"""#233 evidence tool: sum billed job-minutes per workflow over a date window.

Usage: python3 measure_billed_minutes.py <YYYY-MM-DD>..</YYYY-MM-DD> > out.md
Baseline (Sep 9-16, pre-change): 4,011 heavy-workflow min / 8 days = ~501/day,
60% from Build & Push to ECR. Run with the SAME method for comparability.

Self-hosted split (2026-10-26, #328): GitHub bills ONLY GitHub-hosted runner
minutes; jobs on the wsl2 runner cost $0 and must NOT be summed as billed.
Jobs are classified by runner_group_name — "GitHub Actions" = billed,
anything else (Default = self-hosted) = $0, counted separately.
"""
import json, subprocess, sys
from datetime import datetime
from collections import defaultdict

window = sys.argv[1] if len(sys.argv) > 1 else "2026-09-16..2026-09-18"
out = subprocess.run(["gh", "run", "list", "--repo", "prossima-ai/Beta-App-ProssimaAI",
                      "--limit", "500", "--created", window, "--json",
                      "databaseId,workflowName,event,conclusion,createdAt"],
                     capture_output=True, text=True)
runs = json.loads(out.stdout)
wf_min, wf_n, wf_selfhosted = defaultdict(float), defaultdict(int), defaultdict(float)
for r in runs:
    jobs = subprocess.run(["gh", "api", f"repos/prossima-ai/Beta-App-ProssimaAI/actions/runs/{r['databaseId']}/jobs",
                           "--jq", '.jobs[] | [.started_at,.completed_at,.runner_group_name // "unknown"] | @tsv'],
                          capture_output=True, text=True).stdout
    for line in jobs.strip().split("\n"):
        if not line.strip(): continue
        parts = line.split("\t")
        if len(parts) < 3: continue  # queued/malformed rows carry no timing
        s, e, grp = parts[0], parts[1], parts[2]
        if not e: continue
        dur = max((datetime.fromisoformat(e.replace("Z","+00:00"))
                  - datetime.fromisoformat(s.replace("Z","+00:00"))).total_seconds()/60, 0)
        if grp == "GitHub Actions":
            wf_min[r["workflowName"]] += dur
        else:
            wf_selfhosted[r["workflowName"]] += dur
    wf_n[r["workflowName"]] += 1
total = sum(wf_min.values())
sh_total = sum(wf_selfhosted.values())
print(f"# billed job-minutes {window} — {len(runs)} runs, {total:.0f} min billed (GitHub-hosted)")
print(f"# plus {sh_total:.0f} min on the self-hosted runner ($0, not billed)")
for k in sorted(wf_min, key=lambda k: -wf_min[k]):
    print(f"{wf_min[k]:>8.0f} min  {wf_n[k]:>3} runs  {k}")
if sh_total:
    print("## $0 self-hosted (not billed):")
    for k in sorted(wf_selfhosted, key=lambda k: -wf_selfhosted[k]):
        print(f"{wf_selfhosted[k]:>8.0f} min  {wf_n[k]:>3} runs  {k}")
