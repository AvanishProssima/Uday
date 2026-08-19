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

# ACM certificate for HTTPS (D1). Hostinger's DNS editor offers no NS records,
# so the app subdomain is NOT delegated (see zone above, kept for a future
# full transfer); validation happens via a CNAME the operator adds at
# Hostinger - one record, persisted, and ACM renews off it automatically.
# The aws_acm_certificate_validation resource lands with D1 (after the
# Hostinger record exists, so applies don't block on it).
resource "aws_acm_certificate" "app" {
  domain_name               = "app.prossimatech.com"
  subject_alternative_names = ["*.app.prossimatech.com"]
  validation_method         = "DNS"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-app-cert"
    Phase = "D"
  })

  lifecycle {
    create_before_destroy = true
  }
}

output "app_cert_validation_record" {
  description = "The ONE CNAME to add at HOSTINGER (type CNAME, name = first value, target = second). Cert issues minutes after propagation."
  value = {
    for dvo in aws_acm_certificate.app.domain_validation_options :
    dvo.domain_name => {
      record_name  = dvo.resource_record_name
      record_value = dvo.resource_record_value
    }
  }
}
