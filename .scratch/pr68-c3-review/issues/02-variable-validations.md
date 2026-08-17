# 02 — variables.tf validations match AWS / provider reality

**What to build:** Terraform rejects, at plan time, every input AWS would reject at the API or
that contradicts the deliberate 2.x pin — so a bad value can never reach provisioning. Three
validations tightened: engine version constrained to the OpenSearch 2.x line (the client swap in
PR #67 pins the 2.x server-line client); EBS size capped at the live-checked gp3 maximum for the
chosen instance type (t3.small.search @ OpenSearch_2.19 in ap-southeast-2 = 100 GiB); master
password upper bound lowered from 256 to AWS's documented MasterUserPassword cap of 128 (error
text and variable description updated to match).

**Blocked by:** 01 (the EBS cap number depends on the final instance type).

**Status:** ready-for-agent

- [ ] Version regex pinned to the 2.x major line; error message updated; description still
      explains the 2.x pin (3.x = future reviewed engine+client pair bump)
- [ ] EBS validation floor/ceiling = 10–100 with the cap's provenance in the error or
      description (live describe-instance-type-limits; revisit when instance type changes)
- [ ] Password validation length ≤ 128, error text + variable description say 8–128
- [ ] Red-verified: scratch tfvars with `OpenSearch_1.3`, `OpenSearch_3.0`, ebs 101, and a
      129-char password each fail plan with the NEW error messages
