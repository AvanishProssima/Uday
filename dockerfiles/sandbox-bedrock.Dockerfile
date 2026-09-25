# Stage 1: rootfs - assemble complete filesystem
FROM ubuntu:noble-20260210.1 AS rootfs

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
  ca-certificates curl git unzip xz-utils gnupg lsb-release netcat-openbsd nftables acl \
  && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /etc/dust \
  && chmod 755 /etc/dust

# Add gcsfuse repository
RUN curl -fsSL https://packages.cloud.google.com/apt/doc/apt-key.gpg \
  | tee /usr/share/keyrings/cloud.google.asc > /dev/null

RUN GCSFUSE_REPO=$(lsb_release -c -s) \
  && echo "deb [signed-by=/usr/share/keyrings/cloud.google.asc] https://packages.cloud.google.com/apt gcsfuse-$GCSFUSE_REPO main" \
  > /etc/apt/sources.list.d/gcsfuse.list

# Install gcsfuse
RUN apt-get update && apt-get install -y --no-install-recommends gcsfuse \
  && rm -rf /var/lib/apt/lists/*

# Mountpoint for Amazon S3 (mount-s3) — official .deb from the versioned
# release URL, sha256-verified at build time (the Node.js-tarball pattern
# below). Dual-tool transition image: gcsfuse stays until the S3 data-plane
# cutover; mount-s3 serves the s3fuse capability (E4, #24). x86_64 only —
# the E2B template fleet is amd64; an arm64 build needs its own pinned
# checksum. Installs /usr/bin/mount-s3 (symlink into /opt/aws/mountpoint-s3),
# the exact path the S3 sandbox mount adapter executes.
RUN curl -fsSL "https://s3.amazonaws.com/mountpoint-s3-release/1.24.0/x86_64/mount-s3-1.24.0-x86_64.deb" -o /tmp/mount-s3.deb \
  && echo "410e9e1cf25d45d0b26cb19fa53475ba22f179ae46b636d0345a3cd08a4d4a3b  /tmp/mount-s3.deb" | sha256sum -c - \
  && apt-get update && apt-get install -y --no-install-recommends /tmp/mount-s3.deb \
  && rm -rf /var/lib/apt/lists/* /tmp/mount-s3.deb

# Fluent Bit for telemetry
RUN curl -fsSL https://packages.fluentbit.io/fluentbit.key | gpg --dearmor -o /usr/share/keyrings/fluentbit-keyring.gpg \
  && echo 'deb [signed-by=/usr/share/keyrings/fluentbit-keyring.gpg] https://packages.fluentbit.io/ubuntu/noble noble main' > /etc/apt/sources.list.d/fluent-bit.list \
  && apt-get update && apt-get install -y --no-install-recommends fluent-bit \
  && rm -rf /var/lib/apt/lists/*

# Python via uv (official Astral approach)
# UV handles arch automatically
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
ENV UV_PYTHON_INSTALL_DIR=/opt/python
RUN uv python install 3.14 \
  && uv python pin 3.14 \
  && ln -s "$(uv python find 3.14)" /usr/local/bin/python3 \
  && ln -s "$(uv python find 3.14)" /usr/local/bin/python
ENV VIRTUAL_ENV=/opt/venv
RUN uv venv /opt/venv --python 3.14

# Node.js via official tarball
ARG NODE_VERSION=24.16.0
RUN ARCH=$(dpkg --print-architecture) && \
  if [ "$ARCH" = "amd64" ]; then NODE_ARCH="x64"; else NODE_ARCH="arm64"; fi && \
  curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz" -o node.tar.xz && \
  curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" -o SHASUMS256.txt && \
  grep "node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz$" SHASUMS256.txt | awk '{print $1 "  node.tar.xz"}' | sha256sum -c - && \
  tar -xJf node.tar.xz -C /usr/local --strip-components=1 && \
  rm node.tar.xz SHASUMS256.txt


# Set permissions for user-installable runtimes and root-owned bin directories.
RUN chmod -R 777 /opt/venv \
  && mkdir -p /opt/npm-global /opt/bin \
  && chmod -R 777 /opt/npm-global \
  && chown root:root /opt/bin /usr/local/bin \
  && chmod 755 /opt/bin /usr/local/bin

# Set up environment via profile.d
RUN printf '%s\n' \
  'export PATH="$HOME/.local/bin:/opt/bin:/opt/venv/bin:/opt/npm-global/bin:$PATH"' \
  'export VIRTUAL_ENV="/opt/venv"' \
  'export NPM_CONFIG_PREFIX="/opt/npm-global"' \
  > /etc/profile.d/dust-env.sh

RUN if command -v sudo >/dev/null 2>&1; then \
  echo "sudo must not be installed in sandbox images" >&2; \
  exit 1; \
fi
