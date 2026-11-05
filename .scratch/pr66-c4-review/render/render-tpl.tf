terraform {
  required_providers {
    tls = { source = "hashicorp/tls", version = "~> 4.0" }
  }
}
output "primary" {
  value = templatefile("/home/uday/uday/infra/aws/scripts/qdrant-user-data.sh.tftpl", {
    role = "primary", api_key = "REDACTEDKEY", qdrant_image = "qdrant/qdrant:v1.18.3",
    qdrant_uri = "https://10.42.32.100:6335", qdrant_bootstrap = "",
    volume_id = "vol-0primary0000000001",
    tls_ca_pem = "CAPEM", tls_cert_pem = "CERTPEM", tls_key_pem = "KEYPEM",
  })
}
