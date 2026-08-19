# ---------------------------------------------------------------------------
# Phase D1 prerequisite - Route53 hosted zone for the app subdomain.
#
# The apex domain (prossimatech.com) stays at Hostinger (website + email,
# untouched). Only the `app.` subdomain is DELEGATED here: Hostinger holds NS
# records pointing app.prossimatech.com at the four nameservers below, and
# everything under *.app.prossimatech.com is then managed in AWS - D1's ACM
# DNS validation writes into this zone automatically, and the ALB gets an
# Alias record (no manual Hostinger edits, ever).
#
# Delegation is add-only and reversible: delete the NS records at Hostinger
# and the subdomain reverts. The apex cannot be affected.
# ---------------------------------------------------------------------------
resource "aws_route53_zone" "app" {
  name = "app.prossimatech.com"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-app-zone"
    Phase = "D"
  })
}

output "app_zone_nameservers" {
  description = "The four NS records to add at HOSTINGER for the `app` subdomain delegation (see README Phase D1)."
  value       = aws_route53_zone.app.name_servers
}
