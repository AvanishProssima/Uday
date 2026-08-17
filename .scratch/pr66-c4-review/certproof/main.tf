terraform {
  required_providers {
    tls = { source = "hashicorp/tls", version = "~> 4.0" }
  }
}

locals {
  qdrant_private_ips = { primary = "10.42.32.100", secondary = "10.42.96.100" }
}

resource "tls_private_key" "qdrant_ca" {
  algorithm   = "ECDSA"
  ecdsa_curve = "P256"
}

resource "tls_self_signed_cert" "qdrant_ca" {
  private_key_pem       = tls_private_key.qdrant_ca.private_key_pem
  validity_period_hours = 87600
  is_ca_certificate     = true
  max_path_length       = 0
  allowed_uses          = ["cert_signing", "crl_signing"]
  subject {
    common_name  = "prossima-prod-qdrant-ca"
    organization = "prossima"
  }
}

resource "tls_private_key" "qdrant_node" {
  for_each    = toset(["primary", "secondary"])
  algorithm   = "ECDSA"
  ecdsa_curve = "P256"
}

resource "tls_cert_request" "qdrant_node" {
  for_each        = toset(["primary", "secondary"])
  private_key_pem = tls_private_key.qdrant_node[each.key].private_key_pem
  subject {
    common_name  = "prossima-prod-qdrant-${each.key}"
    organization = "prossima"
  }
  ip_addresses = [
    each.key == "primary" ? local.qdrant_private_ips.primary : local.qdrant_private_ips.secondary,
    "127.0.0.1",
  ]
}

resource "tls_locally_signed_cert" "qdrant_node" {
  for_each               = toset(["primary", "secondary"])
  cert_request_pem       = tls_cert_request.qdrant_node[each.key].cert_request_pem
  ca_cert_pem            = tls_self_signed_cert.qdrant_ca.cert_pem
  ca_private_key_pem     = tls_private_key.qdrant_ca.private_key_pem
  validity_period_hours  = 17520
  allowed_uses           = ["server_auth", "client_auth", "digital_signature", "key_encipherment"]
}

output "ca_pem" {
  value     = tls_self_signed_cert.qdrant_ca.cert_pem
  sensitive = true
}
output "primary_cert_pem" {
  value     = tls_locally_signed_cert.qdrant_node["primary"].cert_pem
  sensitive = true
}
output "secondary_cert_pem" {
  value     = tls_locally_signed_cert.qdrant_node["secondary"].cert_pem
  sensitive = true
}
