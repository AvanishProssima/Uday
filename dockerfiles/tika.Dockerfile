# Phase D2 close-out (#104) — Apache Tika thin build (the 8th ECR component,
# uday/tika).
#
# Deliberately THIN, mirroring dockerfiles/litellm.Dockerfile: pin the
# upstream image by digest — nothing to bake, no config. Tika serves the
# binary-document text extraction the app calls via
# TEXT_EXTRACTION_URL/tika/ (front/lib/api/files/processing, the files MCP
# tool, microsoft utils, connectors' file pipeline). The FULL flavor carries
# tesseract: the main processing paths pass enableOcr=true.
#
# Digest rot: the pinned digest means upstream Tika security fixes do NOT
# arrive until someone bumps it (monthly cadence, same as litellm; bump =
# resolve new digest, update the tag to the resolved version here, rebuild +
# roll — the tag keeps the bump a visible version change in review):
#   docker buildx imagetools inspect apache/tika:latest-full
# Resolved 2026-08-24 to Tika 4.0.0 (verified live: prod /version reports
# "Apache Tika 4.0.0"; index digest, multi-arch; the amd64 manifest is
# selected automatically for linux/amd64 builds).
FROM apache/tika:4.0.0-full@sha256:80072bb73dd320a9de9709beb0b16d14dd6d2680376f8d31e498f55b633ba593
