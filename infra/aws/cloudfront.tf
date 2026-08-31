# Phase C7 (#50, infra half) — public S3 delivery via CloudFront + OAC.
#
# The C6 `uploads` bucket keeps public-access-block fully ON: avatars (the
# only publicUrl() consumer) are delivered through a CloudFront distribution
# whose Origin Access Control signs requests to S3 (the S3_PUBLIC_BASE_URL
# runtime side is wired in ecs_app.tf; the signed-URL fallback for a missing/
# misconfigured base URL is the code half, PR #81).
#
# Hostname: assets.prossimatech.com — a PARENT-ZONE name on purpose: the
# #112 discovery proved Hostinger cannot serve app.* names (records save but
# never answer); parent-zone names (api, connectors) are the only servable
# shape. Two operator Hostinger rows close the loop:
#   1. the ACM validation CNAME (output below; ACM renews off it forever),
#   2. the alias CNAME: assets -> the distribution domain (output below).

# CloudFront custom-domain certs live ONLY in us-east-1 (see the aliased
# provider in versions.tf) — the D1/D2 certs in ap-southeast-2 cannot serve
# a distribution alias. Separate certificate, same DNS-validation flow as
# the #112 connectors cert: one Hostinger row, then ISSUED, forever renewed.
resource "aws_acm_certificate" "assets" {
  provider = aws.us_east_1

  domain_name       = "assets.prossimatech.com"
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }

  tags = merge(local.common_tags, {
    Name  = "assets.prossimatech.com"
    Phase = "C"
  })
}

# Blocks until the validation CNAME exists at Hostinger — by design (the
# apply that creates the cert waits; the README C7 runbook sequences the DNS
# row first-thing).
resource "aws_acm_certificate_validation" "assets" {
  provider = aws.us_east_1

  certificate_arn         = aws_acm_certificate.assets.arn
  validation_record_fqdns = [for dvo in aws_acm_certificate.assets.domain_validation_options : dvo.resource_record_name]

  timeouts {
    create = "10m"
  }
}

# The S3-side of the trust: CloudFront signs origin requests (SigV4) and S3
# accepts them only from THIS distribution (SourceArn below).
resource "aws_cloudfront_origin_access_control" "assets" {
  name                              = "${local.name_prefix}-assets-oac"
  description                       = "OAC for the C6 uploads bucket (C7 public delivery)"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_distribution" "assets" {
  enabled         = true
  comment         = "Public delivery for the ${aws_s3_bucket.app["uploads"].id} bucket (C7, avatars)"
  is_ipv6_enabled = true
  # PriceClass_200: ap-southeast-2 viewers are OUTSIDE PriceClass_100
  # (NA+EU only) — the cheap class would route AU users to edge hops abroad.
  price_class = "PriceClass_200"
  aliases     = ["assets.prossimatech.com"]

  origin {
    domain_name              = aws_s3_bucket.app["uploads"].bucket_regional_domain_name
    origin_id                = "S3-${aws_s3_bucket.app["uploads"].id}"
    origin_access_control_id = aws_cloudfront_origin_access_control.assets.id
  }

  default_cache_behavior {
    target_origin_id       = "S3-${aws_s3_bucket.app["uploads"].id}"
    viewer_protocol_policy = "https-only"

    allowed_methods = ["GET", "HEAD"]
    cached_methods  = ["GET", "HEAD"]

    # Managed CachingOptimized: public assets are immutable per
    # files/w/<ws>/<file>/public key (versioned bucket, new key per upload).
    cache_policy_id = "658327ea-f89d-4fab-a63d-7e88639e58f6"

    compress = true
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.assets.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-assets"
    Phase = "C"
  })
}
