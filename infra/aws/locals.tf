locals {
  # Stable name prefix: `prossima-prod`. Resources that disallow hyphens
  # (S3 bucket names where DNS matters) use `name_slug` with separators.
  name_prefix = "${var.project}-${var.environment}"

  # Spread subnets as /19 so 3 AZs fit comfortably in the /16 with headroom.
  #   az[0]: 10.42.0.0/19   public, 10.42.32.0/19  private
  #   az[1]: 10.42.64.0/19  public, 10.42.96.0/19  private
  #   az[2]: 10.42.128.0/19 public, 10.42.160.0/19 private
  # `cidrsubnets` takes the VPC /16 and a list of newbits (one per output CIDR);
  # it carves contiguous, non-overlapping blocks in order. We interleave
  # [pub0, priv0, pub1, priv1, ...] so each AZ's public+private pair is
  # adjacent (easier to reason about), then split the result by parity.
  # newbits = 3 because 2^3 = 8 subnets of /19 fit in a /16.
  # `...` expands the list into the variadic newbits arguments — cidrsubnets is
  # `cidrsubnets(prefix, newbits...)`, so passing one tuple (without `...`)
  # would be a wrong-arity call that `validate` does not catch but `plan` does.
  _subnet_cidrs = cidrsubnets(var.vpc_cidr, [
    for i in range(var.az_count * 2) : 3
  ]...)
  public_subnet_cidrs  = [for i in range(var.az_count) : local._subnet_cidrs[i * 2]]
  private_subnet_cidrs = [for i in range(var.az_count) : local._subnet_cidrs[i * 2 + 1]]

  # Common tag set appended on top of provider default_tags where a resource
  # wants a Phase/Service tag (Phase F cost-allocation convention).
  common_tags = {
    Phase = "B"
  }

  # CloudTrail ARN constructed as a string (not `aws_cloudtrail.main.arn`) so
  # the KMS key policy and bucket-policy conditions can reference it without a
  # dependency cycle: the trail's `kms_key_id` points at the key, so the key
  # policy can't depend on the trail resource. The ARN shape is fixed
  # (arn:aws:cloudtrail:<region>:<acct>:trail/<name>).
  cloudtrail_arn = "arn:aws:cloudtrail:${var.region}:${data.aws_caller_identity.current.account_id}:trail/${local.name_prefix}-trail"

  # Out-of-band deploy admin role (console-created, NOT TF-managed - the same
  # class of external literal as cloudtrail_arn above). Referenced ONLY by the
  # E1 sandbox storage mount role's trust policy (ecs_app.tf) as the live
  # scoping battery's verification principal
  # (front/scripts/e1_verify_session_scoping.ts); that role already holds
  # AdministratorAccess, so the trust grants it nothing new.
  sandbox_battery_admin_role_arn = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/ProssimaWorkspacesAdminRole"
}
