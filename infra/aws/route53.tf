# ---------------------------------------------------------------------------
# Phase D1 prerequisite - Route53 hosted zone + ACM cert for the app
# subdomain.
#
# DELEGATION WAS ABANDONED (2026-08-19, verified live): the apex domain
# (prossimatech.com) stays at Hostinger (website + email, untouched), and
# Hostinger's DNS editor offers NO NS record type - so app.prossimatech.com
# CANNOT be delegated to this zone. The zone is therefore DORMANT: it
# answers nothing while undelegated and is kept for a future full domain
# transfer. The LIVE DNS path is ONE CNAME at Hostinger (name `app` -> the
# ALB DNS name, README Phase D1); the ALB also has an alias record inside
# this zone (alb.tf section 6) - inert today. IMPORTANT (PR #82 review): a
# future full-domain transfer does NOT make that alias live by itself - the
# new prossimatech.com parent zone must first DELEGATE app.prossimatech.com
# to this zone's nameservers (output app_zone_nameservers) or host the
# record itself; see README Phase D1 "future full-domain transfer".
# ---------------------------------------------------------------------------
resource "aws_route53_zone" "app" {
  name = "app.prossimatech.com"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-app-zone"
    Phase = "D"
  })
}

# ACM certificate for HTTPS (D1). Hostinger's DNS editor offers no NS records,
# so the app subdomain is NOT delegated (see zone above, kept for a future
# full transfer); validation happens via a CNAME the operator adds at
# Hostinger - one record, persisted, and ACM renews off it automatically
# (cert ISSUED live since 2026-08-19).
resource "aws_acm_certificate" "app" {
  domain_name = "app.prossimatech.com"
  # api.prossimatech.com: the API hostname for the SPA (F6 topology: SPA on
  # Hostinger, API on the ALB; the SPA bundle bakes this origin, the WorkOS
  # callback registers it, the session cookie spans the registrable domain).
  # Added 2026-08-21; the new SAN needs its validation CNAME at Hostinger
  # (same flow as the original issue - see the output + comment below).
  subject_alternative_names = ["*.app.prossimatech.com", "api.prossimatech.com"]
  validation_method         = "DNS"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-app-cert"
    Phase = "D"
  })

  lifecycle {
    create_before_destroy = true
  }
}

# Validation resource (landed with the D1 ALB): the certificate is ALREADY
# ISSUED, so this records instantly today. Its ongoing value: the 443
# listener (alb.tf) takes its certificate_arn FROM HERE, so any future cert
# recreation can only reach listener creation AFTER ACM re-issues - the
# apply waits for the operator to re-add the Hostinger validation CNAME
# instead of failing the listener with "certificate not yet issued".
# validation_record_fqdns lists the DVO names; those records are served at
# HOSTINGER, not in this dormant zone - the resource only polls ACM status,
# it never queries DNS itself.
resource "aws_acm_certificate_validation" "app" {
  certificate_arn         = aws_acm_certificate.app.arn
  validation_record_fqdns = [for dvo in aws_acm_certificate.app.domain_validation_options : dvo.resource_record_name]

  # Fail fast (10m) instead of the 45m provider default: a pending cert
  # means the Hostinger CNAME is missing and no amount of waiting fixes it
  # - re-run the apply once the record is in place.
  timeouts {
    create = "10m"
  }
}
